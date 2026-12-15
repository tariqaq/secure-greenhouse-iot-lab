"""Create intentionally unprotected Lab 1 resources on the isolated testbed."""
import json
import uuid
from pathlib import Path
import requests

BASE='http://192.168.56.10:7579/Mobius'

def main():
    results=[]
    for device in ('sensor01','sensor02'):
        origin='C'+device
        for parent,name,ty,body in [(BASE,device,2,{'m2m:ae':{'rn':device,'api':'N.greenhouse.'+device,'rr':False,'srv':['3']}}), (BASE+'/'+device,'telemetry',3,{'m2m:cnt':{'rn':'telemetry'}})]:
            headers={'X-M2M-Origin':origin,'X-M2M-RI':uuid.uuid4().hex,'X-M2M-RVI':'3','Accept':'application/json','Content-Type':f'application/json;ty={ty}'}
            response=requests.post(parent,headers=headers,json=body,timeout=10)
            status=response.headers.get('X-M2M-RSC')
            if status=='4105':
                response=requests.get(parent+'/'+name,headers=headers,timeout=10)
                status=response.headers.get('X-M2M-RSC')
                if status!='2000': raise RuntimeError(f'Failed to retrieve {name}: {status}')
            elif status!='2001': raise RuntimeError(f'Failed to create {name}: {status}')
            data=response.json(); resource=data['m2m:ae' if ty==2 else 'm2m:cnt']
            if ty==2 and resource.get('aei')!=origin: raise RuntimeError('Existing AE identity mismatch')
            if resource.get('acpi'): raise RuntimeError('Baseline resource already has ACP')
            results.append({'resource':parent+'/'+name,'http':response.status_code,'rsc':status,'response':data})
    path=Path('.local/baseline-resources.json'); path.parent.mkdir(parents=True,exist_ok=True); path.write_text(json.dumps(results,indent=2))
    print('Baseline resource responses saved to',path)

if __name__=='__main__': main()
