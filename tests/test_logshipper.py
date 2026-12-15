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
        for line, kind, source in [
            ('Dec 15 10:00:01 ubuntu sshd[123]: Failed password for invalid user admin from 192.168.56.1 port 54321 ssh2', 'ssh_auth_failure', '192.168.56.1'),
            ('2026-12-15 10:00:05,123 fail2ban.actions [456]: NOTICE [sshd] Ban 192.168.56.1', 'fail2ban_ban', '192.168.56.1'),
            ('2026-12-15 10:10:05,123 fail2ban.actions [456]: NOTICE [sshd] Unban 192.168.56.1', 'fail2ban_unban', '192.168.56.1'),
        ]:
            event = ship.parse_event(line)
            self.assertEqual((event['type'], event['source'], event['layer']), (kind, source, 'host'))
        self.assertIsNone(ship.parse_event('unrelated'))
if __name__ == '__main__': unittest.main()
