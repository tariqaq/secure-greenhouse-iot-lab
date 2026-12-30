"""Live MQTT verification (Lab 3 T1-T7); writes evidence only when explicitly executed."""
import argparse, json, socket, ssl, sys, tempfile, time, uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
import paho.mqtt.client as mqtt
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'src'))
import keystore
from control_panel.security_checks import sensor_cert_name


def client(name, ca, cert=None, key=None):
    c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=name)
    c.tls_set(ca_certs=ca, certfile=cert, keyfile=key, tls_version=ssl.PROTOCOL_TLS_CLIENT,
              keyfile_password=keystore.password_for(key) or '' if key else None)
    return c


def make_throwaway_client_cert(tmpdir: Path):
    """Generate an ephemeral throwaway CA and client cert for Lab 3 T6."""
    now = datetime.now(timezone.utc)
    ca_key = ec.generate_private_key(ec.SECP256R1())
    ca_name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Throwaway Rogue CA")])
    ca_cert = (
        x509.CertificateBuilder()
        .subject_name(ca_name).issuer_name(ca_name).public_key(ca_key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(minutes=5)).not_valid_after(now + timedelta(days=1))
        .add_extension(x509.BasicConstraints(ca=True, path_length=0), True)
        .add_extension(x509.KeyUsage(digital_signature=True, content_commitment=False, key_encipherment=False, data_encipherment=False, key_agreement=False, key_cert_sign=True, crl_sign=True, encipher_only=False, decipher_only=False), True)
        .sign(ca_key, hashes.SHA256())
    )
    cli_key = ec.generate_private_key(ec.SECP256R1())
    cli_name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "sensor01")])
    cli_cert = (
        x509.CertificateBuilder()
        .subject_name(cli_name).issuer_name(ca_name).public_key(cli_key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(minutes=5)).not_valid_after(now + timedelta(days=1))
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), True)
        .add_extension(x509.KeyUsage(digital_signature=True, content_commitment=False, key_encipherment=False, data_encipherment=False, key_agreement=False, key_cert_sign=False, crl_sign=False, encipher_only=False, decipher_only=False), True)
        .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.CLIENT_AUTH]), False)
        .sign(ca_key, hashes.SHA256())
    )
    cert_path = tmpdir / "rogue-client.crt"
    key_path = tmpdir / "rogue-client.key"
    ca_path = tmpdir / "rogue-ca.crt"
    ca_path.write_bytes(ca_cert.public_bytes(serialization.Encoding.PEM))
    cert_path.write_bytes(cli_cert.public_bytes(serialization.Encoding.PEM))
    key_path.write_bytes(cli_key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    return str(cert_path), str(key_path), str(ca_path)


def test_hostname_mismatch(host, port, ca, cert, key, bad_hostname="wrong-host.invalid"):
    """Lab 3 T7: connect to an address/hostname not in broker SAN; expect Certificate verify failed."""
    ctx = ssl.create_default_context(ssl.Purpose.SERVER_AUTH, cafile=ca)
    ctx.load_cert_chain(certfile=cert, keyfile=key, password=keystore.password_for(key) or '')
    ctx.check_hostname = True
    try:
        with socket.create_connection((host, port), timeout=5) as raw:
            with ctx.wrap_socket(raw, server_hostname=bad_hostname):
                return False, "unexpectedly succeeded"
    except ssl.SSLCertVerificationError as exc:
        return True, str(exc)
    except (ssl.SSLError, OSError) as exc:
        return False, f"unexpected error: {exc}"


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--sensor-cert', help='default: sensor01-sim beside --ca, else sensor01')
    p.add_argument('--sensor-key')
    for arg in ('ca', 'wrong-ca', 'dashboard-cert', 'dashboard-key', 'broker-log', 'output'):
        p.add_argument('--' + arg, required=True)
    p.add_argument('--host', default='192.168.56.1')
    p.add_argument('--port', type=int, default=8883)
    a = p.parse_args()
    pki = Path(a.ca).parent
    name = sensor_cert_name(pki)
    a.sensor_cert = a.sensor_cert or str(pki / f'{name}.crt')
    a.sensor_key = a.sensor_key or str(pki / f'{name}.key')
    result = {'timestamp': time.time(), 'host': a.host, 'port': a.port, 'checks': {}}

    def reachable(port):
        try:
            with socket.create_connection((a.host, port), timeout=3):
                return True
        except OSError:
            return False

    result['checks']['plaintext_1883_closed'] = not reachable(1883)

    def rejected(c):
        status = []
        c.on_connect = lambda cl, userdata, flags, reason, properties: status.append(str(reason))
        try:
            c.connect(a.host, a.port, 5)
            c.loop_start()
            time.sleep(2.5)
            c.loop_stop()
            c.disconnect()
            return (not status) or status[0] != 'Success'
        except (OSError, ssl.SSLError):
            return True

    log = Path(a.broker_log)
    t3_offset = log.stat().st_size if log.exists() else 0
    result['checks']['no_certificate_rejected'] = rejected(client('verify-no-cert', a.ca))
    time.sleep(1)
    with log.open('rb') as f:
        f.seek(t3_offset)
        t3_log = f.read().decode(errors='replace')
    result['t3_broker_log_lines'] = [ln for ln in t3_log.splitlines() if any(k in ln.lower() for k in ('openssl', 'error', 'protocol', 'cert', 'disconnected'))][-6:]

    # T6: Broker rejects a client cert signed by a throwaway rogue CA
    t6_offset = log.stat().st_size if log.exists() else 0
    with tempfile.TemporaryDirectory() as td:
        rogue_cert, rogue_key, _ = make_throwaway_client_cert(Path(td))
        result['checks']['wrong_ca_rejected'] = rejected(client('verify-throwaway-ca', a.ca, rogue_cert, rogue_key))
    time.sleep(1)
    with log.open('rb') as f:
        f.seek(t6_offset)
        t6_log = f.read().decode(errors='replace')
    result['t6_broker_log_lines'] = [ln for ln in t6_log.splitlines() if any(k in ln.lower() for k in ('openssl', 'error', 'protocol', 'cert', 'disconnected'))][-6:]

    # Additional check: client rejects broker cert when trusting an unrelated CA
    result['checks']['wrong_server_ca_rejected'] = rejected(client('verify-wrong-server-ca', a.wrong_ca, a.sensor_cert, a.sensor_key))

    # T7: Hostname SAN mismatch rejected by TLS client verification
    t7_ok, t7_err = test_hostname_mismatch(a.host, a.port, a.ca, a.sensor_cert, a.sensor_key)
    result['checks']['hostname_mismatch_rejected'] = t7_ok
    result['t7_hostname_mismatch_error'] = t7_err

    # T1, T2, T4: Own topic delivered, dashboard reads all telemetry, cross-topic publish denied
    received, connected, subscribed = [], [], []
    d = client('verify-dashboard', a.ca, a.dashboard_cert, a.dashboard_key)

    def on_connect(c, u, f, r, props):
        connected.append(str(r))
        if str(r) == 'Success':
            c.subscribe('greenhouse/+/telemetry', qos=1)

    d.on_connect = on_connect
    d.on_subscribe = lambda c, u, mid, reasons, props: subscribed.append(all(not x.is_failure for x in reasons))
    d.on_message = lambda c, u, m: received.append((m.topic, m.payload.decode(errors='replace')))
    d.connect(a.host, a.port, 5)
    d.loop_start()
    deadline = time.time() + 5
    while not subscribed and time.time() < deadline:
        time.sleep(0.05)
    if not subscribed or not subscribed[0]:
        raise RuntimeError('Dashboard subscription not confirmed')
    # A bare TCP connection to the TLS port would be logged by the broker as a failed handshake.
    result['checks']['tls_8883_reachable'] = connected[0] == 'Success'

    s = client('verify-sensor01', a.ca, a.sensor_cert, a.sensor_key)
    s.connect(a.host, a.port, 5)
    s.loop_start()
    token = uuid.uuid4().hex
    own = 'verify-own-' + token
    cross = 'verify-cross-' + token
    offset = log.stat().st_size
    s.publish('greenhouse/sensor01/telemetry', own, qos=1).wait_for_publish(timeout=5)
    s.publish('greenhouse/sensor02/telemetry', cross, qos=1).wait_for_publish(timeout=5)
    time.sleep(3)
    with log.open('rb') as f:
        f.seek(offset)
        newlog = f.read().decode(errors='replace')

    result['checks']['own_topic_delivered'] = ('greenhouse/sensor01/telemetry', own) in received
    absent = ('greenhouse/sensor02/telemetry', cross) not in received
    denied = any('denied' in line.lower() and 'sensor02' in line.lower() for line in newlog.splitlines())
    result['checks']['cross_topic_absent'] = absent
    result['checks']['cross_topic_broker_denial_observed'] = denied
    result['broker_denial_lines'] = [line for line in newlog.splitlines() if 'denied' in line.lower() and 'sensor02' in line.lower()]
    s.loop_stop()
    s.disconnect()
    d.loop_stop()
    d.disconnect()

    result['t1_t7_summary'] = {
        'T1_own_topic_publish': result['checks']['own_topic_delivered'],
        'T2_dashboard_reads_telemetry': result['checks']['own_topic_delivered'] and bool(subscribed and subscribed[0]),
        'T3_no_client_cert_rejected': result['checks']['no_certificate_rejected'],
        'T4_cross_topic_spoof_denied': result['checks']['cross_topic_absent'] and result['checks']['cross_topic_broker_denial_observed'],
        'T5_plaintext_1883_closed': result['checks']['plaintext_1883_closed'],
        'T6_throwaway_ca_client_rejected': result['checks']['wrong_ca_rejected'],
        'T7_hostname_san_mismatch_rejected': result['checks']['hostname_mismatch_rejected'],
    }
    result['all_passed'] = all(result['checks'].values())
    Path(a.output).write_text(json.dumps(result, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(result, indent=2))
    if not result['all_passed']:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
