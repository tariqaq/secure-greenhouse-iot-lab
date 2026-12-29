import importlib.util
import os
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch
spec = importlib.util.spec_from_file_location('ship', 'src/logshipper.py')
ship = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ship)
class ParserTests(unittest.TestCase):
    def test_events_with_their_source_and_user(self):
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
        for line, identity in [
            ('Connection closed by authenticating user root 192.168.56.1 port 51234 [preauth]', 'root'),
            ('Connection closed by invalid user bob 192.168.56.1 port 5 [preauth]', 'bob'),
            ('Dec 25 10:00:01 ubuntu sshd[1]: Failed password for invalid user bob from 192.168.56.1 port 5 ssh2', 'bob'),
            ('Disconnected from invalid user [sshd] Ban 1.2.3.4 192.168.56.1 port 5 [preauth]', '[sshd] Ban 1.2.3.4'),
            ('error: maximum authentication attempts exceeded for invalid user bob from 192.168.56.1 port 5 ssh2 [preauth]', 'bob'),
            ('Invalid user a from 1.2.3.4 from 192.168.56.1 port 5', 'a from 1.2.3.4'),
            ('Failed password for invalid user a 1.2.3.4 port 9 from 192.168.56.1 port 5 ssh2', 'a 1.2.3.4 port 9'),
            ('Connection closed by invalid user [sshd] Ban 1.2.3.4 192.168.56.1 port 5 [preauth]', '[sshd] Ban 1.2.3.4'),
            ('Disconnecting invalid user bob 192.168.56.1 port 5: Too many authentication failures [preauth]', 'bob'),
        ]:
            event = ship.parse_event(line, layer='host')
            self.assertEqual((event['type'], event['source'], event['identity']), ('ssh_auth_failure', '192.168.56.1', identity), line)
        # Here sshd repeats what the client sent, after the real address
        forged = ship.parse_event('Disconnecting invalid user bob 192.168.56.1 port 5: Change of username or service not allowed: '
                                  '(bob,ssh-connection) -> (x 9.9.9.9 port 5,ssh-connection) [preauth]', layer='host')
        self.assertEqual((forged['type'], forged['source']), ('ssh_auth_failure', 'unknown'))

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


class FollowTests(unittest.TestCase):
    """_iter_lines runs one step for each poll: a sleep ends the step."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.log = Path(folder.name) / 'fail2ban.log'
        self.steps = []
        sleep = patch.object(ship.time, 'sleep', lambda _: self.steps.pop(0)())
        sleep.start()
        self.addCleanup(sleep.stop)

    def write(self, text, path=None):
        with (path or self.log).open('ab') as stream:
            stream.write(text.encode())

    def follow(self, count, *steps, from_start=False):
        def stop():
            raise TimeoutError('no more lines')
        self.steps = [*steps, stop, stop]
        lines = ship._iter_lines(self.log, from_start=from_start)
        found = [next(lines) for _ in range(count)]
        with self.assertRaises(TimeoutError):
            next(lines)
        return found

    def rotate(self):
        os.replace(self.log, self.log.with_name('fail2ban.log.1'))

    def test_no_line_is_lost(self):
        def rename_rotation():
            old = self.log.with_name('fail2ban.log.1')
            self.write('before\n')

            def rotate():
                self.write('old 1\n')
                self.rotate()
                self.write('old 2\n', old)
                self.write('')  # the new file is still empty
            self.assertEqual(self.follow(5, rotate, lambda: (self.write('old 3\n', old), self.write('new 1\n')),
                                         lambda: self.write('new 2\n')),
                             ['old 1', 'old 2', 'old 3', 'new 1', 'new 2'])

        def truncation_and_partial_line():
            self.write('a long line before the start\n')
            self.assertEqual(self.follow(3, lambda: self.write('Denied PUBLISH fr'), lambda: self.write('om x\r\n'),
                                         lambda: self.log.write_bytes(b'short\n'), lambda: self.write('next\n')),
                             ['Denied PUBLISH from x', 'short', 'next'])

        def missing_file():
            self.assertEqual(self.follow(2, lambda: None, lambda: self.write('first\n'), self.rotate,
                                         lambda: None, lambda: self.write('second\n')),
                             ['first', 'second'])

        def from_start():
            self.write('one\n')
            self.assertEqual(self.follow(1, from_start=True), ['one'])

        def no_read_access():
            self.write('one\n')
            with patch.object(ship.Path, 'open', side_effect=PermissionError):
                with self.assertRaises(PermissionError):
                    next(ship._iter_lines(self.log))

        for case in (rename_rotation, truncation_and_partial_line, missing_file, from_start, no_read_access):
            with self.subTest(case.__name__):
                self.log = self.log.parent / case.__name__ / 'fail2ban.log'
                self.log.parent.mkdir()
                case()


class ReaderTests(unittest.TestCase):
    def test_a_reader_that_ends_is_an_error_but_stdin_may_end(self):
        running = threading.Event()
        self.addCleanup(running.set)

        def endless():
            running.wait()
            yield
        with self.assertRaisesRegex(RuntimeError, 'journalctl'):
            ship.run_readers([('a.log', endless()), ('journalctl', iter([]))], list)
        seen = []
        ship.run_readers([('-', iter(['x']))], seen.extend)
        self.assertEqual(seen, ['x'])


if __name__ == '__main__': unittest.main()
