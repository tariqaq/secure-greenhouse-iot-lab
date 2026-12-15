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
            body=kw['json']; key=next(iter(body)); resource=dict(body[key])
            if key=='m2m:acp':
                resource['ri']='ri-'+resource['rn']
                if drift == 'rules' and resource['rn']=='admin-acp': resource['pv']={'acr':[]}
            if key=='m2m:ae':
                resource['aei']=kw['headers']['X-M2M-Origin']
                if drift == 'identity': resource['aei']='Cwrong'
                if drift == 'acpi': resource['acpi']=['wrong']
            calls.append((url,kw,body))
            return Response({key:resource})
        with tempfile.TemporaryDirectory() as d:
            secret=Path(d)/'secret'; secret.write_text(json.dumps({'superUser':'secret-admin'}))
            with patch.object(p,'SECRET',secret), patch.object(p.requests.Session,'request',side_effect=request), patch.object(p.Path,'mkdir'), patch.object(p.Path,'write_text'):
                p.main([])
        return calls
    def test_origins_and_scoped_acps(self):
        calls=self.exercise()
        aes=[x for x in calls if 'm2m:ae' in x[2]]
        self.assertEqual([x[1]['headers']['X-M2M-Origin'] for x in aes],['Csensor01','Csensor02','Cbridge','Cdashboard'])
        self.assertTrue(all(x[2]['m2m:ae']['acpi']==['ri-admin-acp'] for x in aes))
        containers=[x for x in calls if 'm2m:cnt' in x[2]]
        self.assertTrue(all(x[2]['m2m:cnt']['acpi']==['ri-telemetry-acp'] for x in containers))
        rules=calls[1][2]['m2m:acp']['pv']['acr']
        self.assertIn({'acor':['Cbridge'],'acop':1},rules)
        self.assertIn({'acor':['Cdashboard'],'acop':34},rules)
    def test_drift_rejected(self):
        for drift in ('rules','identity','acpi'):
            with self.subTest(drift=drift), self.assertRaises(RuntimeError): self.exercise(drift)

if __name__=='__main__': unittest.main()

