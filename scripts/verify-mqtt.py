"""Live MQTT verification; writes evidence only when explicitly executed."""
import argparse, json, socket, ssl, time, uuid
from pathlib import Path
import paho.mqtt.client as mqtt


def client(name, ca, cert=None, key=None):
    c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=name)
    c.tls_set(ca_certs=ca, certfile=cert, keyfile=key, tls_version=ssl.PROTOCOL_TLS_CLIENT)
    return c


def main():
    p=argparse.ArgumentParser()
    for arg in ('ca','wrong-ca','sensor-cert','sensor-key','dashboard-cert','dashboard-key','broker-log','output'):
        p.add_argument('--'+arg, required=True)
    p.add_argument('--host',default='192.168.56.1'); p.add_argument('--port',type=int,default=8883)
    a=p.parse_args(); result={'timestamp':time.time(),'host':a.host,'checks':{}}
    def reachable(port):
        try:
            with socket.create_connection((a.host,port),timeout=3): return True
        except OSError: return False
    result['checks']['plaintext_1883_closed']=not reachable(1883)
    result['checks']['tls_8883_reachable']=reachable(a.port)
    def rejected(c):
        status=[]
        c.on_connect=lambda client,userdata,flags,reason,properties: status.append(str(reason))
        try:
            c.connect(a.host,a.port,5); c.loop_start(); time.sleep(3); c.loop_stop(); c.disconnect()
            return bool(status) and status[0] != 'Success'
        except (OSError,ssl.SSLError): return True
    result['checks']['no_certificate_rejected']=rejected(client('verify-no-cert',a.ca))
    result['checks']['wrong_ca_rejected']=rejected(client('verify-wrong-ca',a.wrong_ca,a.sensor_cert,a.sensor_key))
    received=[]; connected=[]; subscribed=[]
    d=client('verify-dashboard',a.ca,a.dashboard_cert,a.dashboard_key)
    def on_connect(c,u,f,r,p):
        connected.append(str(r))
        if str(r)=='Success': c.subscribe('greenhouse/+/telemetry',qos=1)
    d.on_connect=on_connect
    d.on_subscribe=lambda c,u,mid,reasons,props: subscribed.append(all(not x.is_failure for x in reasons))
    d.on_message=lambda c,u,m: received.append((m.topic,m.payload.decode(errors='replace')))
    d.connect(a.host,a.port,5); d.loop_start()
    deadline=time.time()+5
    while not subscribed and time.time()<deadline: time.sleep(.05)
    if not subscribed or not subscribed[0]: raise RuntimeError('Dashboard subscription not confirmed')
    s=client('verify-sensor01',a.ca,a.sensor_cert,a.sensor_key); s.connect(a.host,a.port,5); s.loop_start()
    token=uuid.uuid4().hex; own='verify-own-'+token; cross='verify-cross-'+token
    log=Path(a.broker_log); offset=log.stat().st_size
    s.publish('greenhouse/sensor01/telemetry',own,qos=1).wait_for_publish(timeout=5)
    s.publish('greenhouse/sensor02/telemetry',cross,qos=1).wait_for_publish(timeout=5)
    time.sleep(4)
    with log.open('rb') as f: f.seek(offset); newlog=f.read().decode(errors='replace')
    result['checks']['own_topic_delivered']=('greenhouse/sensor01/telemetry',own) in received
    absent=('greenhouse/sensor02/telemetry',cross) not in received
    denied=any('denied' in line.lower() and 'sensor02' in line.lower() for line in newlog.splitlines())
    result['checks']['cross_topic_absent']=absent
    result['checks']['cross_topic_broker_denial_observed']=denied
    result['broker_denial_lines']=[line for line in newlog.splitlines() if 'denied' in line.lower() and 'sensor02' in line.lower()]
    s.loop_stop(); s.disconnect(); d.loop_stop(); d.disconnect()
    Path(a.output).write_text(json.dumps(result,indent=2),encoding='utf-8')
    print(json.dumps(result,indent=2))

if __name__=='__main__': main()
