from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest import mock

from src.control_panel import archive, events

START = datetime(2026, 12, 25, 12, 0, tzinfo=timezone.utc)
TOPIC = "secmon/greenhouse/events"


class ArchiveTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.folder = Path(temporary.name)
        self.now = START

    def open(self):
        """A new object, as after a restart of the panel."""
        return archive.Archive(self.folder, lambda: self.now)

    def fill(self, log, *texts):
        for text in texts:
            log.add(TOPIC, text.encode())

    def path(self, days=0):
        return self.folder / f"{(START + timedelta(days=days)).date()}.jsonl"

    def records(self, days=0):
        return [archive.parse(line) for line in self.path(days).read_bytes().split(b"\n")[:-1]]

    def check(self, ok, text):
        result = archive.verify(self.folder)
        self.assertEqual(result[0], ok, result[1])
        self.assertIn(text, result[1])

    def test_one_line_for_each_message_chained_across_restart_and_day(self):
        self.fill(self.open(), "a", "b")
        self.fill(self.open(), "c")
        self.now += timedelta(days=1)
        self.fill(self.open(), "d")
        first = self.records()
        self.assertEqual([r["payload"] for r in first], ["a", "b", "c"])
        self.assertEqual((first[0]["topic"], first[0]["prev"]), (TOPIC, archive.FIRST))
        self.assertEqual(self.records(1)[0]["prev"], archive.digest(self.path().read_bytes().split(b"\n")[2]))
        self.check(True, "OK: 4 lines in 2 files")

    def test_refusals_failures_and_alerts_of_the_panel(self):
        self.fill(self.open(), "old")
        hub = events.EventHub()
        hub.sink = self.open().add_event
        for stage, verdict in (("platform", "denied"), ("platform", "accepted"), ("bridge", "failed"),
                               ("bridge", "denied"), ("bridge", "accepted"), ("alert", "alert"),
                               ("broker", "denied"), ("host", "denied")):
            hub.emit(events.event(stage, verdict, "x", "external", "r"))
        kept = [(r["topic"], json.loads(r["payload"])["verdict"]) for r in self.records()[1:]]
        self.assertEqual(kept, [("panel/platform", "denied"), ("panel/bridge", "failed"),
                                ("panel/bridge", "denied"), ("panel/alert", "alert")])
        self.check(True, "OK: 5 lines")

    def test_two_threads_keep_one_chain(self):
        log = self.open()
        write = log._write

        def slow(line):
            threading.Event().wait(0.005)
            write(line)

        log._write = slow
        threads = [threading.Thread(target=self.fill, args=(log, "a", "b", "c")) for _ in range(4)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.check(True, "OK: 12 lines")

    def test_changed_and_removed_lines_are_named(self):
        self.fill(self.open(), "a", "b", "c")
        data = self.path().read_bytes()
        self.path().write_bytes(data.replace(b'"payload": "b"', b'"payload": "x"'))
        self.check(False, f"{self.path().name} line 3")
        lines = data.split(b"\n")
        self.path().write_bytes(b"\n".join([lines[0]] + lines[2:]))
        self.check(False, f"{self.path().name} line 2")
        self.path().write_bytes(data.replace(lines[1], b"garbage"))
        self.check(False, f"{self.path().name} line 2")

    def test_cut_line_stays_as_a_marked_gap(self):
        for tail in (lambda line: line[:20], lambda line: line[:-5], lambda line: b"\0" * 40):
            self.path().unlink(missing_ok=True)
            self.fill(self.open(), "a", "b")
            lines = self.path().read_bytes().split(b"\n")
            self.path().write_bytes(lines[0] + b"\n" + tail(lines[1]))
            self.check(True, "last line incomplete")
            self.fill(self.open(), "c")
            written = self.path().read_bytes().split(b"\n")
            self.assertEqual(written[1], tail(lines[1]))
            self.assertEqual(archive.parse(written[2])["gap"], archive.LINE_CUT)
            self.check(True, "OK: 4 lines")

    def test_line_without_its_newline_is_complete(self):
        self.fill(self.open(), "a")
        self.path().write_bytes(self.path().read_bytes()[:-1])
        self.fill(self.open(), "b")
        self.assertEqual([r["payload"] for r in self.records()], ["a", "b"])
        self.check(True, "OK: 2 lines")

    def test_cut_line_found_on_the_next_day(self):
        self.fill(self.open(), "a")
        self.path().write_bytes(self.path().read_bytes() + b'{"pre')
        self.now += timedelta(days=1)
        self.fill(self.open(), "b")
        self.assertEqual(self.records()[-1]["gap"], archive.LINE_CUT)
        self.check(True, "OK: 4 lines in 2 files")

    def test_daily_limit_leaves_one_marker(self):
        with mock.patch.object(archive, "MAX_DAY_BYTES", 600):
            log = self.open()
            self.fill(log, *["x" * 50] * 10)
            self.fill(self.open(), "y")
            records = self.records()
            self.assertEqual([r.get("gap") for r in records].count(archive.DAY_FULL), 1)
            self.assertEqual(records[-1]["gap"], archive.DAY_FULL)
            self.now += timedelta(days=1)
            self.fill(log, "next day")
        self.assertEqual(self.records(1)[0]["payload"], "next day")
        self.check(True, "OK")

    def test_refused_requests_cannot_fill_the_day(self):
        with mock.patch.object(archive, "MAX_DAY_BYTES", 4000):
            log = self.open()
            for number in range(40):
                log.add_event(events.event("platform", "denied", "192.168.56.1", "external", "No certificate", f"GET /{number}"))
            self.fill(log, "still kept")
        records = self.records()
        self.assertEqual([r.get("gap") for r in records].count(archive.PANEL_FULL), 1)
        self.assertEqual(records[-1]["payload"], "still kept")
        self.check(True, "OK")

    def test_retention_keeps_the_chain_valid(self):
        log = self.open()
        for day in (0, 1, 31):
            self.now = START + timedelta(days=day)
            self.fill(log, str(day))
        self.assertFalse(self.path().exists())
        self.assertTrue(self.path(1).exists())
        self.check(True, "OK: 2 lines in 2 files")

    def test_clock_set_back_keeps_the_order(self):
        self.fill(self.open(), "a")
        self.now -= timedelta(days=1)
        self.fill(self.open(), "b")
        self.assertEqual([r["payload"] for r in self.records()], ["a", "b"])
        self.check(True, "OK")

    def test_write_error_does_not_reach_the_caller(self):
        log = self.open()
        with mock.patch.object(archive, "open", side_effect=OSError, create=True), mock.patch("builtins.print") as warn:
            self.fill(log, "lost", "lost")
        warn.assert_called_once()
        self.fill(log, "kept")
        self.assertEqual([r["payload"] for r in self.records()], ["kept"])

    def test_command_prints_one_line(self):
        script = Path(archive.__file__)
        done = subprocess.run([sys.executable, str(script)], capture_output=True, text=True)
        self.assertEqual(done.returncode, 1)
        with mock.patch.object(archive, "FOLDER", self.folder), mock.patch("sys.argv", ["archive.py", "verify"]), \
             mock.patch.object(archive, "verify", return_value=(True, "OK")), mock.patch("builtins.print") as out, \
             self.assertRaises(SystemExit) as exit_:
            archive.main()
        self.assertEqual(exit_.exception.code, 0)
        out.assert_called_once_with("OK")


if __name__ == "__main__":
    unittest.main()
