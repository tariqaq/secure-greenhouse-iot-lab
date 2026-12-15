import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec

class UpdateTests(unittest.TestCase):
    def test_restart_tamper_and_rollback(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d); key = ec.generate_private_key(ec.SECP256R1())
            (p/'pub').write_bytes(key.public_key().public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo))
            def run(version, signed_version=None):
                data = json.dumps({'version':version,'value':'test'}).encode()
                signed = json.dumps({'version':signed_version if signed_version is not None else version,'value':'test'}).encode()
                (p/'doc').write_bytes(data); (p/'sig').write_bytes(key.sign(signed, ec.ECDSA(hashes.SHA256())))
                return subprocess.run([sys.executable, 'src/updater.py', str(p/'doc'), str(p/'sig'), str(p/'pub'), str(p/'state')], capture_output=True).returncode
            self.assertEqual(run(2), 0)
            self.assertNotEqual(run(3, 4), 0)
            self.assertNotEqual(run(2), 0)
            self.assertNotEqual(run(1), 0)
            self.assertEqual(run(3), 0)
            self.assertEqual(json.loads((p/'state').read_text())['version'], 3)

if __name__ == '__main__': unittest.main()
