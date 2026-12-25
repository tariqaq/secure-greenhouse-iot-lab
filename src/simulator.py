import json
import os
import random
import time
import paho.mqtt.client as mqtt


def main():
    device = os.getenv("DEVICE_ID", "sensor02")
    topic_device = os.getenv("TOPIC_DEVICE", device)
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=device)
    baseline = os.getenv("LAB1_BASELINE") == "1"
    if not baseline:
        import keystore
        client.tls_set(os.environ["MQTT_CA"], os.environ["MQTT_CERT"], os.environ["MQTT_KEY"],
                       keyfile_password=keystore.password_for(os.environ["MQTT_KEY"]) or "")
    host = os.getenv("MQTT_HOST", "192.168.56.1")
    if baseline and host != "192.168.56.1":
        raise ValueError("Baseline mode is restricted to the isolated host-only broker")
    client.reconnect_delay_set(1, 15)
    client.max_queued_messages_set(1)  # no burst of old readings after an outage
    client.connect(host, int(os.getenv("MQTT_PORT", "1883" if baseline else "8883")))
    client.loop_start()
    deadline = time.monotonic() + 5
    while not client.is_connected() and time.monotonic() < deadline:
        time.sleep(0.05)
    samples = 0
    while True:
        payload = {"device": device, "temperature": round(random.uniform(22, 34), 1), "hum": round(random.uniform(45, 85), 1), "unit": "C", "ts": time.time()}
        if os.getenv("INVALID_SCHEMA") == "1":
            payload.pop("hum")
        try:
            if not client.is_connected():
                raise RuntimeError("not connected")
            info = client.publish(f"greenhouse/{topic_device}/telemetry", json.dumps(payload), qos=1)
            info.wait_for_publish(timeout=5)
            if not info.is_published():
                raise RuntimeError("no answer from the broker")
            print(json.dumps(payload), flush=True)
        except (RuntimeError, ValueError) as exc:  # disconnected; paho reconnects by itself
            print("publish failed:", exc, flush=True)
        samples += 1
        if int(os.getenv("MAX_SAMPLES", "0")) and samples >= int(os.environ["MAX_SAMPLES"]):
            break
        time.sleep(float(os.getenv("INTERVAL_SECONDS", "5")))
    client.disconnect()
    client.loop_stop()


if __name__ == "__main__":
    main()
