import json
import os
import tempfile
from pathlib import Path
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec


def apply_update(document, signature, public_key, state_path):
    try:
        public_key.verify(signature, document, ec.ECDSA(hashes.SHA256()))
    except InvalidSignature as exc:
        raise ValueError("invalid signature") from exc
    data = json.loads(document)
    if not isinstance(data, dict) or type(data.get("version")) is not int or data["version"] < 1:
        raise ValueError("invalid version")
    state_path = Path(state_path)
    old = json.loads(state_path.read_text())['version'] if state_path.exists() else 0
    if data['version'] <= old:
        raise ValueError("rollback or replay")
    state_path.parent.mkdir(parents=True, exist_ok=True)
    fd, name = tempfile.mkstemp(dir=state_path.parent, prefix='.update-')
    try:
        with os.fdopen(fd, 'w') as f:
            json.dump(data, f)
            f.flush()
            os.fsync(f.fileno())
        os.replace(name, state_path)
    finally:
        if os.path.exists(name): os.unlink(name)
    return data


def main():
    import argparse
    import sys
    parser = argparse.ArgumentParser()
    for name in ('document', 'signature', 'public_key', 'state'): parser.add_argument(name)
    args = parser.parse_args()
    try:
        key = serialization.load_pem_public_key(Path(args.public_key).read_bytes())
        data = apply_update(Path(args.document).read_bytes(), Path(args.signature).read_bytes(), key, args.state)
        print(json.dumps({"status": "applied", "version": data["version"]}))
    except Exception as exc:
        print(json.dumps({"status": "rejected", "error": str(exc)}), file=sys.stderr)
        sys.exit(1)

if __name__ == '__main__': main()
