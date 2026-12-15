import importlib.util
import unittest
spec = importlib.util.spec_from_file_location('ship', 'src/logshipper.py')
ship = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ship)
class ParserTests(unittest.TestCase):
    def test_events(self):
        for line, kind, source in [('Denied PUBLISH from sensor02', 'acl_denied', 'sensor02'), ('OpenSSL Error: bad certificate from 192.168.56.10:1234', 'tls_failure', '192.168.56.10'), ('New client connected from 192.168.56.2:1234 as sensor01', 'tls_connect', '192.168.56.2')]:
            event = ship.parse_event(line)
            self.assertEqual((event['type'], event['source'], event['layer']), (kind, source, 'broker'))
            self.assertEqual(event['message'], line)
        self.assertIsNone(ship.parse_event('unrelated'))
if __name__ == '__main__': unittest.main()
