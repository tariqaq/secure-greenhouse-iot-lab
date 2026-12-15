"""Provision greenhouse resources locally; run after Mobius starts.

Creates only, retrieves existing resources on 4105, and fails on other status.
The private superuser origin is read from a protected local file.
"""
import json
import uuid
from pathlib import Path
import requests

BASE = 'http://127.0.0.1:7579/Mobius'
SECRET = Path('/etc/greenhouse/mobius-secret.json')


def main():
    origin = json.loads(SECRET.read_text())['superUser']
    session = requests.Session()
    results = []
    def headers(ty=None, request_origin=None):
        result = {'X-M2M-Origin': request_origin or origin, 'X-M2M-RI': uuid.uuid4().hex, 'X-M2M-RVI': '3', 'Accept':'application/json'}
        if ty is not None: result['Content-Type'] = f'application/json;ty={ty}'
        return result
    def request(method, url, **kw):
        response = session.request(method, url, timeout=10, **kw)
        try: status = int(response.headers['X-M2M-RSC'])
        except (KeyError, ValueError) as exc: raise RuntimeError('Missing oneM2M status') from exc
        return response, status
    def create(parent, name, ty, payload, request_origin=None, expected_aei=None, expected_acpi=None):
        response, status = request('POST', parent, headers=headers(ty, request_origin), json=payload)
        if status == 4105:
            response, status = request('GET', parent+'/'+name, headers=headers())
            if status != 2000: raise RuntimeError(f'Cannot retrieve existing {name}: {status}')
        elif status != 2001: raise RuntimeError(f'Cannot create {name}: {status}: {response.text[:300]}')
        body = response.json()
        resource = body.get({1:'m2m:acp', 2:'m2m:ae', 3:'m2m:cnt'}[ty], {})
        if expected_aei and resource.get('aei') != expected_aei: raise RuntimeError(f'AE identity drift: {name}')
        if expected_acpi and set(resource.get('acpi', [])) != set(expected_acpi): raise RuntimeError(f'ACP drift: {name}')
        results.append({'resource':parent.replace(BASE,'')+'/'+name, 'status':status})
    admin_rules = {'acr':[{'acor':[origin, 'Cadmin'], 'acop':63}]}
    shared_rules = {'acr':[{'acor':['Cbridge'], 'acop':1}, {'acor':['Cdashboard'], 'acop':34}, {'acor':[origin, 'Cadmin'], 'acop':63}]}
    for name, rules in [('admin-acp',admin_rules), ('telemetry-acp',shared_rules)]:
        create(BASE, name, 1, {'m2m:acp':{'rn':name,'pv':rules,'pvs':admin_rules}})
    admin = 'Mobius/admin-acp'
    shared = 'Mobius/telemetry-acp'
    for device in ('sensor01','sensor02','bridge','dashboard'):
        create(BASE, device, 2, {'m2m:ae':{'rn':device,'api':'N.greenhouse.'+device,'rr':False,'srv':['3'],'acpi':[admin]}}, request_origin='C'+device, expected_aei='C'+device, expected_acpi=[admin])
        if device.startswith('sensor'):
            create(BASE+'/'+device, 'telemetry', 3, {'m2m:cnt':{'rn':'telemetry','acpi':[shared]}}, expected_acpi=[shared])
    Path('/var/lib/greenhouse').mkdir(parents=True, exist_ok=True)
    Path('/var/lib/greenhouse/provision-results.json').write_text(json.dumps(results, indent=2))
    print('Provisioning requests completed; verify effective ACPs and negative tests.')

if __name__ == '__main__': main()
