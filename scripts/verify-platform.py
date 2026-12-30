"""Run only after secure deployment; records observed results, never assumed results."""
import json
import socket
import sys
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
import requests

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'src'))
import keystore

BASE='https://192.168.56.10:8443/Mobius'
PKI=Path('.local/pki')
CA=str(PKI/'ca.crt')

def main():
    results=[]
    def check(name, method, path, identity, origin, expected, body=None, ty=None):
        headers={'X-M2M-Origin':origin,'X-M2M-RI':uuid.uuid4().hex,'X-M2M-RVI':'3','Accept':'application/json'}
        if ty: headers['Content-Type']=f'application/json;ty={ty}'
        started=time.monotonic()
        try:
            cert=(PKI/(identity+'.crt'),PKI/(identity+'.key')) if identity else ()
            with keystore.https_session(CA, *cert) as session:
                r=session.request(method, BASE+path, headers=headers, json=body, timeout=8)
            actual={'http':r.status_code,'rsc':r.headers.get('X-M2M-RSC')}
            passed=(r.status_code == 403 if expected=='403' else r.status_code == 400 if expected=='tlsfail' else actual['rsc']==expected)
        except requests.RequestException as exc:
            actual={'error':type(exc).__name__}
            passed=expected=='tlsfail' and isinstance(exc, requests.exceptions.SSLError)
        results.append({'test':name,'expected':expected,'observed':actual,'seconds':round(time.monotonic()-started,3),'passed':passed})
    cin={'m2m:cin':{'con':json.dumps({'device':'sensor01','temperature':25,'hum':60,'unit':'C','ts':time.time()}),
        'et':(datetime.now(timezone.utc)+timedelta(days=30)).strftime('%Y%m%dT%H%M%S')}}
    acp_tamper={'m2m:acp':{'pv':{'acr':[{'acor':['Cdashboard'],'acop':63}]}}}
    check('dashboard retrieve','GET','/sensor01/telemetry','dashboard','Cdashboard','2000')
    check('dashboard discover (P3)','GET','/sensor01/telemetry?fu=1&ty=4&lim=5','dashboard','Cdashboard','2000')
    check('dashboard label discovery (5A)','GET','?fu=1&ty=3&lbl=telemetry','dashboard','Cdashboard','2000')
    check('dashboard fan-out grpLatest (5A)','GET','/grpLatest/fopt','dashboard','Cdashboard','2000')
    check('bridge create (P1)','POST','/sensor01/telemetry','bridge','Cbridge','2001',cin,4)
    check('dashboard create denied (N1)','POST','/sensor01/telemetry','dashboard','Cdashboard','4103',cin,4)
    check('bridge delete denied (N2)','DELETE','/sensor01/telemetry','bridge','Cbridge','4103')
    check('dashboard acp update denied (N5)','PUT','/telemetry-acp','dashboard','Cdashboard','4103',acp_tamper)
    check('admin reads config','GET','/sensor01/config/la','admin','Cadmin','2000')
    check('dashboard config denied','GET','/sensor01/config/la','dashboard','Cdashboard','4103')
    check('orphan greenhouse absent','GET','/greenhouse','dashboard','Cdashboard','4004')
    check('origin spoof denied (S3)','GET','/sensor01/telemetry','dashboard','Cbridge','403')
    check('no client certificate (S2)','GET','/sensor01/telemetry',None,'Cdashboard','tlsfail')
    started=time.monotonic()
    try:
        with socket.create_connection(('192.168.56.10',7579),timeout=5): actual='connected'
    except OSError as exc: actual=type(exc).__name__
    results.append({'test':'external backend inaccessible','expected':'connection failure','observed':actual,'seconds':round(time.monotonic()-started,3),'passed':actual!='connected'})
    out=Path('.local/platform-verification.json'); out.write_text(json.dumps(results,indent=2))
    print(json.dumps(results,indent=2))
    if not all(r['passed'] for r in results): raise SystemExit(1)

if __name__=='__main__': main()

