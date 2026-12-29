"""provision_esp32.py with a fake board and a throwaway CA in a temporary folder."""

import base64
import importlib.util
import io
import json
import subprocess
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, rsa
from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID

spec = importlib.util.spec_from_file_location('provision_esp32', 'scripts/provision_esp32.py')
p = importlib.util.module_from_spec(spec); spec.loader.exec_module(p)

PEM = serialization.Encoding.PEM
SECRET = 'throwaway "pass" $é word'


def make_csr(name='sensor01', key=None):
    key = key or ec.generate_private_key(ec.SECP256R1())
    subject = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, name)])
    return x509.CertificateSigningRequestBuilder().subject_name(subject).sign(key, hashes.SHA256()).public_bytes(PEM), key


def hotspot_answer(ssid='Lab Spot', password=SECRET, band=1, code=0):
    data = json.dumps({'ssid': ssid, 'password': password, 'band': band}).encode('utf-8')
    return subprocess.CompletedProcess([], code, base64.b64encode(data).decode('ascii') + '\n', '')


class FakeSerial:
    """Answers like the firmware, with a log line before every answer line."""

    def __init__(self, csr=b'', fw='greenhouse-1', errors=None):
        self.csr, self.fw, self.errors = csr, fw, errors or {}
        self.sent, self.saved, self.output, self.upload = [], {}, [], None
        self.closed = False

    def reply(self, *lines):
        for line in lines:
            self.output += [b'I (12) wifi: state run -> init\r\n', line.encode('utf-8') + b'\r\n']

    def write(self, data):
        line = data.decode('utf-8').rstrip('\n')
        self.sent.append(line)
        word = line.split('\t')[0]
        if self.upload:
            if line == '.':
                self.reply(f'OK saved {self.upload}')
                self.upload = None
            else:
                self.saved[self.upload] = self.saved.get(self.upload, '') + line + '\n'
        elif word in self.errors:
            self.reply(self.errors[word])
        elif word == 'status':
            self.reply('STATUS ' + json.dumps({'fw': self.fw}))
        elif word == 'csr':
            self.reply('CSR', *self.csr.decode('ascii').splitlines(), 'END')
        elif word.startswith('put '):
            self.upload = word[4:]
            self.reply('READY')
        elif word == 'wifi':
            self.reply('OK saved wifi')
        elif word == 'reboot':
            self.reply('OK restarting', 'WiFi connected, address 192.168.137.50')

    def readline(self):
        return self.output.pop(0) if self.output else b''

    def flush(self):
        pass

    def reset_input_buffer(self):
        self.output.clear()

    def close(self):
        self.closed = True


class ProvisionEsp32Tests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.pki = Path(folder.name)
        self.ca_key = ec.generate_private_key(ec.SECP256R1())
        name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, 'Test CA')])
        now = datetime.now(timezone.utc)
        self.ca = (x509.CertificateBuilder().subject_name(name).issuer_name(name)
                   .public_key(self.ca_key.public_key()).serial_number(x509.random_serial_number())
                   .not_valid_before(now - timedelta(minutes=5)).not_valid_after(now + timedelta(days=1))
                   .add_extension(x509.BasicConstraints(ca=True, path_length=0), True)
                   .sign(self.ca_key, hashes.SHA256()))
        (self.pki / 'ca.crt').write_bytes(self.ca.public_bytes(PEM))
        (self.pki / 'ca.key').write_bytes(self.ca_key.private_bytes(
            PEM, serialization.PrivateFormat.PKCS8, serialization.BestAvailableEncryption(b'test-only')))
        (self.pki / 'inventory.json').write_text('[]')
        for target, name, value in ((p.keystore, 'password_for', lambda path: 'test-only'), (p, 'PKI', self.pki)):
            patcher = patch.object(target, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def run_main(self, fake, *argv, answer=None):
        out = io.StringIO()
        error = None
        with patch.object(p, 'open_port', return_value=fake), redirect_stdout(out), redirect_stderr(out), \
                patch.object(p.subprocess, 'run', return_value=answer or hotspot_answer()):
            try:
                p.main([*argv, '--port', 'FAKE'])
            except SystemExit as exc:
                error = str(exc)
        return out.getvalue(), error

    def files(self):
        return {path.name: path.read_bytes() for path in self.pki.iterdir()}

    def check_refused(self, fake, message):
        before = self.files()
        out, error = self.run_main(fake, 'cert')
        self.assertIn(message, error)
        self.assertEqual(self.files(), before)
        self.assertFalse([line for line in fake.sent if line.startswith('put')])
        self.assertTrue(fake.closed)

    def test_certificate_has_the_lab_client_profile(self):
        csr, key = make_csr()
        fake = FakeSerial(csr)
        out, error = self.run_main(fake, 'cert')
        self.assertIsNone(error)
        cert = x509.load_pem_x509_certificate((self.pki / 'sensor01-esp32.crt').read_bytes())
        self.assertEqual(fake.saved['cert'].encode(), cert.public_bytes(PEM))
        self.assertEqual(fake.saved['ca'].encode(), self.ca.public_bytes(PEM))
        cert.verify_directly_issued_by(self.ca)
        self.assertEqual(cert.subject.rfc4514_string(), 'CN=sensor01')
        self.assertEqual(cert.public_key().public_numbers(), key.public_key().public_numbers())
        self.assertEqual(cert.not_valid_after_utc - cert.not_valid_before_utc, timedelta(days=180, minutes=5))
        found = {type(e.value): (e.critical, e.value) for e in cert.extensions}
        self.assertEqual(len(found), 5)
        self.assertEqual(found[x509.BasicConstraints], (True, x509.BasicConstraints(ca=False, path_length=None)))
        critical, usage = found[x509.KeyUsage]
        self.assertTrue(critical and usage.digital_signature)
        self.assertFalse(any((usage.content_commitment, usage.key_encipherment, usage.data_encipherment,
                              usage.key_agreement, usage.key_cert_sign, usage.crl_sign)))
        self.assertEqual(list(found[x509.ExtendedKeyUsage][1]), [ExtendedKeyUsageOID.CLIENT_AUTH])
        self.assertEqual(found[x509.SubjectKeyIdentifier][1], x509.SubjectKeyIdentifier.from_public_key(key.public_key()))
        self.assertEqual(found[x509.AuthorityKeyIdentifier][1],
                         x509.AuthorityKeyIdentifier.from_issuer_public_key(self.ca_key.public_key()))
        entry, = json.loads((self.pki / 'inventory.json').read_text())
        self.assertEqual(sorted(entry), ['expires', 'location', 'serial', 'subject'])
        self.assertEqual(entry['serial'], str(cert.serial_number))

    def test_old_certificate_is_kept_for_revocation(self):
        csr, _ = make_csr()
        self.run_main(FakeSerial(csr), 'cert')
        old = (self.pki / 'sensor01-esp32.crt').read_bytes()
        serial = x509.load_pem_x509_certificate(old).serial_number
        out, error = self.run_main(FakeSerial(csr), 'cert')
        self.assertIsNone(error)
        name = f'sensor01-esp32.{serial:x}'
        self.assertEqual((self.pki / f'{name}.crt').read_bytes(), old)
        self.assertNotEqual((self.pki / 'sensor01-esp32.crt').read_bytes(), old)
        self.assertIn(f'--revoke {name}', out)
        first, second = json.loads((self.pki / 'inventory.json').read_text())
        self.assertIn(f'{name}.crt', first['location'])
        self.assertIn('sensor01-esp32.crt', second['location'])
        self.assertEqual(list(self.pki.glob('*.tmp')), [])

    def test_wrong_name_is_refused(self):
        for name in ('bridge', 'Sensor01', 'sensor01 '):
            self.check_refused(FakeSerial(make_csr(name)[0]), 'name is not sensor01')

    def test_tampered_csr_is_refused(self):
        der = bytearray(x509.load_pem_x509_csr(make_csr()[0]).public_bytes(serialization.Encoding.DER))
        der[-1] ^= 1  # last byte of the signature
        body = base64.encodebytes(bytes(der)).decode('ascii')
        pem = f'-----BEGIN CERTIFICATE REQUEST-----\n{body}-----END CERTIFICATE REQUEST-----\n'.encode()
        self.check_refused(FakeSerial(pem), 'signature is wrong')

    def test_wrong_key_type_is_refused(self):
        for key in (rsa.generate_private_key(65537, 2048), ec.generate_private_key(ec.SECP384R1())):
            self.check_refused(FakeSerial(make_csr(key=key)[0]), 'not EC P-256')

    def test_other_firmware_gets_nothing_written(self):
        for command in ('wifi', 'cert', 'setup'):
            fake = FakeSerial(make_csr()[0], fw='factory-demo')
            out, error = self.run_main(fake, command)
            self.assertIn('nothing written', error)
            self.assertEqual(fake.sent, ['status'])

    def test_setup_sends_everything_and_reports_wifi(self):
        fake = FakeSerial(make_csr()[0])
        out, error = self.run_main(fake, 'setup')
        self.assertIsNone(error)
        self.assertIn(f'wifi\tLab Spot\t{SECRET}', fake.sent)
        self.assertEqual(sorted(fake.saved), ['ca', 'cert'])
        self.assertIn('reboot', fake.sent)
        self.assertIn('WiFi connected, address', out)
        self.assertNotIn(SECRET, out)
        self.assertNotIn('Warning', out)

    def test_password_is_never_shown(self):
        out, error = self.run_main(FakeSerial(errors={'wifi': f'ERR bad value {SECRET}'}), 'wifi')
        self.assertIn('ERR bad value ***', error)
        self.assertNotIn(SECRET, out + error)
        out, error = self.run_main(FakeSerial(), 'wifi', answer=hotspot_answer(code=1))
        self.assertIn('could not read', error)
        self.assertNotIn(SECRET, out + error)
        self.assertNotIn(hotspot_answer().stdout.strip(), out + error)

    def test_bad_hotspot_settings_are_not_sent(self):
        for answer in (hotspot_answer(password='short'), hotspot_answer(password='tab\there-long'),
                       hotspot_answer(ssid='two\nlines')):
            fake = FakeSerial()
            out, error = self.run_main(fake, 'wifi', answer=answer)
            self.assertIn('hotspot', error)
            self.assertEqual(fake.sent, ['status'])

    def test_other_band_gives_a_warning(self):
        out, error = self.run_main(FakeSerial(), 'wifi', answer=hotspot_answer(band=2))
        self.assertIsNone(error)
        self.assertIn('2.4 GHz', out)

    def test_status_and_error_answers(self):
        out, error = self.run_main(FakeSerial(), 'status')
        self.assertEqual(json.loads(out), {'fw': 'greenhouse-1'})
        out, error = self.run_main(FakeSerial(errors={'csr': 'ERR no key'}), 'cert')
        self.assertEqual(error, 'board: ERR no key')

    def test_silent_board_times_out(self):
        fake = FakeSerial()
        fake.write = lambda data: None
        with self.assertRaisesRegex(SystemExit, 'no "STATUS "'):
            p.Board(fake, timeout=0.05).status()

    def test_port_is_found_by_usb_vendor(self):
        def port(device, vid):
            return SimpleNamespace(device=device, vid=vid)
        self.assertEqual(p.find_port([port('COM1', None), port('COM7', 0x303A)]), 'COM7')
        with self.assertRaisesRegex(SystemExit, '--port'):
            p.find_port([port('COM3', 0x1A86), port('COM4', 0x10C4)])
        with self.assertRaisesRegex(SystemExit, 'no board'):
            p.find_port([])


if __name__ == '__main__':
    unittest.main()
