import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

spec=importlib.util.spec_from_file_location('provision', 'deploy/platform/provision_resources.py')
p=importlib.util.module_from_spec(spec); spec.loader.exec_module(p)

class Response:
    def __init__(self, payload, status=2001):
        self.headers={'X-M2M-RSC':str(status)}; self.text=''; self.payload=payload
    def json(self): return self.payload

class ProvisionTests(unittest.TestCase):
    def exercise(self, drift=None):
        calls=[]
        def request(method,url,**kw):
            if method=='GET': return Response({}, 2000)
            body=kw['json']; key=next(iter(body)); resource=dict(body[key])
            if key=='m2m:acp':
                resource['ri']='ri-'+resource['rn']
                if drift == 'rules' and resource['rn']=='admin-acp': resource['pv']={'acr':[]}
            if key=='m2m:ae':
                resource['aei']=kw['headers']['X-M2M-Origin']
                if drift == 'identity': resource['aei']='Cwrong'
                if drift == 'acpi': resource['acpi']=['wrong']
            if key=='m2m:sub' and drift == 'nu': resource['nu']=['http://127.0.0.1:1880/other']
            calls.append((url,kw,body))
            return Response({key:resource})
        with tempfile.TemporaryDirectory() as d:
            secret=Path(d)/'secret'; secret.write_text(json.dumps({'superUser':'secret-admin'}))
            with patch.object(p,'SECRET',secret), patch.object(p.requests.Session,'request',side_effect=request), patch.object(p.Path,'mkdir'), patch.object(p.Path,'write_text'):
                p.main([])
        return calls
    def test_origins_scoped_acps_and_subscriptions(self):
        calls=self.exercise()
        aes=[x for x in calls if 'm2m:ae' in x[2]]
        self.assertEqual([x[1]['headers']['X-M2M-Origin'] for x in aes],['Csensor01','Csensor02','Csensor02b','Cbridge','Cdashboard'])
        self.assertTrue(all(x[2]['m2m:ae']['acpi']==['ri-admin-acp'] for x in aes))
        configs=[x for x in calls if x[2].get('m2m:cnt',{}).get('rn')=='config']
        self.assertEqual([(x[0].replace(p.BASE,''), x[2]['m2m:cnt']['acpi']) for x in configs], [('/sensor01',['ri-acp-sensor01']), ('/sensor02b',['ri-acp-sensor02b'])])
        self.assertEqual({x[1]['headers']['X-M2M-Origin'] for x in configs}, {'Cadmin'})
        own=next(x[2]['m2m:acp'] for x in calls if x[2].get('m2m:acp',{}).get('rn')=='acp-sensor01')
        self.assertEqual([r['acop'] for r in own['pv']['acr'] if 'Csensor01' in r['acor']], [2])
        self.assertFalse([r for r in own['pv']['acr'] if {'Cdashboard','Cbridge','Csensor02b'} & set(r['acor'])])
        self.assertNotIn('Csensor01', str(own['pvs']))
        containers=[x for x in calls if x[2].get('m2m:cnt',{}).get('rn')=='telemetry']
        self.assertEqual(len(containers), 3)
        self.assertTrue(all(x[2]['m2m:cnt']['acpi']==['ri-telemetry-acp'] for x in containers))
        self.assertTrue(all(x[2]['m2m:cnt']['lbl']==['telemetry','greenhouse'] for x in containers))
        groups=[x for x in calls if 'm2m:grp' in x[2]]
        self.assertEqual(len(groups), 1)
        self.assertEqual(groups[0][2]['m2m:grp']['rn'], 'grpLatest')
        self.assertEqual(groups[0][2]['m2m:grp']['mt'], 0)
        self.assertEqual(groups[0][2]['m2m:grp']['acpi'], ['ri-telemetry-acp'])
        self.assertEqual(groups[0][2]['m2m:grp']['mid'], ['Mobius/sensor01/telemetry/la','Mobius/sensor02b/telemetry/la'])
        rules=calls[1][2]['m2m:acp']['pv']['acr']
        self.assertIn({'acor':['Cbridge'],'acop':1},rules)
        self.assertIn({'acor':['Cdashboard'],'acop':34},rules)
        subs=[(url.replace(p.BASE,''), kw, body['m2m:sub']) for url,kw,body in calls if 'm2m:sub' in body]
        self.assertEqual([(url, body['rn'], body['enc']['net'], body['nu']) for url,_,body in subs], [
            ('/telemetry-acp', 'acp-change-sub', [1,2,3,4], ['http://127.0.0.1:1880/onem2m/notify']),
            ('/admin-acp', 'acp-change-sub', [1,2,3,4], ['http://127.0.0.1:1880/onem2m/notify']),
            ('/acp-sensor01', 'acp-change-sub', [1,2,3,4], ['http://127.0.0.1:1880/onem2m/notify']),
            ('/acp-sensor02b', 'acp-change-sub', [1,2,3,4], ['http://127.0.0.1:1880/onem2m/notify']),
            ('/sensor01/telemetry', 'telemetry-rate-sub', [3], ['http://127.0.0.1:1880/onem2m/telemetry']),
            ('/sensor02b/telemetry', 'telemetry-rate-sub', [3], ['http://127.0.0.1:1880/onem2m/telemetry'])])
        for _,kw,body in subs:
            self.assertEqual(kw['headers']['Content-Type'], 'application/json;ty=23')
            self.assertEqual(body['nct'], 1)

    def test_baseline_transition_requires_opt_in(self):
        def run(allow):
            attached = {}
            labels = {}
            calls = []
            def request(method, url, **kw):
                calls.append((method, url, kw))
                if method == 'POST':
                    body = kw['json']; kind = next(iter(body)); obj = dict(body[kind])
                    if kind == 'm2m:acp':
                        obj['ri'] = 'ri-' + obj['rn']
                        return Response({kind:obj})
                    return Response({}, 4105)
                if method == 'PUT':
                    kind = next(iter(kw['json']))
                    if 'acpi' in kw['json'][kind]: attached[url] = kw['json'][kind]['acpi']
                    if 'lbl' in kw['json'][kind]: labels[url] = kw['json'][kind]['lbl']
                    return Response({}, 2004)
                name = url.rsplit('/', 1)[-1]
                if name.endswith('-sub'):
                    sent = next(k['json'] for m, u, k in calls if m == 'POST' and u+'/'+k['json'].get('m2m:sub', {}).get('rn', '') == url)
                    return Response(sent, 2000)
                kind = 'm2m:cnt' if name in ('telemetry','config') else 'm2m:grp' if name == 'grpLatest' else 'm2m:ae'
                obj = {'acpi': attached.get(url, [])}
                if kind == 'm2m:ae': obj['aei'] = 'C' + name
                if kind == 'm2m:cnt' and url in labels: obj['lbl'] = labels[url]
                return Response({kind:obj}, 2000)
            with tempfile.TemporaryDirectory() as d:
                secret=Path(d)/'secret'; secret.write_text(json.dumps({'superUser':'secret-admin'}))
                with patch.object(p,'SECRET',secret), patch.object(p.requests.Session,'request',side_effect=request), patch.object(p.Path,'mkdir'), patch.object(p.Path,'write_text'):
                    if allow: p.main(['--apply-to-baseline'])
                    else:
                        with self.assertRaisesRegex(RuntimeError, 'ACP drift'): p.main([])
            return calls
        self.assertFalse(any(method == 'PUT' for method, _, _ in run(False)))
        puts = [(url, kw['json']) for method, url, kw in run(True) if method == 'PUT']
        self.assertEqual(len(puts), 11)
        for url, body in puts:
            kind = next(iter(body))
            own = 'ri-acp-' + url.split('/')[-2]
            expected = own if url.endswith('/config') else 'ri-telemetry-acp' if (url.endswith('/telemetry') or url.endswith('/grpLatest')) else 'ri-admin-acp'
            self.assertEqual(body[kind]['acpi'], [expected])
            if kind == 'm2m:cnt':
                self.assertEqual(body[kind]['lbl'], [url.rsplit('/', 1)[-1], 'greenhouse'])

    def test_drift_rejected(self):
        for drift in ('rules','identity','acpi','nu'):
            with self.subTest(drift=drift), self.assertRaises(RuntimeError): self.exercise(drift)

if __name__=='__main__': unittest.main()

