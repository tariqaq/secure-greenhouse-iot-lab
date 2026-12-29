"""update_esp32.py with a throwaway key and a fake board that checks like the firmware."""
import base64
import hashlib
import importlib.util
import io
import re
import tempfile
import unittest
import zlib
from contextlib import redirect_stdout
from pathlib import Path

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec

spec = importlib.util.spec_from_file_location('update_esp32', 'scripts/update_esp32.py')
u = importlib.util.module_from_spec(spec); spec.loader.exec_module(u)


class FakeBoard:
    def __init__(self, public, version=3, lose=()):
        self.public, self.version, self.lose = public, version, set(lose)
        self.lines, self.image, self.plan = [], b'', None

    def check_firmware(self): pass

    def command(self, line): self.send(line)

    def read(self, deadline): return self.lines.pop(0) if self.lines else None

    def send(self, line):
        self.lines.append('sent 24.0 C  45.0 %')
        words = line.split(' ')
        if line == 'update end':
            good = hashlib.sha256(self.image).hexdigest() == self.plan[2]
            self.lines.append(f'OK update {self.plan[0]} installed' if good else 'ERR the image does not match the signed manifest')
        elif words[0] == 'update':
            text, signature = (base64.b64decode(word) for word in words[1:])
            try: self.public.verify(signature, text, ec.ECDSA(hashes.SHA256()))
            except InvalidSignature: return self.lines.append('ERR invalid signature')
            found = re.fullmatch(r'greenhouse-esp32s3 (\d+) (\d+) ([0-9a-f]{64})', text.decode('ascii'))
            self.plan = (int(found[1]), int(found[2]), found[3])
            self.lines.append('READY' if self.plan[0] > self.version else 'ERR rollback')
        elif words[0] == 'd':
            number, data = int(words[1]), base64.b64decode(words[3])
            if number in self.lose:
                self.lose.discard(number)
                return self.lines.append('AGAIN')
            if zlib.crc32(data) != int(words[2], 16): return self.lines.append('AGAIN')
            self.image += data
            self.lines.append(f'OK {number}.')


class SignedUpdateTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory(); self.addCleanup(folder.cleanup)
        self.key = ec.generate_private_key(ec.SECP256R1())
        self.key_path, self.image = Path(folder.name, 'fw.key'), Path(folder.name, 'fw.bin')
        self.write_key(self.key)
        self.image.write_bytes(bytes(range(256)) * 5)

    def write_key(self, key):
        self.key_path.write_bytes(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))

    def run_update(self, version=4, change=None, **board):
        out = io.StringIO()
        with redirect_stdout(out):
            u.sign(self.image, version, self.key_path)
            if change: change()
            fake = FakeBoard(self.key.public_key(), **board)
            u.send(fake, self.image)
        return fake, out.getvalue()

    def test_signed_newer_image_is_installed_and_lost_parts_are_repeated(self):
        fake, out = self.run_update(lose=[0, 2])
        self.assertEqual(fake.image, self.image.read_bytes())
        self.assertIn('OK update 4 installed (4 parts, 2 repeated)', out)

    def test_changed_image_is_refused(self):
        def change():
            data = bytearray(self.image.read_bytes()); data[700] ^= 1; self.image.write_bytes(data)
        with self.assertRaisesRegex(SystemExit, 'does not match'): self.run_update(change=change)

    def test_changed_manifest_is_refused(self):
        path = Path(f'{self.image}.manifest')
        with self.assertRaisesRegex(SystemExit, 'invalid signature'):
            self.run_update(change=lambda: path.write_bytes(path.read_bytes().replace(b' 4 ', b' 9 ')))

    def test_other_key_is_refused(self):
        self.write_key(ec.generate_private_key(ec.SECP256R1()))
        with self.assertRaisesRegex(SystemExit, 'invalid signature'): self.run_update()

    def test_same_or_older_version_is_refused(self):
        for version in (2, 3):
            with self.assertRaisesRegex(SystemExit, 'rollback'): self.run_update(version=version)

    def test_existing_key_is_kept(self):
        with self.assertRaisesRegex(SystemExit, 'exists already'): u.new_key(self.key_path)


if __name__ == '__main__': unittest.main()
