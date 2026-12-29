"""keystore.py with generated test keys in a temporary folder."""

import ipaddress
import os
import ssl
import subprocess
import tempfile
import threading
import unittest
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID

from src import keystore


def pem(key):
    return key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                             serialization.NoEncryption())


@unittest.skipUnless(os.name == "nt", "DPAPI is Windows only")
class KeystoreTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.pki = Path(folder.name) / ".local" / "pki"
        self.pki.mkdir(parents=True)
        self.keys = {}
        for name in ("broker", "ca", "server", "client"):
            self.keys[name] = ec.generate_private_key(ec.SECP256R1())
            (self.pki / f"{name}.key").write_bytes(pem(self.keys[name]))

    def path(self, name):
        return self.pki / f"{name}.key"

    def files(self):
        return {p.name: p.read_bytes() for p in self.pki.iterdir()}

    def test_protect_encrypts_all_keys_but_the_broker_key_once(self):
        self.assertIsNone(keystore.password_for(self.path("ca")))
        self.assertEqual(keystore.protect(self.pki), 3)
        password = keystore.password_for(self.path("ca"))
        self.assertGreaterEqual(len(password), 40)
        self.assertNotIn(password.encode(), (self.pki / keystore.PASSWORD_FILE).read_bytes())
        self.assertEqual(self.path("broker").read_bytes(), pem(self.keys["broker"]))
        self.assertIsNone(keystore.password_for(self.path("broker")))
        for name in ("ca", "server", "client"):
            data = self.path(name).read_bytes()
            self.assertIn(b"BEGIN ENCRYPTED PRIVATE KEY", data)
            key = serialization.load_pem_private_key(data, password.encode())
            self.assertEqual(pem(key), pem(self.keys[name]))
            self.assertEqual(keystore.export(name, self.pki), pem(self.keys[name]))
        before = self.files()
        self.assertEqual(keystore.protect(self.pki), 0)
        self.assertEqual(self.files(), before)

        other = self.pki.parent / "backup" / "backup.key"  # a key beside the pki folder
        other.parent.mkdir()
        other.write_bytes(self.path("ca").read_bytes())
        self.assertEqual(keystore.password_for(other), password)

        with mock.patch.object(keystore.export, "__defaults__", (self.pki,)), \
                mock.patch.object(keystore.sys, "stdout") as stdout:
            keystore.main(["export", "ca"])
        stdout.buffer.write.assert_called_once_with(pem(self.keys["ca"]))

    def test_a_cut_off_run_leaves_every_key_readable_and_can_be_repeated(self):
        replace, calls = os.replace, []

        def stop_at_second(source, target):
            calls.append(target)
            if len(calls) == 2:
                raise KeyboardInterrupt
            replace(source, target)

        with mock.patch.object(keystore.os, "replace", stop_at_second), self.assertRaises(KeyboardInterrupt):
            keystore.protect(self.pki)
        for name, key in self.keys.items():
            self.assertEqual(keystore.export(name, self.pki), pem(key))
        self.assertEqual(list(self.pki.glob("*.tmp")), [])
        self.assertEqual(keystore.protect(self.pki), 2)

    def test_a_lost_password_file_stops_protect_and_only_the_recovery_file_restores_it(self):
        keystore.protect(self.pki)
        password = keystore.password_for(self.path("ca"))
        secret = self.pki / keystore.PASSWORD_FILE
        usb = tempfile.TemporaryDirectory()
        self.addCleanup(usb.cleanup)
        copy = Path(usb.name) / "recovery.txt"

        with self.assertRaisesRegex(SystemExit, "outside the repository"):
            keystore.recovery(self.pki / "recovery.txt", self.pki)
        self.assertEqual(keystore.recovery(copy, self.pki), copy.resolve())
        self.assertEqual(copy.read_text().strip(), password)
        with self.assertRaisesRegex(SystemExit, "exists already"):
            keystore.recovery(copy, self.pki)
        with self.assertRaisesRegex(SystemExit, "still works"):
            keystore.recover(copy, self.pki)

        secret.write_bytes(b"made for another account")
        wrong = Path(usb.name) / "wrong.txt"
        wrong.write_text("not-the-password")
        with self.assertRaisesRegex(SystemExit, "does not fit"):
            keystore.recover(wrong, self.pki)
        self.assertEqual(secret.read_bytes(), b"made for another account")
        keystore.recover(copy, self.pki)
        self.assertEqual(keystore.password_for(self.path("ca")), password)

        secret.unlink()
        self.path("new").write_bytes(pem(self.keys["ca"]))
        before = self.files()
        with self.assertRaisesRegex(SystemExit, "is missing"):
            keystore.protect(self.pki)
        self.assertEqual(self.files(), before)
        self.assertIsNone(keystore.password_for(self.path("ca")))
        keystore.recover(copy, self.pki)
        self.assertEqual(keystore.password_for(self.path("ca")), password)

    def test_access_rights_are_kept(self):
        def rights():
            out = subprocess.run(["icacls", str(self.path("ca"))], capture_output=True, text=True, check=True)
            return out.stdout

        user = subprocess.run(["whoami"], capture_output=True, text=True, check=True).stdout.strip()
        subprocess.run(["icacls", str(self.path("ca")), "/inheritance:r", "/grant:r", f"{user}:F"],
                       capture_output=True, check=True)
        before = rights()
        keystore.protect(self.pki)
        self.assertEqual(rights(), before)

    def test_command_line_picks_the_right_action(self):
        with mock.patch.multiple(keystore, recovery=mock.Mock(), recover=mock.Mock()), mock.patch("builtins.print"):
            for name in ("recovery", "recover"):
                keystore.main([name, "file"])
                getattr(keystore, name).assert_called_once_with("file")
            for wrong in ([], ["recover"], ["other", "file"]):
                with self.assertRaisesRegex(SystemExit, "usage"):
                    keystore.main(wrong)

    def test_https_session_uses_the_encrypted_key_and_only_the_given_ca(self):
        now = datetime.now(timezone.utc)
        ca_name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Test CA")])

        def certificate(name, key, extensions):
            builder = (x509.CertificateBuilder()
                       .subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, name)]))
                       .issuer_name(ca_name).public_key(key.public_key())
                       .serial_number(x509.random_serial_number())
                       .not_valid_before(now - timedelta(minutes=5)).not_valid_after(now + timedelta(days=1))
                       .add_extension(x509.SubjectKeyIdentifier.from_public_key(key.public_key()), False)
                       .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(
                           self.keys["ca"].public_key()), False))
            for extension in extensions:
                builder = builder.add_extension(extension, True)
            path = self.pki / f"{name}.crt"
            path.write_bytes(builder.sign(self.keys["ca"], hashes.SHA256()).public_bytes(
                serialization.Encoding.PEM))
            return path

        usage = x509.KeyUsage(True, False, False, False, False, True, True, False, False)
        ca = self.pki / "Test CA.crt"
        certificate("Test CA", self.keys["ca"], [x509.BasicConstraints(True, 0), usage])
        server_cert = certificate("server", self.keys["server"], [x509.SubjectAlternativeName(
            [x509.IPAddress(ipaddress.ip_address("127.0.0.1"))])])
        client_cert = certificate("client", self.keys["client"], [x509.BasicConstraints(False, None)])

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200 if self.connection.getpeercert() else 500)
                self.send_header("Content-Length", "0")
                self.end_headers()

            def log_message(self, *args):
                pass

        context = ssl.create_default_context(ssl.Purpose.CLIENT_AUTH, cafile=str(ca))
        context.load_cert_chain(server_cert, self.path("server"))
        context.verify_mode = ssl.CERT_REQUIRED
        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        server.handle_error = lambda *args: None
        server.socket = context.wrap_socket(server.socket, server_side=True)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        keystore.protect(self.pki)
        url = f"https://127.0.0.1:{server.server_port}/"

        with keystore.https_session(ca, client_cert, self.path("client")) as session:
            self.assertFalse(session.trust_env)
            self.assertEqual(session.get(url, timeout=5).status_code, 200)
            context_used = session.get_adapter(url).poolmanager.connection_pool_kw["ssl_context"]
            self.assertEqual(len(context_used.get_ca_certs()), 1)
        import requests
        other = certificate("other", self.keys["server"], [x509.BasicConstraints(True, 0)])
        with keystore.https_session(other, client_cert, self.path("client")) as session:
            with self.assertRaises(requests.exceptions.SSLError):
                session.get(url, timeout=5)


if __name__ == "__main__":
    unittest.main()
