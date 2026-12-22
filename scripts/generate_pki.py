import ipaddress
import json
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID, ExtendedKeyUsageOID


def main():
    dest = Path('.local/pki')
    dest.mkdir(parents=True, exist_ok=True)
    if any(dest.iterdir()): raise SystemExit('PKI directory is not empty; refusing to overwrite')
    now = datetime.now(timezone.utc)
    ca_key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, 'Greenhouse Lab CA')])
    ca = (
        x509.CertificateBuilder()
        .subject_name(name).issuer_name(name).public_key(ca_key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now-timedelta(minutes=5)).not_valid_after(now+timedelta(days=365))
        .add_extension(x509.BasicConstraints(ca=True, path_length=0), True)
        .add_extension(x509.SubjectKeyIdentifier.from_public_key(ca_key.public_key()), False)
        .add_extension(x509.KeyUsage(digital_signature=True, content_commitment=False, key_encipherment=False, data_encipherment=False, key_agreement=False, key_cert_sign=True, crl_sign=True, encipher_only=False, decipher_only=False), True)
        .sign(ca_key, hashes.SHA256())
    )
    ca_aki = x509.AuthorityKeyIdentifier.from_issuer_public_key(ca_key.public_key())
    inventory = []
    locations = {
        'ca': 'Offline CA host (.local/pki/ca.crt; ca.key kept offline)',
        'broker': 'Windows host gateway (C:/ProgramData/greenhouse-lab/pki/broker.crt)',
        'platform': 'Ubuntu VM nginx reverse proxy (/etc/greenhouse/pki/platform.crt)',
        'sensor01': 'Sensor node 1 (.local/pki/sensor01.crt; simulated)',
        'sensor02': 'Sensor node 2 (.local/pki/sensor02.crt; revoked)',
        'sensor02b': 'Sensor node 2 replacement (.local/pki/sensor02b.crt; simulated)',
        'bridge': 'Bridge service (.local/pki/bridge.crt)',
        'dashboard': 'Dashboard/Node-RED client (.local/pki/dashboard.crt & VM monitoring)',
        'logshipper': 'Windows & Ubuntu logshipper services (.local/pki/logshipper.crt & /etc/greenhouse/pki/)',
        'admin': 'Admin verification client (.local/pki/admin.crt)',
    }
    def save_key(label, key):
        path = dest / (label + '.key')
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, 'wb') as f: f.write(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    def save_cert(label, cert):
        (dest / (label + '.crt')).write_bytes(cert.public_bytes(serialization.Encoding.PEM))
        inventory.append({'subject': cert.subject.rfc4514_string(), 'serial': str(cert.serial_number), 'expires': cert.not_valid_after_utc.isoformat(), 'location': locations.get(label, f'.local/pki/{label}.crt')})
    save_key('ca', ca_key); save_cert('ca', ca)
    for label in ('broker','platform','sensor01','sensor02','sensor02b','bridge','dashboard','logshipper','admin'):
        key = ec.generate_private_key(ec.SECP256R1())
        subject = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, label)])
        builder = (
            x509.CertificateBuilder()
            .subject_name(subject).issuer_name(name).public_key(key.public_key())
            .serial_number(x509.random_serial_number())
            .not_valid_before(now-timedelta(minutes=5)).not_valid_after(now+timedelta(days=180))
            .add_extension(x509.BasicConstraints(ca=False, path_length=None), True)
            .add_extension(x509.KeyUsage(digital_signature=True, content_commitment=False, key_encipherment=False, data_encipherment=False, key_agreement=False, key_cert_sign=False, crl_sign=False, encipher_only=False, decipher_only=False), True)
            .add_extension(x509.SubjectKeyIdentifier.from_public_key(key.public_key()), False)
            .add_extension(ca_aki, False)
        )
        if label in ('broker','platform'):
            ip, dns = ('192.168.56.1','gw.greenhouse.lab') if label == 'broker' else ('192.168.56.10','mobius.greenhouse.lab')
            builder = builder.add_extension(x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address(ip)), x509.DNSName(dns)]), False).add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), False)
        else: builder = builder.add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.CLIENT_AUTH]), False)
        save_key(label,key); save_cert(label,builder.sign(ca_key, hashes.SHA256()))
    (dest / 'inventory.json').write_text(json.dumps(inventory, indent=2))
    print('Generated certificate inventory:', dest / 'inventory.json')

if __name__ == '__main__': main()
