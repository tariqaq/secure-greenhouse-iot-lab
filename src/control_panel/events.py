"""Live events for the 3D view: one parser for each source and the buffer behind GET /api/events."""

from collections import deque
import json
import os
from pathlib import Path
import re
import ssl
import sys
import threading
import time
import unicodedata

try:
    from .. import keystore
except ImportError:
    sys.path.append(str(Path(__file__).resolve().parents[1]))
    import keystore

STAGES = ("broker", "bridge", "platform", "host", "alert")
DEVICES = ("sensor01", "sensor02b")
SIMULATOR = "sensor01-sim"  # certificate of the virtual sensor01
SERVICES = ("bridge", "dashboard", "panel", "logshipper", "logshipper-vm", "admin", "platform", "broker")
BUFFER_SIZE = 500
JOIN_SECONDS = 0.1
RATE_SECONDS = 10
TLS_WAIT_SECONDS = 0.5
COUNTED = ("accepted", "denied", "failed")
# Bridge answers that the platform stage has already counted as a refusal
REFUSED = ("HTTP 400", "HTTP 403", "HTTP 429")


def clean(value, limit=120) -> str:
    return "".join(c for c in str(value) if unicodedata.category(c)[0] != "C")[:limit]


def lane_of(name: str) -> str:
    """The lane for a verified certificate name."""
    if name == SIMULATOR:
        return "sensor01"
    if name in DEVICES:
        return name
    return "uplink" if name in SERVICES else "external"


def event(stage, verdict, source, lane, reason="", detail="") -> dict:
    return {"stage": stage, "verdict": verdict, "source": clean(source, 64), "lane": lane,
            "reason": clean(reason, 40), "detail": clean(detail)}


class EventHub:
    """Ring buffer with increasing ids. The first of a run of equal events is published at once;
    the rest of that 100 ms is published as one event with a count."""

    def __init__(self, clock=time.monotonic):
        self.clock = clock
        self.cond = threading.Condition()
        self.buffer = deque(maxlen=BUFFER_SIZE)
        self.last_id = 0
        self.repeated = 0  # refusals by the platform that the bridge reports again
        self.sink = None  # called with each published event
        self.counts = {stage: dict.fromkeys(COUNTED, 0) for stage in STAGES}
        self.recent = deque()
        self.windows = {}

    def emit(self, item: dict, count: int = 1):
        if not item:
            return
        with self.cond:
            now = self.clock()
            stage, verdict = item["stage"], item["verdict"]
            if verdict in COUNTED:
                self.counts[stage][verdict] += count
                # A reading passes three stages; only the broker counts it as accepted.
                # The platform has already counted a request that it refused.
                again = stage == "bridge" and item["detail"] in REFUSED
                self.repeated += count if again else 0
                if (verdict == "denied" and not again) or (verdict == "accepted" and stage == "broker"):
                    self.recent.append((now, verdict, count))
                    self._trim(now)
            self._flush(now)
            key = tuple(item[k] for k in ("stage", "verdict", "source", "lane", "reason", "detail"))
            window = self.windows.get(key)
            if window:
                window["count"] += count
            else:
                self.windows[key] = {"opened": now, "item": item, "count": 0}
                self._publish(item, count)

    def mark(self) -> int:
        with self.cond:
            return self.last_id

    def _publish(self, item, count):
        self.last_id += 1
        entry = {"id": self.last_id, "ts": round(time.time(), 3), **item, "count": count}
        self.buffer.append(entry)
        self.cond.notify_all()
        if self.sink:
            self.sink(entry)

    def _flush(self, now):
        for key, window in list(self.windows.items()):
            if now - window["opened"] < JOIN_SECONDS:
                continue
            if window["count"]:
                self._publish(window["item"], window["count"])
                self.windows[key] = {"opened": now, "item": window["item"], "count": 0}
            else:
                del self.windows[key]

    def flush(self):
        with self.cond:
            self._flush(self.clock())

    def after(self, last_id: int, timeout: float = 0.0) -> list:
        deadline = time.monotonic() + timeout
        with self.cond:
            while True:
                self._flush(self.clock())
                found = [e for e in self.buffer if e["id"] > last_id]
                left = deadline - time.monotonic()
                if found or left <= 0:
                    return found
                self.cond.wait(min(left, JOIN_SECONDS))

    def _trim(self, now):
        while self.recent and now - self.recent[0][0] > RATE_SECONDS:
            self.recent.popleft()

    def totals(self, online: dict) -> dict:
        with self.cond:
            self._trim(self.clock())
            rate = {v: round(sum(c for _, verdict, c in self.recent if verdict == v) / RATE_SECONDS, 1)
                    for v in ("accepted", "denied")}
            return {
                "stages": {s: {**self.counts[s], "online": bool(online.get(s))} for s in STAGES},
                "accepted": self.counts["broker"]["accepted"],
                "denied": sum(c["denied"] for c in self.counts.values()) - self.repeated,
                "failed": sum(c["failed"] for c in self.counts.values()),
                "accepted_rate": rate["accepted"],
                "denied_rate": rate["denied"],
            }


class LogTail:
    """New complete lines of a growing file. The file is not held open, so it can be rotated."""

    def __init__(self, path):
        self.path = path
        self.partial = b""
        try:
            info = os.stat(path)
            self.pos, self.ino = info.st_size, info.st_ino
        except OSError:
            self.pos, self.ino = 0, None

    def read(self) -> list:
        """Raises OSError while the file cannot be read."""
        info = os.stat(self.path)
        if info.st_ino != self.ino or info.st_size < self.pos:
            self.pos, self.ino, self.partial = 0, info.st_ino, b""
        if info.st_size == self.pos:
            return []
        with open(self.path, "rb") as fh:
            fh.seek(self.pos)
            data = fh.read(1 << 20)
        self.pos += len(data)
        *lines, self.partial = (self.partial + data).split(b"\n")
        return [line.rstrip(b"\r").decode("utf-8", "replace") for line in lines]


class BrokerParser:
    """Mosquitto log lines in, events out."""

    STAMP = re.compile(r"^\S+?:? ")
    CONNECTED = re.compile(r"New client connected from \S+ as (.+?) \(p\d+, c\d+, k\d+, u'(.*)'\)")
    PUBLISH = re.compile(r"(Received|Denied) PUBLISH from (.+?) \(d\d, q\d, r\d, m\d+, '(.*)', \.\.\. \(\d+ bytes\)\)$")
    TLS_ERROR = re.compile(r"OpenSSL Error.*?error\[(\d+)\]: error:[0-9A-F]+:(.*)$")
    DISCONNECTED = re.compile(r"Client (.+?) \[(.+):\d+\] disconnected")
    TELEMETRY = re.compile(r"greenhouse/[^/]+/telemetry")
    # The broker logs an unknown CA and a revoked certificate both as "certificate verify failed".
    TLS_REASONS = (("did not return a certificate", "No certificate"), ("certificate revoked", "Certificate revoked"),
                   ("unknown ca", "Unknown CA"), ("certificate verify failed", "Certificate rejected"))

    def __init__(self):
        self.names = {}  # client id (chosen by the client) -> certificate name
        self.errors = []
        self.since = 0.0

    def learn(self, text: str):
        for match in self.CONNECTED.finditer(text):
            self.names[match.group(1)] = match.group(2)

    def feed(self, line: str, now: float) -> list:
        text = self.STAMP.sub("", line, count=1)
        if text.startswith("OpenSSL Error"):
            match = self.TLS_ERROR.match(text)
            if not match:
                return []
            out = self._tls("unknown", None) if match.group(1) == "0" and self.errors else []
            if not self.errors:
                self.since = now
            self.errors.append(match.group(2).split("::")[-1])
            return out
        if text.startswith("New client connected"):
            self.learn(text)
        elif match := self.PUBLISH.match(text):
            kind, client, topic = match.groups()
            name = self.names.get(client, "")
            lane = lane_of(name)
            if kind == "Denied":
                return [event("broker", "denied", name or client, lane, "ACL denied", topic)]
            if self.TELEMETRY.fullmatch(topic):
                # The feed joins the stages of a reading by source, so this one is the device
                return [event("broker", "accepted", lane if name == SIMULATOR else name or client, lane)]
        elif self.errors and (match := self.DISCONNECTED.match(text)):
            client, address = match.groups()
            return self._tls(address, self.names.get(client) if client != address else None)
        return []

    def _tls(self, address: str, name) -> list:
        messages, self.errors = "; ".join(self.errors), []
        reason = next((r for key, r in self.TLS_REASONS if key in messages.lower()), "TLS failed")
        return [event("broker", "denied", address, lane_of(name or ""), reason, messages)]

    def flush(self, now: float) -> list:
        if self.errors and now - self.since >= TLS_WAIT_SECONDS:
            return self._tls("unknown", None)
        return []


# The messages that src/bridge.py validate_payload raises.
INVALID_READING = ("invalid or unauthorised topic", "invalid JSON", "missing required fields",
                   "device does not match topic", "invalid numeric value", "invalid humidity or unit",
                   "invalid Unix timestamp")
OLD_READING = ("old timestamp", "timestamp in the future", "repeated timestamp")


def parse_bridge(line: str):
    if line.startswith("forwarded "):
        device = line.split(" ", 1)[1].strip()
        return event("bridge", "accepted", device, lane_of(device))
    if not line.startswith("rejected or failed:"):
        return None
    error = line.split(":", 1)[1].strip()
    named = re.search(r" \(device (sensor01|sensor02b)\)$", error)
    error = error[:named.start()] if named else error
    limited = re.fullmatch(r"rate limit exceeded, (\d+ dropped)", error)
    if named and limited:
        return event("bridge", "denied", named.group(1), named.group(1), "Rate limit", limited.group(1))
    found = named or re.search(r"/Mobius/(sensor01|sensor02b)/", error)
    source, lane = (found.group(1), found.group(1)) if found else ("bridge", "uplink")
    if error in INVALID_READING:
        return event("bridge", "denied", source, lane, "Invalid reading", error)
    if error in OLD_READING:
        return event("bridge", "denied", source, lane, "Old reading", error)
    status = re.match(r"(\d{3}) (?:Client|Server) Error", error)
    if status:
        detail = f"HTTP {status.group(1)}"
    else:
        detail = error if error.startswith("unexpected oneM2M") else "platform unreachable"
    verdict = "denied" if detail in REFUSED else "failed"
    return event("bridge", verdict, source, lane, "Not delivered", detail)


def parse_platform(line: str):
    """One line of the nginx onem2m.json access log."""
    try:
        entry = json.loads(line)
        status = int(entry["status"])
        cn, rsc, src, method, uri, verify = (str(entry.get(k) or "") for k in
                                             ("cn", "rsc", "src", "method", "uri", "ssl_client_verify"))
    except (ValueError, TypeError, KeyError, AttributeError):
        return None
    request = f"{method} {uri}"
    if status == 201 and rsc == "2001":
        device = re.fullmatch(r"/Mobius/([^/?]+)/telemetry", uri)
        if method == "POST" and device:
            return event("platform", "accepted", cn, "uplink", "", device.group(1))
        return None
    unverified = verify.startswith("FAILED")
    if status == 429:
        reason = "Rate limit"
    elif status == 400 and verify != "SUCCESS" and not (cn and rsc):
        # nginx itself refused the certificate: revoked, expired or another CA
        unverified = unverified or bool(cn and not verify)
        reason = "Certificate rejected" if unverified else "No certificate"
    elif rsc == "4103":
        reason = "Access denied"
    elif status == 403 and not rsc:
        reason = "Origin mismatch"
    else:
        return None
    if unverified:  # the name in a refused certificate is whatever the client wrote
        return event("platform", "denied", src, "external", reason, f"CN={cn or '-'} {request}")
    return event("platform", "denied", cn or src, lane_of(cn), reason, request)


def parse_alerts(line: str) -> list:
    """One Node-RED log line of the "Detect attacks" function."""
    _, marker, body = line.partition("[function:Detect attacks] ")
    if not marker:
        return []
    try:
        alerts = json.loads(body)["alerts"]
        return [event("alert", "alert", a.get("source", "unknown"), lane_of(str(a.get("source"))),
                      a["rule"], a.get("detail", "")) for a in alerts]
    except (ValueError, TypeError, KeyError, AttributeError):
        return []


HOST_REASONS = {"ssh_auth_failure": "SSH login failed", "fw_block": "Firewall blocked",
                "fail2ban_ban": "Address banned"}


def parse_host(payload):
    """One message on secmon/greenhouse/events. The log line itself is never copied."""
    try:
        data = json.loads(payload)
        kind = data.get("type")
        reason = HOST_REASONS.get(kind)
        if not reason:
            return None
        source = str(data.get("source") or "unknown")
        detail = ""
        if kind == "ssh_auth_failure" and data.get("identity") not in (None, source):
            detail = f"user {data['identity']}"
        elif kind == "fw_block" and (port := re.search(r"\bDPT=(\d+)", str(data.get("message", "")))):
            detail = f"port {port.group(1)}"
    except (ValueError, TypeError, AttributeError, RecursionError):
        return None
    return event("host", "denied", source, "external", reason, detail)


class BrokerWatcher:
    """Follows the first log file that exists, every 100 ms."""

    def __init__(self, hub: EventHub, paths):
        self.hub = hub
        self.paths = paths
        self.parser = BrokerParser()
        self.tail = None
        self.readable = False
        self.stopped = threading.Event()

    def poll(self):
        if self.tail is None:
            path = next((p for p in self.paths if os.path.exists(p)), None)
            if path is None:
                return
            self.tail = LogTail(path)
            with open(path, "r", encoding="utf-8", errors="replace") as fh:
                for line in fh:  # names of the clients that were connected before the panel started
                    if "New client connected" in line:
                        self.parser.learn(line)
        now = time.monotonic()
        for line in self.tail.read():
            for item in self.parser.feed(line, now):
                self.hub.emit(item)
        self.readable = True
        for item in self.parser.flush(now):
            self.hub.emit(item)

    def run(self):
        while not self.stopped.wait(JOIN_SECONDS):
            try:
                self.poll()
            except OSError:
                self.readable = False
            self.hub.flush()

    def start(self):
        threading.Thread(target=self.run, daemon=True).start()
        return self


def start_subscriber(hub: EventHub, on_telemetry, on_security, host, port, ca, cert, key, client_id="dashboard-panel"):
    """MQTT subscriber that reconnects by itself. None if paho or the keys are missing."""
    try:
        import paho.mqtt.client as mqtt
        client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=client_id)
        client.tls_set(str(ca), str(cert), str(key), tls_version=ssl.PROTOCOL_TLS_CLIENT,
                       keyfile_password=keystore.password_for(key) or "")

        def on_connect(c, userdata, flags, reason_code, properties):
            if reason_code == 0:
                c.subscribe([("secmon/+/events", 1), ("greenhouse/+/telemetry", 1)])

        def on_message(c, userdata, message):
            if message.retain:
                return
            if message.topic.startswith("secmon/"):
                on_security(message.topic, message.payload)
                if message.topic == "secmon/greenhouse/events":
                    hub.emit(parse_host(message.payload))
            else:
                on_telemetry(message.topic, message.payload)

        client.on_connect = on_connect
        client.on_message = on_message
        client.reconnect_delay_set(1, 15)
        client.connect_async(host, port, 30)
        client.loop_start()
        return client
    except (ImportError, OSError, ValueError) as exc:
        print(f"Warning: no MQTT events: {type(exc).__name__}", flush=True)
        return None
