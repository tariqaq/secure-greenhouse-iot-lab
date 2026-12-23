"""Bounded, host-only Lab 1-7 negative security check runners for the Smart Greenhouse Control Panel."""

from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import socket
import ssl
import tempfile
import threading
import time
import uuid

MQTT_HOST = "192.168.56.1"
MQTT_PORT = 8883
PLATFORM_BASE = "https://192.168.56.10:8443/Mobius"
UFW_PROBE_HOST = "192.168.56.10"
UFW_PROBE_PORT = 7579
UFW_PROBE_TIMEOUT = 1.5
BURST_COUNT = 25
BURST_DURATION_S = 1.5
SEQUENCE_PAUSE_S = 2.2

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
DEFAULT_PKI_DIR = REPO_ROOT / ".local" / "pki"

CHECK_CATALOG = [
    {
        "id": "no-cert",
        "label": "No Cert",
        "group": "Certificates",
        "stage": "broker",
        "description": "MQTT TLS connect to broker without a client certificate",
    },
    {
        "id": "untrusted-ca",
        "label": "Untrusted CA",
        "group": "Certificates",
        "stage": "broker",
        "description": "MQTT TLS connect with an ephemeral throwaway self-signed CA and client cert",
    },
    {
        "id": "revoked-cert",
        "label": "Revoked Cert",
        "group": "Certificates",
        "stage": "broker",
        "description": "MQTT connect and HTTPS GET using revoked sensor02 certificate",
    },
    {
        "id": "acl-mismatch",
        "label": "ACL Mismatch",
        "group": "Access Control",
        "stage": "broker",
        "description": "sensor01 publishing to greenhouse/sensor02b/telemetry (blocked by ACL)",
    },
    {
        "id": "origin-mismatch",
        "label": "Origin Mismatch",
        "group": "Access Control",
        "stage": "platform",
        "description": "dashboard cert sending X-M2M-Origin: Cbridge (blocked by nginx 403)",
    },
    {
        "id": "acp-denied",
        "label": "ACP Denied",
        "group": "Access Control",
        "stage": "platform",
        "description": "bridge cert sending DELETE /Mobius/sensor01/telemetry (blocked by Mobius 403/4103)",
    },
    {
        "id": "invalid-json",
        "label": "Invalid JSON",
        "group": "Payloads",
        "stage": "bridge",
        "description": "sensor01 publishing incomplete JSON payload to greenhouse/sensor01/telemetry",
    },
    {
        "id": "implausible",
        "label": "99.9°C Spike",
        "group": "Payloads",
        "stage": "alert",
        "description": "sensor01 publishing valid schema with temperature 99.9C (Node-RED implausible-value)",
    },
    {
        "id": "rate-burst",
        "label": "Rate Burst",
        "group": "Rate & Host",
        "stage": "alert",
        "description": "Bounded burst of 25 ACL-denied publishes over ~1.5s (Node-RED threshold alert)",
    },
    {
        "id": "ufw-probe",
        "label": "Port 7579 Probe",
        "group": "Rate & Host",
        "stage": "host",
        "description": "Single short-timeout TCP connect attempt to UFW-blocked port 7579",
    },
]

CHECK_IDS = tuple(item["id"] for item in CHECK_CATALOG)


def list_checks() -> list[dict]:
    """Return a fresh copy of the security check catalog."""
    return [dict(item) for item in CHECK_CATALOG]


def _make_throwaway_client_cert(tmpdir: Path) -> tuple[str, str]:
    """Generate an ephemeral throwaway CA and client cert in tmpdir."""
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID

    now = datetime.now(timezone.utc)
    ca_key = ec.generate_private_key(ec.SECP256R1())
    ca_name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Throwaway Untrusted CA")])
    ca_cert = (
        x509.CertificateBuilder()
        .subject_name(ca_name)
        .issuer_name(ca_name)
        .public_key(ca_key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(minutes=5))
        .not_valid_after(now + timedelta(days=1))
        .add_extension(x509.BasicConstraints(ca=True, path_length=0), True)
        .add_extension(
            x509.KeyUsage(
                digital_signature=True,
                content_commitment=False,
                key_encipherment=False,
                data_encipherment=False,
                key_agreement=False,
                key_cert_sign=True,
                crl_sign=True,
                encipher_only=False,
                decipher_only=False,
            ),
            True,
        )
        .sign(ca_key, hashes.SHA256())
    )
    cli_key = ec.generate_private_key(ec.SECP256R1())
    cli_name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "sensor01")])
    cli_cert = (
        x509.CertificateBuilder()
        .subject_name(cli_name)
        .issuer_name(ca_name)
        .public_key(cli_key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(minutes=5))
        .not_valid_after(now + timedelta(days=1))
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), True)
        .add_extension(
            x509.KeyUsage(
                digital_signature=True,
                content_commitment=False,
                key_encipherment=False,
                data_encipherment=False,
                key_agreement=False,
                key_cert_sign=False,
                crl_sign=False,
                encipher_only=False,
                decipher_only=False,
            ),
            True,
        )
        .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.CLIENT_AUTH]), False)
        .sign(ca_key, hashes.SHA256())
    )
    cert_path = tmpdir / "untrusted-client.crt"
    key_path = tmpdir / "untrusted-client.key"
    cert_path.write_bytes(cli_cert.public_bytes(serialization.Encoding.PEM))
    key_path.write_bytes(
        cli_key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
    )
    return str(cert_path), str(key_path)


class SecurityCheckRunner:
    """Single-flight runner for bounded Lab 1-7 negative security verification checks."""

    def __init__(
        self,
        pki_dir: Path | None = None,
        sequence_pause: float = SEQUENCE_PAUSE_S,
        sleep_fn=time.sleep,
        runners: dict | None = None,
    ):
        self.pki_dir = Path(pki_dir) if pki_dir is not None else DEFAULT_PKI_DIR
        self.sequence_pause = sequence_pause
        self._sleep = sleep_fn
        self.lock = threading.Lock()
        self.running_id: str | None = None
        self.last_result: dict | None = None
        self._runners = {
            "no-cert": self._run_no_cert,
            "untrusted-ca": self._run_untrusted_ca,
            "revoked-cert": self._run_revoked_cert,
            "acl-mismatch": self._run_acl_mismatch,
            "origin-mismatch": self._run_origin_mismatch,
            "acp-denied": self._run_acp_denied,
            "invalid-json": self._run_invalid_json,
            "implausible": self._run_implausible,
            "rate-burst": self._run_rate_burst,
            "ufw-probe": self._run_ufw_probe,
        }
        if runners:
            self._runners.update(runners)

    def _ca_path(self) -> str:
        return str(self.pki_dir / "ca.crt")

    def _cert_pair(self, name: str) -> tuple[str, str]:
        return str(self.pki_dir / f"{name}.crt"), str(self.pki_dir / f"{name}.key")

    def _mqtt_action(
        self,
        client_id: str,
        cert: str | None = None,
        key: str | None = None,
        publishes: list[tuple[str, str]] | None = None,
        publish_delay: float = 0.0,
    ) -> str:
        import paho.mqtt.client as mqtt

        client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=client_id)
        client.tls_set(self._ca_path(), cert, key, tls_version=ssl.PROTOCOL_TLS_CLIENT)
        client.reconnect_delay_set(60, 60)
        try:
            client.connect(MQTT_HOST, MQTT_PORT, 10)
            client.loop_start()
            self._sleep(0.5)
            if publishes:
                for idx, (topic, payload) in enumerate(publishes):
                    client.publish(topic, payload, qos=1)
                    if publish_delay > 0 and idx + 1 < len(publishes):
                        self._sleep(publish_delay)
            self._sleep(0.5)
            client.loop_stop()
            client.disconnect()
            return "completed"
        except (OSError, ssl.SSLError) as exc:
            return f"rejected ({type(exc).__name__})"

    def _http_action(
        self,
        method: str,
        path: str,
        cert_name: str | None,
        origin: str,
    ) -> str:
        import requests

        cert = self._cert_pair(cert_name) if cert_name else None
        headers = {
            "X-M2M-Origin": origin,
            "X-M2M-RI": uuid.uuid4().hex[:16],
            "X-M2M-RVI": "3",
            "Accept": "application/json",
        }
        try:
            resp = requests.request(
                method,
                PLATFORM_BASE + path,
                cert=cert,
                verify=self._ca_path(),
                timeout=8,
                headers=headers,
            )
            rsc = resp.headers.get("X-M2M-RSC")
            return f"HTTP {resp.status_code}" + (f" (RSC {rsc})" if rsc else "")
        except requests.RequestException as exc:
            return f"rejected ({type(exc).__name__})"

    def _run_no_cert(self) -> str:
        return self._mqtt_action("chk-nocert")

    def _run_untrusted_ca(self) -> str:
        with tempfile.TemporaryDirectory(prefix="gh-untrusted-") as tmpdir:
            untrusted_cert, untrusted_key = _make_throwaway_client_cert(Path(tmpdir))
            return self._mqtt_action("chk-untrusted", cert=untrusted_cert, key=untrusted_key)

    def _run_revoked_cert(self) -> str:
        cert, key = self._cert_pair("sensor02")
        mqtt_res = self._mqtt_action("chk-revoked", cert=cert, key=key)
        http_res = self._http_action("GET", "/sensor01/telemetry", "sensor02", "Csensor02")
        return f"mqtt: {mqtt_res}; https: {http_res}"

    def _run_acl_mismatch(self) -> str:
        cert, key = self._cert_pair("sensor01")
        return self._mqtt_action(
            "chk-acl",
            cert=cert,
            key=key,
            publishes=[("greenhouse/sensor02b/telemetry", "acl-check")],
        )

    def _run_origin_mismatch(self) -> str:
        return self._http_action("GET", "/sensor01/telemetry", "dashboard", "Cbridge")

    def _run_acp_denied(self) -> str:
        return self._http_action("DELETE", "/sensor01/telemetry", "bridge", "Cbridge")

    def _run_invalid_json(self) -> str:
        cert, key = self._cert_pair("sensor01")
        return self._mqtt_action(
            "chk-badjson",
            cert=cert,
            key=key,
            publishes=[("greenhouse/sensor01/telemetry", '{"device":"sensor01"}')],
        )

    def _run_implausible(self) -> str:
        cert, key = self._cert_pair("sensor01")
        payload = json.dumps(
            {
                "device": "sensor01",
                "temperature": 99.9,
                "hum": 55.0,
                "unit": "C",
                "ts": int(time.time()),
            }
        )
        return self._mqtt_action(
            "chk-spike",
            cert=cert,
            key=key,
            publishes=[("greenhouse/sensor01/telemetry", payload)],
        )

    def _run_rate_burst(self) -> str:
        cert, key = self._cert_pair("sensor01")
        publishes = [("greenhouse/sensor02b/telemetry", f"burst-{i}") for i in range(BURST_COUNT)]
        delay = BURST_DURATION_S / max(1, BURST_COUNT - 1)
        return self._mqtt_action(
            "chk-burst",
            cert=cert,
            key=key,
            publishes=publishes,
            publish_delay=delay,
        )

    def _run_ufw_probe(self) -> str:
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.settimeout(UFW_PROBE_TIMEOUT)
        try:
            sock.connect((UFW_PROBE_HOST, UFW_PROBE_PORT))
            return "connected"
        except OSError as exc:
            return f"blocked ({type(exc).__name__})"
        finally:
            sock.close()

    def _execute(self, check_id: str):
        started_iso = datetime.now(timezone.utc).isoformat()
        started = time.monotonic()
        ok = True
        steps = []
        summary = ""
        try:
            if check_id == "all":
                for idx, cid in enumerate(CHECK_IDS):
                    step_ok = True
                    try:
                        detail = str(self._runners[cid]())
                    except Exception as exc:
                        step_ok = False
                        ok = False
                        detail = f"error ({type(exc).__name__})"
                    steps.append({"id": cid, "ok": step_ok, "detail": detail})
                    if idx + 1 < len(CHECK_IDS) and self.sequence_pause > 0:
                        self._sleep(self.sequence_pause)
                summary = f"completed {len(steps)} checks"
            else:
                summary = str(self._runners[check_id]())
        except Exception as exc:
            ok = False
            summary = f"error ({type(exc).__name__})"
        finally:
            finished_iso = datetime.now(timezone.utc).isoformat()
            result = {
                "id": check_id,
                "ok": ok,
                "summary": summary,
                "started_at": started_iso,
                "finished_at": finished_iso,
                "duration_s": round(time.monotonic() - started, 2),
            }
            if not ok:
                result["error"] = summary
            if steps:
                result["steps"] = steps
            with self.lock:
                self.last_result = result
                self.running_id = None

    def start(self, check_id: str) -> tuple[int, dict]:
        if not isinstance(check_id, str) or (check_id != "all" and check_id not in self._runners):
            return 400, {"ok": False, "error": f"Unknown check: {check_id}"}
        with self.lock:
            if self.running_id is not None:
                return 409, {
                    "ok": False,
                    "error": f"Check already running: {self.running_id}",
                    "running": self.running_id,
                }
            self.running_id = check_id
        t = threading.Thread(target=self._execute, args=(check_id,), daemon=True)
        t.start()
        return 202, {"ok": True, "id": check_id}

    def status(self) -> dict:
        with self.lock:
            last = dict(self.last_result) if self.last_result is not None else None
            if last and "steps" in last:
                last["steps"] = [dict(s) for s in last["steps"]]
            return {
                "running": self.running_id,
                "last": last,
            }
