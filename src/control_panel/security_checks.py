"""Bounded, host-only Lab 1-7 negative security check runners for the Smart Greenhouse Control Panel."""

from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import socket
import ssl
import sys
import tempfile
import threading
import time
import uuid

MQTT_HOST = "192.168.56.1"
MQTT_PORT = 8883
PLATFORM_BASE = "https://192.168.56.10:8443/Mobius"
UFW_PROBE_HOST = "192.168.56.10"
UFW_PROBE_PORT = 7579
# Windows retries a refused connect for about 2 s; a shorter wait would report it as a timeout.
UFW_PROBE_TIMEOUT = 4.0
UFW_CONTROL_PORT = 8443
EVENT_TIMEOUT_S = 8.0
SPIKE_C = 99.9
BURST_COUNT = 25
BURST_DURATION_S = 1.5
SEQUENCE_PAUSE_S = 2.2

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
DEFAULT_PKI_DIR = REPO_ROOT / ".local" / "pki"

sys.path.insert(0, str(REPO_ROOT / "src"))
import keystore  # noqa: E402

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
        "description": "bridge cert sending GET /Mobius/sensor01/telemetry (blocked by Mobius 403/4103)",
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


def sensor_cert_name(pki_dir) -> str:
    """Certificate of the virtual sensor01. Older key packages have only sensor01, revoked on 30 December 2026."""
    pki = Path(pki_dir)
    own = all((pki / f"sensor01-sim.{ext}").is_file() for ext in ("crt", "key"))
    return "sensor01-sim" if own else "sensor01"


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
        hub=None,
        event_timeout: float = EVENT_TIMEOUT_S,
    ):
        self.pki_dir = Path(pki_dir) if pki_dir is not None else DEFAULT_PKI_DIR
        self.sequence_pause = sequence_pause
        self._sleep = sleep_fn
        self.hub = hub
        self.event_timeout = event_timeout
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
        """"connected", "refused" (TLS or session not accepted) or "unreachable"."""
        import paho.mqtt.client as mqtt

        client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=client_id)
        client.tls_set(self._ca_path(), cert, key, tls_version=ssl.PROTOCOL_TLS_CLIENT,
                       keyfile_password=keystore.password_for(key) or "" if key else None)
        client.reconnect_delay_set(60, 60)
        try:
            client.connect(MQTT_HOST, MQTT_PORT, 10)
        except (ssl.SSLError, ConnectionResetError, ConnectionAbortedError, BrokenPipeError):
            return "refused"
        except OSError:
            return "unreachable"
        client.loop_start()
        try:
            self._sleep(0.5)
            # With TLS 1.3 a refused certificate only shows as a session that never opens.
            if not client.is_connected():
                return "refused"
            if publishes:
                for idx, (topic, payload) in enumerate(publishes):
                    client.publish(topic, payload, qos=1)
                    if publish_delay > 0 and idx + 1 < len(publishes):
                        self._sleep(publish_delay)
                self._sleep(0.5)
            return "connected"
        finally:
            client.loop_stop()
            client.disconnect()

    def _http_action(
        self,
        path: str,
        cert_name: str | None,
        origin: str,
    ) -> tuple[int | None, str]:
        """GET only, so that no check can change the platform. (None, error type) if no response."""
        import requests

        cert = self._cert_pair(cert_name) if cert_name else ()
        headers = {
            "X-M2M-Origin": origin,
            "X-M2M-RI": uuid.uuid4().hex[:16],
            "X-M2M-RVI": "3",
            "Accept": "application/json",
        }
        try:
            with keystore.https_session(self._ca_path(), *cert) as session:
                resp = session.get(PLATFORM_BASE + path, timeout=8, headers=headers)
        except (requests.RequestException, OSError) as exc:
            return None, type(exc).__name__
        return resp.status_code, resp.headers.get("X-M2M-RSC") or ""

    def _mark(self) -> int:
        return self.hub.mark() if self.hub else 0

    def _wait_events(self, mark: int, match, done=bool) -> list:
        """Matching events after mark, until done(found) or the deadline."""
        found = []
        if not self.hub:
            return found
        deadline = time.monotonic() + self.event_timeout
        while True:
            left = deadline - time.monotonic()
            batch = self.hub.after(mark, max(0.0, left))
            if batch:
                mark = batch[-1]["id"]
                found += [e for e in batch if match(e)]
            if done(found) or left <= 0:
                return found

    def _cert_refusal(self, client_id: str, reasons: tuple, cert=None, key=None) -> tuple[bool, str]:
        mark = self._mark()
        state = self._mqtt_action(client_id, cert=cert, key=key)
        if state == "connected":
            return False, "not blocked: client connected"
        if state != "refused":
            return False, "not confirmed: broker unreachable"
        found = self._wait_events(mark, lambda e: (
            e["stage"] == "broker" and e["verdict"] == "denied" and e["reason"] in reasons))
        if not found:
            return False, "not confirmed: no broker event"
        return True, f"blocked: {found[0]['reason']}"

    def _publish_for_event(
        self, client_id: str, topic: str, payload: str, passed_detail: str, **want
    ) -> tuple[bool, str]:
        cert, key = self._cert_pair(sensor_cert_name(self.pki_dir))
        mark = self._mark()
        state = self._mqtt_action(client_id, cert=cert, key=key, publishes=[(topic, payload)])
        if state == "unreachable":
            return False, "not confirmed: broker unreachable"
        if state != "connected":
            return False, "not confirmed: client not connected"
        if not self._wait_events(mark, lambda e: all(e[k] == v for k, v in want.items())):
            return False, f"not confirmed: no {want['stage']} event"
        return True, passed_detail

    def _http_check(self, response, status: int, rsc: str) -> tuple[bool, str]:
        got, got_rsc = response
        if got is None:
            return False, f"not confirmed: {got_rsc}"
        text = f"HTTP {got}" + (f" (RSC {got_rsc})" if got_rsc else "")
        if got == status and got_rsc == rsc:
            return True, f"blocked: {text}"
        return False, f"{'not blocked' if 200 <= got < 300 else 'not confirmed'}: {text}"

    def _run_no_cert(self) -> tuple[bool, str]:
        return self._cert_refusal("chk-nocert", ("No certificate",))

    def _run_untrusted_ca(self) -> tuple[bool, str]:
        with tempfile.TemporaryDirectory(prefix="gh-untrusted-") as tmpdir:
            untrusted_cert, untrusted_key = _make_throwaway_client_cert(Path(tmpdir))
            return self._cert_refusal(
                "chk-untrusted", ("Certificate rejected", "Unknown CA"), untrusted_cert, untrusted_key)

    def _run_revoked_cert(self) -> tuple[bool, str]:
        cert, key = self._cert_pair("sensor02")
        mqtt_ok, mqtt_res = self._cert_refusal(
            "chk-revoked", ("Certificate rejected", "Certificate revoked"), cert, key)
        http_ok, http_res = self._http_check(
            self._http_action("/sensor01/telemetry", "sensor02", "Csensor02"), 400, "")
        passed = mqtt_ok and http_ok
        results = (mqtt_res, http_res)
        if passed:
            prefix = "blocked"
        elif any(r.startswith("not blocked: ") for r in results):
            prefix = "not blocked"
        else:
            prefix = "not confirmed"
        mqtt_text, http_text = (r.split(": ", 1)[1] for r in results)
        return passed, f"{prefix}: MQTT {mqtt_text}; HTTPS {http_text}"

    def _run_acl_mismatch(self) -> tuple[bool, str]:
        return self._publish_for_event(
            "chk-acl", "greenhouse/sensor02b/telemetry", "acl-check", "blocked: ACL denied",
            stage="broker", verdict="denied", reason="ACL denied", source=sensor_cert_name(self.pki_dir),
            detail="greenhouse/sensor02b/telemetry")

    def _run_origin_mismatch(self) -> tuple[bool, str]:
        return self._http_check(
            self._http_action("/sensor01/telemetry", "dashboard", "Cbridge"), 403, "")

    def _run_acp_denied(self) -> tuple[bool, str]:
        # Cbridge may only create here, so reading is refused by the same ACP.
        return self._http_check(
            self._http_action("/sensor01/telemetry", "bridge", "Cbridge"), 403, "4103")

    def _run_invalid_json(self) -> tuple[bool, str]:
        return self._publish_for_event(
            "chk-badjson", "greenhouse/sensor01/telemetry", '{"device":"sensor01"}',
            "blocked: Invalid reading",
            stage="bridge", verdict="denied", reason="Invalid reading", source="sensor01",
            detail="missing required fields")

    def _run_implausible(self) -> tuple[bool, str]:
        payload = json.dumps(
            {
                "device": "sensor01",
                "temperature": SPIKE_C,
                "hum": 55.0,
                "unit": "C",
                "ts": time.time(),  # whole seconds could be older than the last simulator reading
            }
        )
        return self._publish_for_event(
            "chk-spike", "greenhouse/sensor01/telemetry", payload, "detected: implausible-value",
            stage="alert", verdict="alert", reason="implausible-value", source="sensor01")

    def _run_rate_burst(self) -> tuple[bool, str]:
        name = sensor_cert_name(self.pki_dir)
        cert, key = self._cert_pair(name)
        topic = "greenhouse/sensor02b/telemetry"
        publishes = [(topic, f"burst-{i}") for i in range(BURST_COUNT)]
        delay = BURST_DURATION_S / max(1, BURST_COUNT - 1)
        # Node-RED alerts once per client id in 60 s, so each run needs its own.
        client_id = f"chk-burst-{uuid.uuid4().hex[:4]}"

        def denial(e):
            return (e["stage"], e["verdict"], e["reason"], e["source"], e["detail"]) == (
                "broker", "denied", "ACL denied", name, topic)

        def alert(e):
            return (e["stage"], e["reason"], e["source"]) == ("alert", "brute-force", client_id)

        def tally(found):
            return sum(e["count"] for e in found if denial(e)), any(alert(e) for e in found)

        def complete(found):
            count, alerted = tally(found)
            return count >= BURST_COUNT and alerted

        mark = self._mark()
        state = self._mqtt_action(
            client_id,
            cert=cert,
            key=key,
            publishes=publishes,
            publish_delay=delay,
        )
        if state == "unreachable":
            return False, "not confirmed: broker unreachable"
        if state != "connected":
            return False, "not confirmed: client not connected"
        count, alerted = tally(self._wait_events(mark, lambda e: denial(e) or alert(e), complete))
        passed = count >= BURST_COUNT and alerted
        return passed, (f"{'blocked' if passed else 'not confirmed'}: {count} of {BURST_COUNT}, "
                        f"{'brute-force alert' if alerted else 'no brute-force alert'}")

    def _connect(self, port: int):
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.settimeout(UFW_PROBE_TIMEOUT)
        try:
            sock.connect((UFW_PROBE_HOST, port))
        finally:
            sock.close()

    def _run_ufw_probe(self) -> tuple[bool, str]:
        try:
            self._connect(UFW_PROBE_PORT)
            return False, f"not blocked: port {UFW_PROBE_PORT} open"
        except ConnectionRefusedError:
            return False, f"not blocked: port {UFW_PROBE_PORT} refused, not filtered"
        except TimeoutError:
            pass
        except OSError as exc:
            return False, f"not confirmed: {type(exc).__name__}"
        try:
            self._connect(UFW_CONTROL_PORT)
        except OSError:
            return False, "not confirmed: VM unreachable"
        return True, f"blocked: port {UFW_PROBE_PORT} timed out"

    def _run_one(self, check_id: str) -> tuple[bool, str]:
        """Fails closed: only an exact (True, detail) passes."""
        try:
            result = self._runners[check_id]()
            if not (isinstance(result, tuple) and len(result) == 2):
                return False, "not confirmed: invalid result"
            return result[0] is True, str(result[1])
        except Exception as exc:  # the message may contain secrets
            return False, f"error ({type(exc).__name__})"

    def _execute(self, check_id: str):
        started_iso = datetime.now(timezone.utc).isoformat()
        started = time.monotonic()
        ids = CHECK_IDS if check_id == "all" else (check_id,)
        steps = []
        passed = 0
        summary = ""
        error = ""
        try:
            for idx, cid in enumerate(ids):
                step_ok, detail = self._run_one(cid)
                passed += step_ok
                steps.append({"id": cid, "ok": step_ok, "detail": detail})
                if idx + 1 < len(ids) and self.sequence_pause > 0:
                    self._sleep(self.sequence_pause)
            if check_id == "all":
                summary = f"{passed}/{len(ids)} passed"
                labels = {item["id"]: item["label"] for item in CHECK_CATALOG}
                failed = ", ".join(labels[s["id"]] for s in steps if not s["ok"])
                error = f"{summary}, failed: {failed}"
            else:
                summary = error = steps[0]["detail"]
        except Exception as exc:
            summary = error = f"error ({type(exc).__name__})"
        finally:
            finished_iso = datetime.now(timezone.utc).isoformat()
            ok = passed == len(ids)
            result = {
                "id": check_id,
                "ok": ok,
                "summary": summary,
                "passed": passed,
                "total": len(ids),
                "started_at": started_iso,
                "finished_at": finished_iso,
                "duration_s": round(time.monotonic() - started, 2),
            }
            if not ok:
                result["error"] = error
            if check_id == "all":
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
