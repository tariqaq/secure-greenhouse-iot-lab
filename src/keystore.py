"""Password for the lab private keys, stored with Windows DPAPI for the signed-in user."""

import ctypes
import os
import secrets
import ssl
import sys
import tempfile
import time
from ctypes import wintypes
from pathlib import Path

PKI_DIR = Path(__file__).resolve().parent.parent / ".local" / "pki"
PASSWORD_FILE = "key-password.dpapi"
PLAIN_KEYS = ("broker.key",)  # the Mosquitto service cannot ask for a password


class _Blob(ctypes.Structure):
    _fields_ = [("size", wintypes.DWORD), ("data", ctypes.c_void_p)]


def _dpapi(function: str, data: bytes) -> bytes:
    """CryptProtectData or CryptUnprotectData, user scope, without any user interface."""
    crypt32 = ctypes.WinDLL("crypt32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32")
    kernel32.LocalFree.argtypes = [ctypes.c_void_p]
    buffer = ctypes.create_string_buffer(data, len(data))
    source, result = _Blob(len(data), ctypes.addressof(buffer)), _Blob()
    ui_forbidden = 1
    if not getattr(crypt32, function)(ctypes.byref(source), None, None, None, None,
                                      ui_forbidden, ctypes.byref(result)):
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        return ctypes.string_at(result.data, result.size)
    finally:
        kernel32.LocalFree(result.data)


def _encrypted(path: Path) -> bool:
    return path.is_file() and b"ENCRYPTED" in path.read_bytes()


def _read_password(secret: Path) -> str:
    return _dpapi("CryptUnprotectData", secret.read_bytes()).decode("ascii")


def password_for(key_path) -> str | None:
    """Password of an encrypted PEM key, or None if there is nothing to unlock it with or for."""
    key = Path(key_path).resolve()
    if os.name != "nt" or not _encrypted(key):
        return None
    for secret in (key.parent / PASSWORD_FILE, key.parent.parent / "pki" / PASSWORD_FILE):
        if secret.is_file():
            return _read_password(secret)
    return None


def https_session(ca, cert=None, key=None):
    """requests.Session that trusts only ca and can use an encrypted client key."""
    import requests

    context = ssl.create_default_context(cafile=str(ca))
    if cert:
        # "" makes a missing password an error instead of a prompt on the console.
        context.load_cert_chain(str(cert), str(key), password_for(key) or "")

    class Adapter(requests.adapters.HTTPAdapter):
        def init_poolmanager(self, *args, **kwargs):
            super().init_poolmanager(*args, ssl_context=context, **kwargs)

        def cert_verify(self, conn, url, verify, cert):
            pass  # requests would add its public CA bundle to the context

    session = requests.Session()
    session.trust_env = False
    session.mount("https://", Adapter())
    return session


def _copy_access_rights(source: Path, target: str):
    advapi32 = ctypes.WinDLL("advapi32", use_last_error=True)
    dacl, needed = 4, wintypes.DWORD()
    advapi32.GetFileSecurityW(str(source), dacl, None, 0, ctypes.byref(needed))
    descriptor = ctypes.create_string_buffer(needed.value)
    if not (advapi32.GetFileSecurityW(str(source), dacl, descriptor, needed, ctypes.byref(needed))
            and advapi32.SetFileSecurityW(target, dacl, descriptor)):
        raise ctypes.WinError(ctypes.get_last_error())


def _write_atomic(path: Path, data: bytes, move, like: Path | None = None):
    handle, temp = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
    try:
        with os.fdopen(handle, "wb") as file:
            if like:
                _copy_access_rights(like, temp)
            file.write(data)
            file.flush()
            os.fsync(file.fileno())
        for attempt in range(50):
            try:
                move(temp, path)
                return
            except PermissionError:  # another program is reading the old key
                if attempt == 49:
                    raise
                time.sleep(0.1)
    finally:
        Path(temp).unlink(missing_ok=True)


def protect(pki_dir: Path = PKI_DIR) -> int:
    """Encrypt every key in pki_dir except broker.key; return how many were changed."""
    from cryptography.hazmat.primitives import serialization

    def plain(key):
        return key.private_bytes(serialization.Encoding.DER, serialization.PrivateFormat.PKCS8,
                                 serialization.NoEncryption())

    keys = sorted(p for p in pki_dir.glob("*.key") if p.name not in PLAIN_KEYS)
    if not keys:
        return 0
    secret = pki_dir / PASSWORD_FILE
    if not secret.is_file():
        locked = [p for p in (*keys, pki_dir.parent / "backup" / "backup.key") if _encrypted(p)]
        if locked:
            raise SystemExit(f"{secret} is missing but {locked[0].name} is encrypted; restore the password file")
        new = secrets.token_urlsafe(32).encode("ascii")
        try:
            # os.rename does not overwrite on Windows: a second run keeps the first password.
            _write_atomic(secret, _dpapi("CryptProtectData", new), os.rename)
        except FileExistsError:
            pass
    password = _read_password(secret).encode("ascii")
    changed = 0
    for path in keys:
        data = path.read_bytes()
        if _encrypted(path):
            serialization.load_pem_private_key(data, password)  # stop if the password does not fit
            continue
        key = serialization.load_pem_private_key(data, None)
        locked = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                   serialization.BestAvailableEncryption(password))
        if plain(serialization.load_pem_private_key(locked, password)) != plain(key):
            raise SystemExit(f"encrypted copy of {path.name} differs; key left unchanged")
        _write_atomic(path, locked, os.replace, like=path)
        changed += 1
    return changed


def export(name: str, pki_dir: Path = PKI_DIR) -> bytes:
    """Unencrypted PEM of one key."""
    from cryptography.hazmat.primitives import serialization

    path = pki_dir / f"{name}.key"
    password = password_for(path)
    key = serialization.load_pem_private_key(path.read_bytes(), password.encode("ascii") if password else None)
    return key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                             serialization.NoEncryption())


def recovery(file, pki_dir: Path = PKI_DIR) -> Path:
    """Write the key password as text to a new file outside the repository."""
    path = Path(file).resolve()
    if path.is_relative_to(pki_dir.resolve().parent.parent):
        raise SystemExit("choose a file outside the repository, for example on a USB stick")
    password = _read_password(pki_dir / PASSWORD_FILE)
    try:
        with open(path, "x", encoding="ascii") as out:
            out.write(password + "\n")
    except FileExistsError:
        raise SystemExit(f"{path} exists already") from None
    return path


def recover(file, pki_dir: Path = PKI_DIR) -> Path:
    """Store the password of a recovery file for the current Windows account."""
    from cryptography.hazmat.primitives import serialization

    secret = pki_dir / PASSWORD_FILE
    if secret.is_file():
        try:
            _read_password(secret)
        except (OSError, ValueError):
            pass  # reset Windows password or other account
        else:
            raise SystemExit(f"{secret} still works; nothing changed")
    keys = [p for p in (*sorted(pki_dir.glob("*.key")), pki_dir.parent / "backup" / "backup.key")
            if _encrypted(p)]
    if not keys:
        raise SystemExit("no encrypted key to check the recovery file against")
    try:
        password = Path(file).read_text(encoding="ascii").strip().encode("ascii")
        serialization.load_pem_private_key(keys[0].read_bytes(), password)
    except (ValueError, TypeError):
        raise SystemExit("the recovery file does not fit the keys; nothing changed") from None
    _write_atomic(secret, _dpapi("CryptProtectData", password), os.replace)
    return secret


def main(argv):
    if argv == ["protect"]:
        print(f"{protect()} keys encrypted")
    elif len(argv) == 2 and argv[0] == "export":
        sys.stdout.buffer.write(export(argv[1]))
    elif len(argv) == 2 and argv[0] in ("recovery", "recover"):
        print((recovery if argv[0] == "recovery" else recover)(argv[1]))
    else:
        raise SystemExit("usage: keystore.py protect | export NAME | recovery FILE | recover FILE")


if __name__ == "__main__":
    main(sys.argv[1:])
