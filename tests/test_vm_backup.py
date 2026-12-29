import io
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
import vm_backup

PASSWORD = "test-only-password"


class VmBackupTests(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.work = Path(work.name)
        folder = self.work / "backup"
        for name, value in (("FOLDER", folder), ("KEY", folder / "backup.key"), ("CERT", folder / "backup.crt")):
            patcher = patch.object(vm_backup, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        pki = self.work / "pki"
        pki.mkdir()
        (pki / "ca.key").write_bytes(b"")
        for name, value in (("PKI_DIR", pki), ("password_for", lambda path: PASSWORD)):
            patcher = patch.object(vm_backup.keystore, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        vm_backup.init()

    def encrypt(self, members, label="backup"):
        plain = self.work / f"{label}.tar"
        with tarfile.open(plain, "w") as tar:
            for name, data in members:
                info = tarfile.TarInfo(name)
                info.size = len(data)
                tar.addfile(info, io.BytesIO(data))
        out = self.work / f"{label}.tar.cms"
        subprocess.run([vm_backup.find_openssl(), "cms", "-encrypt", "-binary", "-aes-256-gcm", "-outform", "DER",
                        "-in", str(plain), "-out", str(out), str(vm_backup.CERT)], check=True)
        return out

    def test_init_encrypts_the_key_and_keeps_it(self):
        first = vm_backup.KEY.read_bytes()
        self.assertIn(b"ENCRYPTED PRIVATE KEY", first)
        vm_backup.init()
        self.assertEqual(vm_backup.KEY.read_bytes(), first)

    def test_decrypt_writes_everything_or_nothing(self):
        files = [("mobiusdb.sql.gz", os.urandom(200000)), ("influxdb-security.tar.gz", b"influx")]
        vm_backup.decrypt(self.encrypt(files), self.work / "out")
        for name, data in files:
            self.assertEqual((self.work / "out" / name).read_bytes(), data)

        def refused(number, members, error, changed=False):
            source = self.encrypt(members, str(number))
            if changed:
                data = bytearray(source.read_bytes())
                data[-200] ^= 1
                source.write_bytes(data)
            with self.assertRaisesRegex(RuntimeError, error):
                vm_backup.decrypt(source, self.work / f"refused{number}")
            self.assertFalse((self.work / f"refused{number}").exists())

        names = ("../escape.txt", "/abs.txt", "a\\b.txt", "c:x.txt", "..")
        with ThreadPoolExecutor() as pool:  # each case runs openssl twice
            runs = {name: pool.submit(refused, number, [("good.gz", b"1"), (name, b"2")], "unsafe")
                    for number, name in enumerate(names)}
            runs["changed file"] = pool.submit(refused, len(names), [("mobiusdb.sql.gz", b"x" * 4096)],
                                               "decryption failed", True)
        for name, run in runs.items():
            with self.subTest(name):
                run.result()


@unittest.skipUnless(os.name == "nt" or shutil.which("flock"), "needs bash")
class BackupScriptTests(unittest.TestCase):
    """backup.sh with a real openssl and fake docker, mysqldump, chgrp and flock."""

    def run_backup(self, work, **extra):
        env = dict(os.environ, FAKE=work.as_posix(), **extra)
        script = 'PATH="$(cd "$FAKE/bin" && pwd):$PATH" bash deploy/monitoring/backup.sh'
        git = Path(shutil.which("git")).resolve()
        bash = next((str(p / "bin" / "bash.exe") for p in git.parents if (p / "bin" / "bash.exe").is_file()), "bash")
        return subprocess.run([bash, "-c", script], env=env, capture_output=True, text=True,
                              cwd=Path(__file__).resolve().parents[1])

    def test_one_encrypted_file_or_failure(self):
        with tempfile.TemporaryDirectory() as folder:
            work = Path(folder)
            fakes = {
                "docker": 'case "$1" in cp) mkdir -p "$3"; echo shard > "$3/x";; '
                          'exec) case "$*" in *"influx query"*) printf ",_result,0,42\\r\\n";; esac;; esac',
                "mysqldump": 'echo "-- dump"; exit ${FAIL_DUMP:-0}',
                "chgrp": ":", "flock": ":", "python3": 'echo test-only',
            }
            (work / "bin").mkdir()
            for name, body in fakes.items():
                (work / "bin" / name).write_bytes(f"#!/usr/bin/env bash\n{body}\n".encode())
                (work / "bin" / name).chmod(0o755)
            key, cert, secret = work / "key.pem", work / "cert.pem", work / "secret.json"
            subprocess.run([vm_backup.find_openssl(), "req", "-x509", "-newkey", "rsa:2048", "-noenc", "-subj", "/CN=test",
                            "-keyout", str(key), "-out", str(cert)], check=True, capture_output=True)
            secret.write_text("{}")
            (work / ".env").write_text("INFLUX_BUCKET=security\n")
            out = work / "out"
            old = out / "20000101T000000Z"
            old.mkdir(parents=True)
            os.utime(old, (0, 0))
            env = dict(MONITORING_DIR=work.as_posix(), BACKUP_ROOT=out.as_posix(),
                       MOBIUS_SECRET_FILE=secret.as_posix(), BACKUP_CERT=cert.as_posix())

            for failure in ({"FAIL_DUMP": "2"}, {"BACKUP_CERT": (work / "none").as_posix()}):
                self.assertNotEqual(self.run_backup(work, **{**env, **failure}).returncode, 0)
                self.assertEqual([p.name for p in out.iterdir()], [old.name])

            result = self.run_backup(work, **env)
            self.assertEqual(result.returncode, 0, result.stderr)
            [backup] = out.iterdir()
            self.assertTrue(backup.name.endswith(".tar.cms"))
            plain = work / "plain.tar"
            subprocess.run([vm_backup.find_openssl(), "cms", "-decrypt", "-binary", "-inform", "DER", "-in", str(backup),
                            "-recip", str(cert), "-inkey", str(key), "-out", str(plain)], check=True)
            with tarfile.open(plain) as tar:
                self.assertEqual(sorted(tar.getnames()), ["influxdb-security.tar.gz", "mobiusdb.sql.gz"])
                inner = tarfile.open(fileobj=tar.extractfile("influxdb-security.tar.gz"))
                self.assertEqual(inner.extractfile("influxdb/points").read().split()[-1], b"42")


if __name__ == "__main__":
    unittest.main()
