"""Tail Mosquitto logs and publish classified events. Requires paho-mqtt 2.x."""
import argparse
import json
import re
import ssl
import time
from pathlib import Path


def classify(line):
    text = line.lower()
    if re.search(r"denied (?:publish|subscribe)|not authorised|not authorized|acl.*denied", text):
        return "acl_denied"
    if re.search(r"tls error|ssl error|certificate verify failed|bad certificate|unknown ca|tls alert", text):
        return "tls_failure"
    if re.search(r"new client connected.*", text):
        return "tls_connect"
    return None


def parse_event(line):
    kind = classify(line)
    if not kind:
        return None
    patterns = [r"from ([^ :]+)", r"Client ([^ :]+)", r"Client ([^ ]+) disconnected"]
    source = next((m.group(1) for pattern in patterns if (m := re.search(pattern, line, re.I))), "unknown")
    return {"type": kind, "source": source, "layer": "broker", "observed_at": time.time(), "message": line.rstrip()}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--log", type=Path, default=Path("C:/ProgramData/greenhouse-lab/mosquitto.log"))
    parser.add_argument("--host", default="192.168.56.1")
    parser.add_argument("--port", type=int, default=8883)
    parser.add_argument("--ca", required=True)
    parser.add_argument("--cert", required=True)
    parser.add_argument("--key", required=True)
    args = parser.parse_args()
    import paho.mqtt.client as mqtt
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="logshipper")
    client.tls_set(ca_certs=args.ca, certfile=args.cert, keyfile=args.key, tls_version=ssl.PROTOCOL_TLS_CLIENT)
    client.connect(args.host, args.port, 60)
    client.loop_start()
    try:
        with args.log.open("r", encoding="utf-8", errors="replace") as stream:
            stream.seek(0, 2)
            while True:
                line = stream.readline()
                if not line:
                    time.sleep(0.5)
                    continue
                event = parse_event(line)
                if event:
                    result = client.publish("secmon/windows/events", json.dumps(event), qos=1)
                    result.wait_for_publish(timeout=5)
                    if not result.is_published():
                        raise RuntimeError("Event publication failed")
    finally:
        client.loop_stop()
        client.disconnect()


if __name__ == "__main__":
    main()

