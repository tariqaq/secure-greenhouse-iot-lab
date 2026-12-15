"""Check only the dedicated local host-only broker; save actual probe output."""
import json
import threading
from pathlib import Path
import paho.mqtt.client as mqtt

finished = threading.Event()
observed = {}
client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id='baseline-check')

def on_connect(c, userdata, flags, reason, properties):
    observed['connection_reason'] = str(reason)
    c.subscribe('greenhouse/test', qos=1)

def on_subscribe(c, userdata, mid, reasons, properties):
    c.publish('greenhouse/test', 'hello', qos=1)

def on_message(c, userdata, message):
    observed.update(topic=message.topic, payload=message.payload.decode(), anonymous_baseline=True)
    finished.set()

client.on_connect = on_connect
client.on_subscribe = on_subscribe
client.on_message = on_message
client.connect('192.168.56.1',1883)
client.loop_start()
success=finished.wait(10)
client.disconnect()
client.loop_stop()
observed['pass']=success and observed.get('payload')=='hello'
target=Path(__file__).resolve().parents[1]/'.local'/'baseline-probe.json'
target.write_text(json.dumps(observed,indent=2),encoding='utf-8')
print(json.dumps(observed))
raise SystemExit(0 if observed['pass'] else 1)
