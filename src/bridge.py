import json
import math
import os
import re
import ssl
import time
from datetime import datetime,timedelta,timezone
from urllib.parse import quote
import paho.mqtt.client as mqtt
import requests

if __package__:
    from src import keystore
else:
    import keystore

DEVICE = re.compile(r"[A-Za-z0-9_-]+\Z")
RATE = 1.0  # messages per second for one device
BURST = 10
REPORT_SECONDS = 10
MAX_AGE = 60  # seconds
MAX_AHEAD = 10


class RateLimiter:
    """Token bucket for each device."""

    def __init__(self, clock=time.monotonic):
        self.clock = clock
        self.devices = {}

    def allow(self, device):
        now = self.clock()
        state = self.devices.setdefault(device, {"tokens": BURST, "seen": now, "dropped": 0, "reported": None})
        state["tokens"] = min(BURST, state["tokens"] + (now - state["seen"]) * RATE)
        state["seen"] = now
        allowed = state["tokens"] >= 1
        if allowed:
            state["tokens"] -= 1
        else:
            state["dropped"] += 1
        if state["dropped"] and (state["reported"] is None or now - state["reported"] >= REPORT_SECONDS):
            print(f'rejected or failed: rate limit exceeded, {state["dropped"]} dropped (device {device})', flush=True)
            state["dropped"], state["reported"] = 0, now
        return allowed


def is_number(value):
    try:
        return not isinstance(value, bool) and isinstance(value, (int, float)) and math.isfinite(value)
    except OverflowError:  # an integer too large for a float
        return False


def validate_payload(topic, raw, allowed_devices):
    parts = topic.split("/")
    if len(parts) != 3 or parts[0] != "greenhouse" or parts[2] != "telemetry" or not DEVICE.fullmatch(parts[1]) or parts[1] not in allowed_devices:
        raise ValueError("invalid or unauthorised topic")
    try:
        data = json.loads(raw)
    except (ValueError, RecursionError) as exc:
        raise ValueError("invalid JSON") from exc
    if not isinstance(data, dict) or not {"device", "temperature", "hum", "unit", "ts"} <= data.keys():
        raise ValueError("missing required fields")
    if data["device"] != parts[1]:
        raise ValueError("device does not match topic")
    for field in ("temperature", "hum"):
        if not is_number(data[field]):
            raise ValueError("invalid numeric value")
    if not 0 <= data["hum"] <= 100 or data["unit"] != "C":
        raise ValueError("invalid humidity or unit")
    if not is_number(data["ts"]):
        raise ValueError("invalid Unix timestamp")
    return {key: data[key] for key in ("device", "temperature", "hum", "unit", "ts")}


class Freshness:
    """Refuses a stale or replayed reading. `stored` is separate, so a failed delivery can be sent again."""

    def __init__(self, clock=time.time):
        self.clock = clock
        self.last = {}

    def check(self, data):
        age = self.clock() - data["ts"]
        if age > MAX_AGE:
            raise ValueError("old timestamp")
        if age < -MAX_AHEAD:
            raise ValueError("timestamp in the future")
        if data["ts"] <= self.last.get(data["device"], -math.inf):
            raise ValueError("repeated timestamp")

    def stored(self, data):
        self.last[data["device"]] = data["ts"]


def watch_connection(client):
    """Subscribes on each connection; prints one line when the broker is lost and one when it is back."""
    down = False

    def report(line, failed):
        nonlocal down
        if failed != down:
            down = failed
            print(line, flush=True)

    def on_connect(client, userdata, flags, reason_code, properties):
        if reason_code == 0:
            client.subscribe("greenhouse/+/telemetry", qos=1)
        else:
            report(f"MQTT connection refused: {reason_code}", True)

    def on_subscribe(client, userdata, mid, reason_codes, properties):
        failed = [code for code in reason_codes if code.is_failure]
        report(f"MQTT subscribe failed: {failed[0]}" if failed else "MQTT connected", bool(failed))

    client.on_connect = on_connect
    client.on_subscribe = on_subscribe
    client.on_disconnect = lambda client, userdata, flags, reason_code, properties: report("MQTT connection lost", True)
    client.reconnect_delay_set(1, 15)


def main():
    allowed = set(os.environ["ALLOWED_DEVICES"].split(","))
    session = keystore.https_session(os.environ["CSE_CA"], os.environ["CSE_CERT"], os.environ["CSE_KEY"])
    limiter = RateLimiter()
    freshness = Freshness()
    base = os.getenv("CSE_BASE", "https://192.168.56.10:8443/Mobius").rstrip("/")
    def on_message(client, userdata, message):
        if not limiter.allow(message.topic.split("/")[1]):
            return
        try:
            data = validate_payload(message.topic, message.payload, allowed)
            freshness.check(data)
            url = f'{base}/{quote(data["device"], safe="")}/telemetry'
            expiry=(datetime.now(timezone.utc)+timedelta(days=30)).strftime('%Y%m%dT%H%M%S')
            response = session.post(url, json={"m2m:cin": {"con": json.dumps(data),"et":expiry}}, headers={"X-M2M-Origin": "Cbridge", "X-M2M-RVI": "3", "X-M2M-RI": os.urandom(12).hex(), "Content-Type": "application/json;ty=4"}, timeout=10)
            response.raise_for_status()
            if response.headers.get("X-M2M-RSC") != "2001":
                raise ValueError("unexpected oneM2M response status")
            freshness.stored(data)
            print("forwarded", data["device"], flush=True)
        except (ValueError, requests.RequestException) as exc:
            print("rejected or failed:", exc, f'(device {message.topic.split("/")[1]})', flush=True)
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="bridge")
    client.tls_set(os.environ["MQTT_CA"], os.environ["MQTT_CERT"], os.environ["MQTT_KEY"], tls_version=ssl.PROTOCOL_TLS_CLIENT, keyfile_password=keystore.password_for(os.environ["MQTT_KEY"]) or "")
    client.on_message = on_message
    watch_connection(client)
    client.connect(os.getenv("MQTT_HOST", "192.168.56.1"), int(os.getenv("MQTT_PORT", "8883")))
    client.loop_forever()


if __name__ == "__main__":
    main()
