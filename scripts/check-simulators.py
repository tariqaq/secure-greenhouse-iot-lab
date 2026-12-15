"""Record a short real two-node baseline run against the isolated broker."""
import json,os,subprocess,sys,time
from pathlib import Path
root=Path(__file__).resolve().parents[1]
flags=subprocess.CREATE_NO_WINDOW if os.name=='nt' else 0
subscriber=subprocess.Popen([r'C:\Program Files\mosquitto\mosquitto_sub.exe','-h','192.168.56.1','-p','1883','-t','greenhouse/+/telemetry','-C','6','-W','20','-v'],stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,creationflags=flags)
time.sleep(.5)
workers=[]
for device in ('sensor01','sensor02'):
    env=dict(os.environ,DEVICE_ID=device,LAB1_BASELINE='1',MAX_SAMPLES='3',INTERVAL_SECONDS='5')
    workers.append(subprocess.Popen([sys.executable,str(root/'src/simulator.py')],env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,creationflags=flags))
results=[worker.communicate(timeout=25) for worker in workers]
captured,error=subscriber.communicate(timeout=25)
lines=captured.strip().splitlines()
success=len(lines)==6 and all(worker.returncode==0 for worker in workers)
report={'observed_at':time.time(),'mode':'isolated anonymous plaintext baseline','messages':lines,'pass':success,'errors':[result[1] for result in results]+[error]}
(root/'.local'/'simulator-baseline.json').write_text(json.dumps(report,indent=2),encoding='utf-8')
print(json.dumps({'pass':success,'messages_received':len(lines),'devices':['sensor01','sensor02']}))
raise SystemExit(0 if success else 1)
