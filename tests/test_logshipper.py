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

    def test_admin_commands(self):
        prefix = 'labadmin : PWD=/home/labadmin ; USER=root ; COMMAND='
        for line, user in [(prefix + '/usr/bin/x', 'labadmin'),
                           ('  secadmin : TTY=pts/0 ; PWD=/root ; USER=root ; COMMAND=/usr/bin/grep "failed password" /var/log/auth.log', 'secadmin')]:
            event = ship.parse_event(line, layer='host')
            self.assertEqual((event['type'], event['identity'], event['source']), ('admin_command', user, user))
        for command in ship.LAB_COMMANDS:
            self.assertIsNone(ship.parse_event(prefix + command))
        event = ship.parse_event(prefix + '/usr/bin/x ' + 'a' * 5000)
        self.assertEqual(len(event['message']), len(prefix) + 300)
        self.assertLessEqual(len(event['detail']), 300)

    def test_disk_usage(self):
        monitor = ship.DiskMonitor()
        steps = [(79, 0, False), (80, 60, True), (85, 120, False), (90, 180, True), (91, 240, False),
                 (91, 3780, True), (50, 3840, False), (81, 3900, True)]
        for percent, now, due in steps:
            self.assertEqual(monitor.due(percent, now), due, (percent, now))
        self.assertEqual([ship.disk_event(p, 'greenhouse')['severity'] for p in (80, 90)], ['warning', 'critical'])
        self.assertTrue(0 <= ship.disk_percent('.') <= 100)
if __name__ == '__main__': unittest.main()
