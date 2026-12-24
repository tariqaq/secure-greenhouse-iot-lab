"""Key and certificate for the VM backups, and decryption of one backup copy.

  python src/vm_backup.py init
  python src/vm_backup.py decrypt FILE FOLDER
"""
import datetime
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID

import keystore

FOLDER = Path(__file__).resolve().parents[1] / ".local" / "backup"
KEY = FOLDER / "backup.key"
CERT = FOLDER / "backup.crt"


def init():
    FOLDER.mkdir(parents=True, exist_ok=True)
    if KEY.exists() and CERT.exists():
        return
    if KEY.exists():
        password = keystore.password_for(KEY)
        key = serialization.load_pem_private_key(KEY.read_bytes(), password.encode() if password else None)
    else:
        # the lab has one password; any protected lab key gives it
        password = next(filter(None, map(keystore.password_for, keystore.PKI_DIR.glob("*.key"))), None)
        if not password:
            raise RuntimeError("run keystore.py protect first")
        key = rsa.generate_private_key(public_exponent=65537, key_size=3072)
        KEY.write_bytes(key.private_bytes(
            serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
            serialization.BestAvailableEncryption(password.encode())))
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "greenhouse-backup")])
    now = datetime.datetime.now(datetime.timezone.utc)
    certificate = (x509.CertificateBuilder().subject_name(name).issuer_name(name)
                   .public_key(key.public_key()).serial_number(x509.random_serial_number())
                   .not_valid_before(now - datetime.timedelta(days=1))
                   .not_valid_after(now + datetime.timedelta(days=3650))
                   .add_extension(x509.KeyUsage(False, False, True, False, False, False, False, False, False), critical=True)
                   .sign(key, hashes.SHA256()))
    CERT.write_bytes(certificate.public_bytes(serialization.Encoding.PEM))


def find_openssl():
    """The openssl of Git for Windows, else the one on PATH."""
    git = shutil.which("git") or os.path.join(os.environ.get("ProgramFiles", ""), "Git", "cmd", "git.exe")
    if os.name == "nt" and os.path.isfile(git):
        # <root>/<mingw64|ucrt64|clangarm64>/libexec/git-core
        exec_path = Path(subprocess.check_output([git, "--exec-path"], text=True).strip())
        for candidate in (exec_path.parents[1] / "bin", exec_path.parents[2] / "usr" / "bin"):
            if (candidate / "openssl.exe").is_file():
                return str(candidate / "openssl.exe")
    found = shutil.which("openssl")
    if not found:
        raise RuntimeError("openssl not found")
    return found


def decrypt(source, folder):
    password = keystore.password_for(KEY)
    with tempfile.TemporaryDirectory() as work:
        archive = Path(work) / "backup.tar"
        command = [find_openssl(), "cms", "-decrypt", "-binary", "-inform", "DER", "-in", str(source),
                   "-recip", str(CERT), "-inkey", str(KEY), "-out", str(archive)]
        if password:
            command += ["-passin", "stdin"]
        # a changed file fails the GCM tag check; nothing is unpacked then
        if subprocess.run(command, input=(password or "") + "\n", text=True, capture_output=True).returncode:
            raise RuntimeError("decryption failed")
        with tarfile.open(archive, "r:") as tar:
            members = tar.getmembers()
            for member in members:
                if not member.isfile() or not re.fullmatch(r"[\w-]+(\.[\w-]+)+", member.name):
                    raise RuntimeError("unsafe path in the backup")
            target = Path(folder)
            target.mkdir(parents=True, exist_ok=True)
            for member in members:
                with tar.extractfile(member) as data, open(target / member.name, "xb") as out:
                    shutil.copyfileobj(data, out)


def main(argv):
    try:
        if argv == ["init"]:
            init()
        elif len(argv) == 3 and argv[0] == "decrypt":
            decrypt(argv[1], argv[2])
        else:
            print("usage: vm_backup.py init | decrypt FILE FOLDER", file=sys.stderr)
            return 2
    except (OSError, RuntimeError, ValueError, TypeError, tarfile.TarError, subprocess.CalledProcessError) as error:
        print(f"failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
