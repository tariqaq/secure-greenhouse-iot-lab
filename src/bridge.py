import json
import math
import os
import re
import ssl
from datetime import datetime,timedelta,timezone
from urllib.parse import quote
import paho.mqtt.client as mqtt
import requests

DEVICE = re.compile(r"[A-Za-z0-9_-]+\Z")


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


def main():
    allowed = set(os.environ["ALLOWED_DEVICES"].split(","))
    session = requests.Session()
    session.trust_env = False
    session.cert = (os.environ["CSE_CERT"], os.environ["CSE_KEY"])
    session.verify = os.environ["CSE_CA"]
    base = os.getenv("CSE_BASE", "https://192.168.56.10:8443/Mobius").rstrip("/")
    def on_message(client, userdata, message):
        try:
            data = validate_payload(message.topic, message.payload, allowed)
            url = f'{base}/{quote(data["device"], safe="")}/telemetry'
            expiry=(datetime.now(timezone.utc)+timedelta(days=30)).strftime('%Y%m%dT%H%M%S')
            response = session.post(url, json={"m2m:cin": {"con": json.dumps(data),"et":expiry}}, headers={"X-M2M-Origin": "Cbridge", "X-M2M-RVI": "3", "X-M2M-RI": os.urandom(12).hex(), "Content-Type": "application/json;ty=4"}, timeout=10)
            response.raise_for_status()
            if response.headers.get("X-M2M-RSC") != "2001":
                raise ValueError("unexpected oneM2M response status")
            print("forwarded", data["device"], flush=True)
        except (ValueError, requests.RequestException) as exc:
            print("rejected or failed:", exc, f'(device {message.topic.split("/")[1]})', flush=True)
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="bridge")
    client.tls_set(os.environ["MQTT_CA"], os.environ["MQTT_CERT"], os.environ["MQTT_KEY"], tls_version=ssl.PROTOCOL_TLS_CLIENT)
    client.on_message = on_message
    def on_connect(client, userdata, flags, reason_code, properties):
        if reason_code == 0:
            client.subscribe("greenhouse/+/telemetry", qos=1)
    client.on_connect = on_connect
    client.connect(os.getenv("MQTT_HOST", "192.168.56.1"), int(os.getenv("MQTT_PORT", "8883")))
    client.loop_forever()


if __name__ == "__main__":
    main()
