"""Signed firmware updates for the ESP32 board over USB (Lab 3 Part E).

  newkey                 make the signing key and the public key for the firmware
  sign IMAGE VERSION     write IMAGE.manifest and IMAGE.sig
  send IMAGE             send a signed image to the board

The board checks the signature, the version and the hash itself. This program only delivers."""
import argparse
import base64
import hashlib
import sys
import time
import zlib
from pathlib import Path

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec

sys.path.insert(0, str(Path(__file__).resolve().parent))
import provision_esp32 as board_tool
import keystore

KEY = Path('.local/pki/fw_sign.key')
MODEL = 'greenhouse-esp32s3'
CHUNK = 384


def new_key(path):
    if path.exists():
        raise SystemExit(f'{path} exists already; the board trusts only this key')
    key = ec.generate_private_key(ec.SECP256R1())
    path.write_bytes(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    keystore.protect(path.parent)
    public = key.public_key().public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo)
    path.with_suffix('.pub').write_bytes(public)
    return public.decode('ascii')


def manifest(image, version):
    return f'{MODEL} {version} {len(image)} {hashlib.sha256(image).hexdigest()}'.encode('ascii')


def sign(path, version, key_path):
    if version < 1:
        raise SystemExit('VERSION starts at 1')
    password = keystore.password_for(key_path)
    key = serialization.load_pem_private_key(key_path.read_bytes(), password=password.encode() if password else None)
    text = manifest(path.read_bytes(), version)
    Path(f'{path}.manifest').write_bytes(text)
    Path(f'{path}.sig').write_bytes(key.sign(text, ec.ECDSA(hashes.SHA256())))
    print(text.decode('ascii'))


def answer(board, seconds, *starts):
    """The next line that starts with one of the texts. None when the time is up."""
    deadline = time.monotonic() + seconds
    while (line := board.read(deadline)) is not None:
        if line.startswith('ERR') and line != 'ERR unknown command':  # that one is a line with lost bytes
            raise SystemExit(f'board: {line}')
        if line.startswith(starts):
            return line
    return None


def send_chunk(board, number, data):
    text = f'd {number} {zlib.crc32(data):08x} {base64.b64encode(data).decode("ascii")}'
    for attempt in range(8):
        if attempt:
            board.send('')  # ends a line that lost its line break
        board.send(text)
        if answer(board, 3, f'OK {number}.', 'AGAIN') == f'OK {number}.':
            return attempt
    raise SystemExit(f'the board did not take part {number}')


def send(board, path):
    image, text, signature = (Path(f'{path}{end}').read_bytes() for end in ('', '.manifest', '.sig'))
    board.check_firmware()
    board.command('update ' + ' '.join(base64.b64encode(part).decode('ascii') for part in (text, signature)))
    if not answer(board, 10, 'READY'):
        raise SystemExit('no answer from the board')
    print('signature and version accepted')
    parts = [image[i:i + CHUNK] for i in range(0, len(image), CHUNK)]
    repeated = 0
    for number, data in enumerate(parts):
        repeated += send_chunk(board, number, data)
        if number % 500 == 0:
            print(f'{number * 100 // len(parts)} %', flush=True)
    board.send('update end')
    done = answer(board, 30, 'OK update')
    if not done:
        raise SystemExit('the board did not confirm the update')
    print(f'{done} ({len(parts)} parts, {repeated} repeated)')


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest='command', required=True)
    commands.add_parser('newkey')
    one = commands.add_parser('sign')
    one.add_argument('image', type=Path)
    one.add_argument('version', type=int)
    one = commands.add_parser('send')
    one.add_argument('image', type=Path)
    one.add_argument('--port', help='for example COM5')
    args = parser.parse_args(argv)
    if args.command == 'newkey':
        print(new_key(KEY))
    elif args.command == 'sign':
        sign(args.image, args.version, KEY)
    else:
        try:
            port = board_tool.open_port(args.port or board_tool.find_port())
            try:
                send(board_tool.Board(port), args.image)
            finally:
                port.close()
        except OSError as exc:
            raise SystemExit(f'error: {exc}') from None


if __name__ == '__main__':
    sys.stdout.reconfigure(errors='replace')
    main()
