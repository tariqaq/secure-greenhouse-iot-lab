import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec

from src import updater

class UpdateTests(unittest.TestCase):
    def test_restart_tamper_and_rollback(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d); key = ec.generate_private_key(ec.SECP256R1())
            def signed(version):
                data = json.dumps({'version':version,'value':'test'}).encode()
                return data, key.sign(data, ec.ECDSA(hashes.SHA256()))
            def apply(version, signed_version=None):
                updater.apply_update(signed(version)[0], signed(signed_version or version)[1], key.public_key(), p/'state')
            def command(version):
                (p/'pub').write_bytes(key.public_key().public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo))
                data, signature = signed(version)
                (p/'doc').write_bytes(data); (p/'sig').write_bytes(signature)
                return subprocess.run([sys.executable, 'src/updater.py', str(p/'doc'), str(p/'sig'), str(p/'pub'), str(p/'state')], capture_output=True).returncode
            self.assertEqual(command(2), 0)
            for args, error in (((3, 4), 'invalid signature'), ((2,), 'rollback or replay'), ((1,), 'rollback or replay')):
                with self.subTest(args=args), self.assertRaisesRegex(ValueError, error):
                    apply(*args)
            self.assertNotEqual(command(1), 0)
            apply(3)
            self.assertEqual(json.loads((p/'state').read_text())['version'], 3)

if __name__ == '__main__': unittest.main()
