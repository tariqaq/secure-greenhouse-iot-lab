"""Provision greenhouse resources locally; run after Mobius starts.

Creates only, retrieves existing resources on 4105, and fails on other status.
The private superuser origin is read from a protected local file.
"""
import json
import argparse
import uuid
from pathlib import Path
import requests

BASE = 'http://127.0.0.1:7579/Mobius'
SECRET = Path('/etc/greenhouse/mobius-secret.json')
NODE_RED = 'http://127.0.0.1:1880/onem2m/'


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument('--apply-to-baseline', action='store_true', help='attach ACPs to existing resources that have no ACP')
    args = parser.parse_args(argv)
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
    def create(parent, name, ty, payload, request_origin=None, expected_aei=None, expected_acpi=None, expected_lbl=None):
        response, status = request('POST', parent, headers=headers(ty, request_origin), json=payload)
        if status == 4105:
            response, status = request('GET', parent+'/'+name, headers=headers())
            if status != 2000: raise RuntimeError(f'Cannot retrieve existing {name}: {status}')
        elif status != 2001: raise RuntimeError(f'Cannot create {name}: {status}: {response.text[:300]}')
        body = response.json()
        kind = {1:'m2m:acp', 2:'m2m:ae', 3:'m2m:cnt', 9:'m2m:grp', 23:'m2m:sub'}[ty]
        resource = body.get(kind, {})
        if expected_aei and resource.get('aei') != expected_aei: raise RuntimeError(f'AE identity drift: {name}')
        def acpi_matches(actual):
            if set(actual) == set(expected_acpi): return True
            return set(actual) == {acp_paths.get(x, x) for x in expected_acpi}
        updates = {}
        if expected_acpi and not acpi_matches(resource.get('acpi', [])):
            if not args.apply_to_baseline or resource.get('acpi'):
                raise RuntimeError(f'ACP drift: {name}')
            updates['acpi'] = expected_acpi
        if expected_lbl and set(resource.get('lbl', [])) != set(expected_lbl):
            if not args.apply_to_baseline and resource.get('lbl'):
                raise RuntimeError(f'Label drift: {name}')
            updates['lbl'] = expected_lbl
        if updates:
            target = parent+'/'+name
            updated, code = request('PUT', target, headers={**headers(), 'Content-Type':'application/json'}, json={kind:updates})
            if code != 2004: raise RuntimeError(f'Cannot update {name}: {code}')
            verified, code = request('GET', target, headers=headers())
            ver_res = verified.json().get(kind, {})
            if code != 2000 or (expected_acpi and not acpi_matches(ver_res.get('acpi', []))) or (expected_lbl and set(ver_res.get('lbl', [])) != set(expected_lbl)):
                raise RuntimeError(f'Resource verification failed: {name}')
        results.append({'resource':parent.replace(BASE,'')+'/'+name, 'status':status})
        return resource
    admin_rules = {'acr':[{'acor':[origin, 'Cadmin'], 'acop':63}]}
    shared_rules = {'acr':[{'acor':['Cbridge'], 'acop':1}, {'acor':['Cdashboard'], 'acop':34}, {'acor':[origin, 'Cadmin'], 'acop':63}]}
    acp_paths = {}
    def create_acp(name, rules):
        acp = create(BASE, name, 1, {'m2m:acp':{'rn':name,'pv':rules,'pvs':admin_rules}})
        if acp.get('pv') != rules or acp.get('pvs') != admin_rules:
            raise RuntimeError(f'ACP rule drift: {name}')
        if not acp.get('ri'): raise RuntimeError(f'Missing ACP resource ID: {name}')
        acp_paths[acp['ri']] = '/Mobius/' + name
        return acp['ri']
    admin = create_acp('admin-acp', admin_rules)
    shared = create_acp('telemetry-acp', shared_rules)
    telemetry_lbl = ['telemetry', 'greenhouse']
    for device in ('sensor01','sensor02','sensor02b','bridge','dashboard'):
        create(BASE, device, 2, {'m2m:ae':{'rn':device,'api':'N.greenhouse.'+device,'rr':False,'srv':['3'],'acpi':[admin]}}, request_origin='C'+device, expected_aei='C'+device, expected_acpi=[admin])
        if device.startswith('sensor'):
            create(BASE+'/'+device, 'telemetry', 3, {'m2m:cnt':{'rn':'telemetry','lbl':telemetry_lbl,'acpi':[shared]}}, expected_acpi=[shared], expected_lbl=telemetry_lbl)
    # Settings of each active sensor: only the sensor itself and the administrator can read them (Lab 5 Part C)
    for device in ('sensor01','sensor02b'):
        rules = {'acr':[{'acor':['C'+device], 'acop':2}, {'acor':[origin, 'Cadmin'], 'acop':63}]}
        acp = create_acp('acp-'+device, rules)
        # Created as Cadmin: the sensor can read the creator, and the superuser name is a secret
        create(BASE+'/'+device, 'config', 3, {'m2m:cnt':{'rn':'config','lbl':['config','greenhouse'],'acpi':[acp]}}, request_origin='Cadmin', expected_acpi=[acp], expected_lbl=['config','greenhouse'])
        _, status = request('GET', BASE+'/'+device+'/config/la', headers=headers())
        if status == 4004:
            settings = {'device':device, 'interval_s':5, 'unit':'C'}
            _, status = request('POST', BASE+'/'+device+'/config', headers=headers(4, 'Cadmin'), json={'m2m:cin':{'con':json.dumps(settings)}})
        if status not in (2000, 2001): raise RuntimeError(f'Cannot write the settings of {device}: {status}')
    create(BASE, 'grpLatest', 9, {'m2m:grp':{'rn':'grpLatest','mt':0,'mnm':10,'mid':['Mobius/sensor01/telemetry/la','Mobius/sensor02b/telemetry/la'],'acpi':[shared]}}, expected_acpi=[shared])
    # ACP changes raise an alert, new readings are only counted (Lab 5 Part F)
    subs = [(acp, 'acp-change-sub', [1,2,3,4], 'notify') for acp in ('telemetry-acp', 'admin-acp', 'acp-sensor01', 'acp-sensor02b')]
    subs += [(device+'/telemetry', 'telemetry-rate-sub', [3], 'telemetry') for device in ('sensor01','sensor02b')]
    for parent, name, net, path in subs:
        nu = [NODE_RED+path]
        sub = create(BASE+'/'+parent, name, 23, {'m2m:sub':{'rn':name,'nu':nu,'enc':{'net':net},'nct':1}})
        if sub.get('nu') != nu or set(sub.get('enc', {}).get('net', [])) != set(net):
            raise RuntimeError(f'Subscription drift: {parent}/{name}')
    Path('/var/lib/greenhouse').mkdir(parents=True, exist_ok=True)
    Path('/var/lib/greenhouse/provision-results.json').write_text(json.dumps(results, indent=2))
    print('Provisioning requests completed; verify effective ACPs and negative tests.')

if __name__ == '__main__': main()

