"""Create a lab CRL; revoked serials persist locally across invocations."""
import argparse
import json
import sys
from datetime import datetime,timedelta,timezone
from pathlib import Path
from cryptography import x509
from cryptography.hazmat.primitives import hashes,serialization

sys.path.insert(0,str(Path(__file__).resolve().parent.parent/'src'))
import keystore

folder=Path('.local/pki')
# Revoking the CA or one of the two servers would stop the whole lab
names=sorted({path.stem for path in folder.glob('*.crt')}-{'ca','broker','platform'})
parser=argparse.ArgumentParser()
parser.add_argument('--revoke',choices=names)
args=parser.parse_args()
ca=x509.load_pem_x509_certificate((folder/'ca.crt').read_bytes())
password=keystore.password_for(folder/'ca.key')
key=serialization.load_pem_private_key((folder/'ca.key').read_bytes(),password=password.encode() if password else None)
state=folder/'revoked.json'
revoked=json.loads(state.read_text()) if state.exists() else {}
now=datetime.now(timezone.utc)
if args.revoke:
    cert=x509.load_pem_x509_certificate((folder/(args.revoke+'.crt')).read_bytes())
    revoked.setdefault(str(cert.serial_number),now.isoformat())
builder=x509.CertificateRevocationListBuilder().issuer_name(ca.subject).last_update(now-timedelta(minutes=1)).next_update(now+timedelta(days=90))
for serial,when in revoked.items():
    builder=builder.add_revoked_certificate(x509.RevokedCertificateBuilder().serial_number(int(serial)).revocation_date(datetime.fromisoformat(when)).build())
(folder/'revoked.crl').write_bytes(builder.sign(key,hashes.SHA256()).public_bytes(serialization.Encoding.PEM))
state.write_text(json.dumps(revoked,indent=2))
print('CRL generated; revoked certificates:',len(revoked))
