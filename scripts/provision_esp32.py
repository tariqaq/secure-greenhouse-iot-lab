"""Set up the ESP32 sensor board over USB: Wi-Fi of the laptop hotspot and a client certificate."""
import argparse
import base64
import json
import os
import re
import secrets
import subprocess
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID, ExtendedKeyUsageOID

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'src'))
import keystore

PKI = Path('.local/pki')
DEVICE = 'sensor01'
CERT = 'sensor01-esp32'
MAC = Path('.local/esp32_mac.txt')  # read by src/relay.py
PIN_FILE = 'esp32_pin.enc'
USB_VENDORS = (0x0403, 0x1A86, 0x10C4, 0x303A)
BASE64 = re.compile(r'[A-Za-z0-9+/=]+\Z')

# Windows PowerShell 5.1 can load WinRT types. The answer is base64 so that any character survives.
HOTSPOT = """
$ErrorActionPreference = 'Stop'
$net = [Windows.Networking.Connectivity.NetworkInformation, Windows.Networking.Connectivity, ContentType=WindowsRuntime]
$type = [Windows.Networking.NetworkOperators.NetworkOperatorTetheringManager, Windows.Networking.NetworkOperators, ContentType=WindowsRuntime]
$profile = $net::GetInternetConnectionProfile()
if (-not $profile) { $profile = $net::GetConnectionProfiles() | Select-Object -First 1 }
$config = $type::CreateFromConnectionProfile($profile).GetCurrentAccessPointConfiguration()
$json = @{ssid = $config.Ssid; password = $config.Passphrase; band = [int]$config.Band} | ConvertTo-Json -Compress
[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($json))
"""


def serial_module():
    try:
        import serial
        import serial.tools.list_ports
    except ImportError:
        raise SystemExit(r'pyserial is missing; install it with: .local\Scripts\python.exe -m pip install pyserial') from None
    return serial


def find_port(ports=None):
    if ports is None:
        ports = serial_module().tools.list_ports.comports()
    found = [port.device for port in ports if port.vid in USB_VENDORS]
    if len(found) != 1:
        raise SystemExit(f'several boards found ({", ".join(found)}); use --port' if found else 'no board found; connect it or use --port')
    return found[0]


def read_pins():
    """[PIN], or [new, old] while the board has not confirmed the new one."""
    path = PKI / PIN_FILE
    if not path.is_file():
        return []
    return keystore._dpapi('CryptUnprotectData', path.read_bytes()).decode('ascii').split()


def write_pins(*pins):
    data = keystore._dpapi('CryptProtectData', ' '.join(pins).encode('ascii'))
    keystore._write_atomic(PKI / PIN_FILE, data, os.replace)


def open_port(name):
    port = serial_module().Serial()
    port.port, port.baudrate, port.timeout, port.write_timeout = name, 115200, 1, 10
    port.dtr = port.rts = False  # set before open so that the board does not restart
    port.open()
    return port


class Board:
    """Line protocol of the firmware. Log lines between the answers are skipped."""

    def __init__(self, port, timeout=10):
        self.port = port
        self.timeout = timeout
        self.partial = b''

    def read(self, deadline):
        """Next complete line, or None when the time is up."""
        while time.monotonic() < deadline:
            self.partial += self.port.readline()
            if self.partial.endswith(b'\n'):
                line, self.partial = self.partial, b''
                return line.decode('utf-8', 'replace').rstrip('\r\n')
        return None

    def send(self, line):
        self.port.write((line + '\n').encode('utf-8'))
        self.port.flush()

    def command(self, line):
        self.port.reset_input_buffer()
        self.partial = b''
        self.send(line)

    def expect(self, start):
        deadline = time.monotonic() + self.timeout
        while (line := self.read(deadline)) is not None:
            if line.startswith(start):
                return line
            if line.startswith('ERR'):
                raise SystemExit(f'board: {line}')
        raise SystemExit(f'no "{start}" from the board')

    def status(self):
        for _ in range(3):  # the USB line can lose a character
            self.command('status')
            try:
                status = json.loads(self.expect('STATUS ')[len('STATUS '):])
                break
            except ValueError:
                status = None
        if not isinstance(status, dict):
            raise SystemExit('the board sent an unreadable status')
        mac = str(status.get('mac', '')).lower()
        if re.fullmatch('([0-9a-f]{2}:){5}[0-9a-f]{2}', mac) and MAC.parent.is_dir():
            replace_file(MAC, f'{mac}\n'.encode('ascii'))
        return status

    def check_firmware(self):
        """Status of a greenhouse board. A board that is locked by a PIN gets unlocked."""
        status = self.status()
        if not str(status.get('fw', '')).startswith('greenhouse'):
            raise SystemExit('the board does not run the greenhouse firmware; nothing written')
        if status.get('pin') and not status.get('unlocked'):
            self.unlock()
        return status

    def unlock(self):
        """Send the stored PIN and return it."""
        pins = read_pins()
        if not pins:
            raise SystemExit(f'the board is locked and there is no PIN in {PKI / PIN_FILE}')
        # The older one first: it is the one the board last confirmed.
        for pin in reversed(pins):
            self.command(f'unlock {pin}')
            try:
                self.expect('OK unlocked')
                return pin
            except SystemExit as exc:
                if str(exc) != 'board: ERR wrong PIN' or pin == pins[0]:
                    raise

    def csr(self):
        self.command('csr')
        self.expect('CSR')
        deadline = time.monotonic() + self.timeout
        pem = []
        while (line := self.read(deadline)) is not None:
            if line == 'END':
                return ('\n'.join(pem) + '\n').encode('ascii')
            if line.startswith('ERR'):
                raise SystemExit(f'board: {line}')
            if line.startswith('-----') or BASE64.match(line):
                pem.append(line)
        raise SystemExit('no "END" after the CSR from the board')

    def put(self, name, pem):
        self.command(f'put {name}')
        self.expect('READY')
        for line in pem.decode('ascii').splitlines():
            self.send(line)
        self.send('.')
        self.expect(f'OK saved {name}')


def hotspot():
    result = subprocess.run(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', HOTSPOT],
                            capture_output=True, text=True, errors='replace', timeout=60)
    try:
        if result.returncode:
            raise ValueError
        data = json.loads(base64.b64decode(result.stdout.strip(), validate=True).decode('utf-8'))
        return data['ssid'], data['password'], data['band']
    except (ValueError, KeyError, TypeError):
        # The output is not shown because it can hold the password.
        raise SystemExit('could not read the Windows mobile hotspot settings') from None


def set_wifi(board):
    board.check_firmware()
    ssid, password, band = hotspot()
    if not ssid or any(c in ssid + password for c in '\t\r\n'):
        raise SystemExit('the hotspot name or password is empty or has a tab or newline')
    if len(password) < 8:
        raise SystemExit('the hotspot password is shorter than 8 characters')
    if band != 1:
        print('Warning: the hotspot band is not set to 2.4 GHz; the ESP32 cannot join 5 GHz')
    board.command(f'wifi\t{ssid}\t{password}')
    try:
        board.expect('OK saved wifi')
    except SystemExit as exc:
        raise SystemExit(str(exc).replace(password, '***')) from None
    print('Wi-Fi settings saved on the board')


def device_key(pem):
    """Public key of the board. Nothing else is taken from the CSR."""
    try:
        csr = x509.load_pem_x509_csr(pem)
        valid = csr.is_signature_valid
    except ValueError:
        raise SystemExit('the CSR from the board is unreadable') from None
    if not valid:
        raise SystemExit('the CSR signature is wrong')
    if [a.value for a in csr.subject.get_attributes_for_oid(NameOID.COMMON_NAME)] != [DEVICE]:
        raise SystemExit(f'the CSR name is not {DEVICE}')
    key = csr.public_key()
    if not isinstance(key, ec.EllipticCurvePublicKey) or key.curve.name != 'secp256r1':
        raise SystemExit('the CSR key is not EC P-256')
    return key


def replace_file(path, data):
    temp = path.with_name(path.name + '.tmp')
    temp.write_bytes(data)
    os.replace(temp, path)


def issue(public_key, folder):
    """Sign a client certificate like generate_pki.py; return the CA and new certificate as PEM."""
    ca_pem = (folder / 'ca.crt').read_bytes()
    ca = x509.load_pem_x509_certificate(ca_pem)
    password = keystore.password_for(folder / 'ca.key')
    ca_key = serialization.load_pem_private_key((folder / 'ca.key').read_bytes(), password=password.encode() if password else None)
    now = datetime.now(timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, DEVICE)])).issuer_name(ca.subject).public_key(public_key)
        .serial_number(x509.random_serial_number())
        .not_valid_before(now-timedelta(minutes=5)).not_valid_after(now+timedelta(days=180))
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), True)
        .add_extension(x509.KeyUsage(digital_signature=True, content_commitment=False, key_encipherment=False, data_encipherment=False, key_agreement=False, key_cert_sign=False, crl_sign=False, encipher_only=False, decipher_only=False), True)
        .add_extension(x509.SubjectKeyIdentifier.from_public_key(public_key), False)
        .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(ca_key.public_key()), False)
        .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.CLIENT_AUTH]), False)
        .sign(ca_key, hashes.SHA256())
    )
    pem = cert.public_bytes(serialization.Encoding.PEM)
    path = folder / f'{CERT}.crt'
    listing = folder / 'inventory.json'
    inventory = json.loads(listing.read_text())
    if path.exists():
        old = x509.load_pem_x509_certificate(path.read_bytes())
        kept = f'{CERT}.{old.serial_number:x}'
        os.replace(path, folder / f'{kept}.crt')
        for entry in inventory:
            if entry['serial'] == str(old.serial_number):
                entry['location'] = f'Replaced ESP32 certificate (.local/pki/{kept}.crt)'
        print(f'The old certificate {kept} stays valid until it is revoked:')
        print(rf'  .local\Scripts\python.exe scripts\manage_crl.py --revoke {kept}')
    replace_file(path, pem)
    inventory.append({'subject': cert.subject.rfc4514_string(), 'serial': str(cert.serial_number), 'expires': cert.not_valid_after_utc.isoformat(), 'location': f'Sensor node 1, ESP32-S3 (.local/pki/{CERT}.crt)'})
    replace_file(listing, json.dumps(inventory, indent=2).encode('utf-8'))
    return ca_pem, pem


def set_cert(board, folder):
    board.check_firmware()
    ca_pem, pem = issue(device_key(board.csr()), folder)
    board.put('ca', ca_pem)
    board.put('cert', pem)
    print('CA and certificate saved on the board')


def reboot(board):
    board.check_firmware()
    board.command('reboot')
    board.expect('OK restarting')


def set_pin(board):
    status = board.check_firmware()
    if 'pin' not in status:
        raise SystemExit('this firmware has no PIN; update the board to greenhouse-5 first')
    # Unlock also an open board: only that tells which of two stored PINs it has.
    old = [board.unlock()] if status['pin'] and read_pins() else []
    pin = f'{secrets.randbelow(10 ** 8):08d}'
    write_pins(pin, *old)  # before setpin, so that a crash cannot lose the PIN of the board
    board.command(f'setpin {pin}')
    board.expect('OK PIN saved')
    write_pins(pin)
    print('New PIN saved on the board and on this laptop')


def show_pin():
    pins = read_pins()
    if not pins:
        raise SystemExit('no PIN is stored on this laptop')
    print(f'PIN: {pins[0]}')
    if pins[1:]:
        print(f'The board did not confirm this PIN. The one before: {pins[1]}')


def wait_for_wifi(board, reopen, timeout=60):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            line = board.read(deadline)
            if line and 'WiFi connected' in line:
                print(line)
                return
        except OSError:  # a native USB port disappears while the board restarts
            board.port.close()
            while time.monotonic() < deadline:
                time.sleep(0.5)
                try:
                    board.port = reopen()
                    break
                except OSError:
                    pass
    raise SystemExit(f'no "WiFi connected" from the board in {timeout} s')


def monitor(board, seconds):
    deadline = time.monotonic() + seconds
    while (line := board.read(deadline)) is not None:
        print(line)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=('status', 'wifi', 'cert', 'setup', 'pin', 'showpin', 'monitor'),
                        help='pin makes and sets a new PIN for the USB commands, showpin shows it')
    parser.add_argument('seconds', nargs='?', type=float, help='for monitor')
    parser.add_argument('--port', help='for example COM5')
    args = parser.parse_args(argv)
    if (args.command == 'monitor') != (args.seconds is not None):
        parser.error('give SECONDS with monitor only')
    if args.command == 'showpin':
        return show_pin()
    name = args.port or find_port()
    try:
        board = Board(open_port(name))
        try:
            if args.command == 'status':
                print(json.dumps(board.status(), indent=2))
            elif args.command == 'monitor':
                monitor(board, args.seconds)
            elif args.command == 'pin':
                set_pin(board)
            else:
                if args.command in ('wifi', 'setup'):
                    set_wifi(board)
                if args.command in ('cert', 'setup'):
                    set_cert(board, PKI)
                if args.command == 'setup':
                    reboot(board)
                    wait_for_wifi(board, lambda: open_port(name))
        finally:
            board.port.close()
    except OSError as exc:
        raise SystemExit(f'error: {exc}') from None


if __name__ == '__main__':
    sys.stdout.reconfigure(errors='replace')  # board text may not fit the console code page
    main()
