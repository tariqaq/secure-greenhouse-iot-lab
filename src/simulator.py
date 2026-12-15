import json
import os
import time
from datetime import datetime, timezone
import paho.mqtt.client as mqtt


def main():
    device = os.getenv("DEVICE_ID", "sensor02")
    topic_device = os.getenv("TOPIC_DEVICE", device)
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=device)
    client.tls_set(os.environ["MQTT_CA"], os.environ["MQTT_CERT"], os.environ["MQTT_KEY"])
    client.connect(os.getenv("MQTT_HOST", "192.168.56.1"), int(os.getenv("MQTT_PORT", "8883")))
    client.loop_start()
    while True:
        payload = {"device": device, "temperature": 25.0, "hum": 65.0, "unit": "C", "ts": time.time()}
        if os.getenv("INVALID_SCHEMA") == "1":
            payload.pop("hum")
        client.publish(f"greenhouse/{topic_device}/telemetry", json.dumps(payload), qos=1)
        time.sleep(float(os.getenv("INTERVAL_SECONDS", "5")))


if __name__ == "__main__":
    main()
