"""Deliberately insecure Lab 1 bridge, restricted to this isolated testbed.

Run only while collecting baseline evidence; replace with bridge.py for security tests.
"""
import json,time,uuid
import paho.mqtt.client as mqtt
import requests

def main():
    session=requests.Session()
    session.trust_env=False
    def on_connect(client,userdata,flags,reason,properties):
        if reason==0:client.subscribe('greenhouse/+/telemetry',qos=1)
    def on_message(client,userdata,msg):
        device=msg.topic.split('/')[1]
        if device not in ('sensor01','sensor02'):return
        try:
            body=json.loads(msg.payload)
            response=session.post(f'http://192.168.56.10:7579/Mobius/{device}/telemetry',headers={'X-M2M-Origin':'C'+device,'X-M2M-RI':uuid.uuid4().hex,'X-M2M-RVI':'3','Accept':'application/json','Content-Type':'application/json;ty=4'},json={'m2m:cin':{'con':json.dumps(body)}},timeout=5)
            print(json.dumps({'observed_at':time.time(),'device':device,'http':response.status_code,'rsc':response.headers.get('X-M2M-RSC')}),flush=True)
        except (ValueError,requests.RequestException) as exc:
            print(json.dumps({'error':str(exc)}),flush=True)
    client=mqtt.Client(mqtt.CallbackAPIVersion.VERSION2,client_id='baseline-bridge')
    client.on_connect=on_connect
    client.on_message=on_message
    client.connect('192.168.56.1',1883)
    client.loop_forever()

if __name__=='__main__':main()
