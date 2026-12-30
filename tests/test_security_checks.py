"""Offline unit tests for the bounded, host-only Control Panel security checks backend."""

import http.client
import json
from pathlib import Path
import ssl
import tempfile
import threading
import time
import unittest
from unittest import mock

import requests

from src import logshipper
from src.control_panel import events, security_checks, server


def fake_https(**get):
    """Replace the HTTPS session of the checks; get configures session.get."""
    session = mock.MagicMock()
    session.__enter__.return_value = session
    session.get.configure_mock(**get)
    return mock.patch.object(security_checks.keystore, "https_session", return_value=session)


def wait_idle(runner):
    deadline = time.monotonic() + 2
    while runner.status()["running"] is not None and time.monotonic() < deadline:
        time.sleep(0.001)


def passing(order=None):
    return {cid: (lambda c=cid: (order is not None and order.append(c)) or (True, f"blocked: {c}"))
            for cid in security_checks.CHECK_IDS}


class SecurityCheckRunnerTests(unittest.TestCase):
    def test_catalog_has_no_ssh_check_and_unknown_is_refused(self):
        self.assertEqual([item["id"] for item in security_checks.list_checks()], list(security_checks.CHECK_IDS))
        self.assertFalse([cid for cid in security_checks.CHECK_IDS if "ssh" in cid])
        code, body = make_runner().start("ssh-login-test")
        self.assertEqual((code, body["ok"]), (400, False))
        self.assertIn("Unknown check", body["error"])

    def test_throwaway_untrusted_cert_is_generated(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            cert_path, key_path = security_checks._make_throwaway_client_cert(Path(tmpdir))
            self.assertIn(b"BEGIN CERTIFICATE", Path(cert_path).read_bytes())
            self.assertIn(b"BEGIN PRIVATE KEY", Path(key_path).read_bytes())

    def test_all_runs_every_check_in_order_with_pauses(self):
        order, sleeps = [], []
        runner = security_checks.SecurityCheckRunner(sequence_pause=2.2, sleep_fn=sleeps.append, runners=passing(order))
        self.assertEqual(runner.start("all"), (202, {"ok": True, "id": "all"}))
        wait_idle(runner)
        self.assertEqual(order, list(security_checks.CHECK_IDS))
        self.assertEqual(sleeps, [2.2] * (len(order) - 1))
        last = runner.status()["last"]
        self.assertEqual((last["id"], last["ok"], last["summary"], len(last["steps"])), ("all", True, "10/10 passed", 10))

        runner._runners["ufw-probe"] = lambda: (False, "not blocked: port 7579 open")
        runner._execute("all")
        last = runner.status()["last"]
        self.assertFalse(last["ok"])
        self.assertEqual((last["passed"], last["total"], last["summary"]), (9, 10, "9/10 passed"))
        self.assertEqual(last["error"], "9/10 passed, failed: Port 7579 Probe")

    def test_only_a_true_tuple_passes_and_errors_hide_secrets(self):
        for result in ("connected", None, (1, "x"), ("yes", "x")):
            with self.subTest(result=result):
                runner = make_runner(runners={"no-cert": lambda r=result: r})
                runner._execute("no-cert")
                self.assertFalse(runner.status()["last"]["ok"])

        def failing_runner():
            raise RuntimeError("-----BEGIN PRIVATE KEY----- supersecretkey")

        runner = make_runner(runners={"no-cert": failing_runner})
        runner._execute("no-cert")
        last = runner.status()["last"]
        self.assertFalse(last["ok"])
        self.assertNotIn("PRIVATE KEY", json.dumps(last))
        self.assertNotIn("supersecretkey", json.dumps(last))
        self.assertEqual((last["summary"], last["error"]), ("error (RuntimeError)",) * 2)


def make_runner(**kwargs):
    kwargs.setdefault("event_timeout", 0.01)
    kwargs.setdefault("sequence_pause", 0)
    kwargs.setdefault("pki_dir", "no-pki")  # not the keys of this laptop
    return security_checks.SecurityCheckRunner(sleep_fn=lambda _: None, **kwargs)


def denied(reason, source="unknown", detail="", stage="broker"):
    return events.event(stage, "denied", source, "external", reason, detail)


def alert(rule, source):
    return events.event("alert", "alert", source, "external", rule)


ACL = denied("ACL denied", "sensor01", "greenhouse/sensor02b/telemetry")


def response(status, rsc=""):
    return mock.Mock(status_code=status, headers={"X-M2M-RSC": rsc} if rsc else {})


class CheckVerdictTests(unittest.TestCase):
    def run_check(self, check_id, state="refused", emit=(), runner=None):
        """One check with a fake MQTT client that makes the hub receive `emit`."""
        hub = events.EventHub()
        runner = runner or make_runner(hub=hub)

        def mqtt_action(client_id, **kwargs):
            for item in emit:
                item, count = item if isinstance(item, tuple) else (item, 1)
                if callable(item):
                    item = item(client_id)
                runner.hub.emit(item, count)
            return state

        runner._mqtt_action = mqtt_action
        return runner._run_one(check_id)

    def test_certificate_check_needs_refusal_and_a_new_broker_event(self):
        event = denied("No certificate")
        self.assertEqual(self.run_check("no-cert", emit=[event]), (True, "blocked: No certificate"))
        self.assertFalse(self.run_check("no-cert")[0])
        self.assertEqual(self.run_check("no-cert", "connected", [event]),
                         (False, "not blocked: client connected"))
        self.assertEqual(self.run_check("no-cert", "unreachable", [event]),
                         (False, "not confirmed: broker unreachable"))
        self.assertFalse(self.run_check("no-cert", emit=[denied("TLS failed")])[0])
        self.assertTrue(self.run_check("untrusted-ca", emit=[denied("Unknown CA")])[0])
        passed, detail = self.run_check("no-cert", runner=make_runner())  # no hub
        self.assertEqual((passed, detail.split(":")[0]), (False, "not confirmed"))

        hub = events.EventHub()
        hub.emit(event)  # from before the check
        self.assertFalse(self.run_check("no-cert", runner=make_runner(hub=hub))[0])

        # An unrelated event does not end the wait: the refusal arrives on the second look
        hub = events.EventHub()
        after, looks = hub.after, []

        def late(*args):
            looks.append(1)
            if len(looks) == 2:
                hub.emit(event)
            return after(*args)

        unrelated = events.event("broker", "accepted", "sensor01", "sensor01")
        with mock.patch.object(hub, "after", late):
            self.assertTrue(self.run_check("no-cert", emit=[unrelated], runner=make_runner(hub=hub, event_timeout=2))[0])

    def test_publish_checks_need_their_event(self):
        cases = {
            "acl-mismatch": (ACL, "blocked: ACL denied"),
            "invalid-json": (denied("Invalid reading", "sensor01", "missing required fields", "bridge"),
                             "blocked: Invalid reading"),
            "implausible": (alert("implausible-value", "sensor01"), "detected: implausible-value"),
        }
        for check_id, (event, detail) in cases.items():
            with self.subTest(check_id):
                self.assertEqual(self.run_check(check_id, "connected", [event]), (True, detail))
                self.assertFalse(self.run_check(check_id, "connected")[0])
                self.assertFalse(self.run_check(check_id, "unreachable", [event])[0])

    def test_the_simulator_certificate_is_used_when_it_exists(self):
        with tempfile.TemporaryDirectory() as folder:
            self.assertEqual(security_checks.sensor_cert_name(folder), "sensor01")
            for ext in ("crt", "key"):
                (Path(folder) / f"sensor01-sim.{ext}").write_text("x")
            event = denied("ACL denied", "sensor01-sim", "greenhouse/sensor02b/telemetry")
            runner = make_runner(hub=events.EventHub(), pki_dir=folder)
            self.assertTrue(self.run_check("acl-mismatch", "connected", [event], runner)[0])

    def test_rate_burst_needs_all_denials_and_its_own_alert(self):
        own = lambda client_id: alert("brute-force", client_id)
        self.assertEqual(self.run_check("rate-burst", "connected", [(ACL, 25), own]),
                         (True, "blocked: 25 of 25, brute-force alert"))
        self.assertEqual(self.run_check("rate-burst", "connected", [(ACL, 24), own]),
                         (False, "not confirmed: 24 of 25, brute-force alert"))
        self.assertFalse(self.run_check("rate-burst", "connected", [(ACL, 25)])[0])
        old = alert("brute-force", "chk-burst-zzzz")
        self.assertFalse(self.run_check("rate-burst", "connected", [(ACL, 25), old])[0])

        # The client id is new each run and is the source of the alert
        ids = []
        runner = make_runner()
        runner._mqtt_action = lambda client_id, **kwargs: ids.append(client_id) or "connected"
        for _ in range(3):
            runner._run_one("rate-burst")
        self.assertGreater(len(set(ids)), 1)
        for client_id in ids:
            self.assertRegex(client_id, r"^chk-burst-[0-9a-f]{4}$")
        line = f"1: Denied PUBLISH from {ids[0]} (d0, q1, r0, m1, 'greenhouse/sensor02b/telemetry', ... (7 bytes))"
        self.assertEqual(logshipper.parse_event(line)["source"], ids[0])

    def test_http_checks_are_decided_by_the_response(self):
        cases = [
            ("acp-denied", response(403, "4103"), True),
            ("acp-denied", response(403), False),
            ("acp-denied", response(200, "2000"), False),
            ("acp-denied", response(404, "4004"), False),
            ("origin-mismatch", response(403), True),
            ("origin-mismatch", response(403, "4103"), False),
            ("origin-mismatch", response(200), False),
        ]
        for check_id, resp, expected in cases:
            with self.subTest(check_id=check_id, status=resp.status_code, headers=resp.headers):
                with fake_https(return_value=resp):
                    self.assertIs(make_runner()._run_one(check_id)[0], expected)
        with fake_https(side_effect=requests.ConnectionError("secret")):
            self.assertEqual(make_runner()._run_one("acp-denied"), (False, "not confirmed: ConnectionError"))

    def test_revoked_cert_needs_both_halves(self):
        event = denied("Certificate revoked")
        for state, resp, expected in (("refused", response(400), True), ("refused", response(200), False),
                                      ("refused", response(400, "4000"), False),
                                      ("connected", response(400), False),
                                      ("unreachable", response(400), False)):
            with self.subTest(state=state, status=resp.status_code):
                with fake_https(return_value=resp):
                    passed, detail = self.run_check("revoked-cert", state, [event])
                self.assertIs(passed, expected)
                self.assertIn("MQTT ", detail)
                self.assertIn("HTTPS ", detail)

    def test_ufw_probe(self):
        cases = [
            ([None], False, "not blocked: port 7579 open"),
            ([ConnectionRefusedError()], False, "not blocked: port 7579 refused, not filtered"),
            ([TimeoutError(), None], True, "blocked: port 7579 timed out"),
            ([TimeoutError(), TimeoutError()], False, "not confirmed: VM unreachable"),
        ]
        for outcomes, passed, detail in cases:
            with self.subTest(detail=detail), mock.patch.object(security_checks.socket, "socket") as sock:
                sock.return_value.connect.side_effect = outcomes
                self.assertEqual(make_runner()._run_one("ufw-probe"), (passed, detail))

    def test_no_runner_sends_anything_but_get(self):
        runner = make_runner(event_timeout=0)
        runner._mqtt_action = lambda *args, **kwargs: "refused"
        with fake_https(return_value=response(403)) as factory, \
                mock.patch.object(security_checks.socket, "socket"):
            for check_id in security_checks.CHECK_IDS:
                runner._run_one(check_id)
        calls = [name for name, _, _ in factory.return_value.method_calls]
        self.assertEqual(calls, ["get"] * 3)

class MqttActionTests(unittest.TestCase):
    def action(self, connect_error=None, connected=False):
        with mock.patch("paho.mqtt.client.Client") as factory:
            client = factory.return_value
            client.connect.side_effect = connect_error
            client.is_connected.return_value = connected
            state = make_runner()._mqtt_action("chk-x", publishes=[("t", "p")])
        return state, client.publish.call_count

    def test_states(self):
        self.assertEqual(self.action(ssl.SSLError()), ("refused", 0))
        self.assertEqual(self.action(ConnectionResetError()), ("refused", 0))
        self.assertEqual(self.action(ConnectionAbortedError()), ("refused", 0))
        self.assertEqual(self.action(ConnectionRefusedError()), ("unreachable", 0))
        self.assertEqual(self.action(TimeoutError()), ("unreachable", 0))
        self.assertEqual(self.action(OSError()), ("unreachable", 0))
        self.assertEqual(self.action(), ("refused", 0))
        self.assertEqual(self.action(connected=True), ("connected", 1))


class SecurityCheckEndpointTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.panel = server.PanelServer(("127.0.0.1", 0), server.ControlPanelHandler)
        threading.Thread(target=cls.panel.serve_forever, args=(0.01,), daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.panel.shutdown()
        cls.panel.server_close()

    def setUp(self):
        self.runner = make_runner(runners=passing())
        patch = mock.patch.object(server, "CHECKS", self.runner)
        patch.start()
        self.addCleanup(patch.stop)

    def _request(self, method, path, body=None, headers=None):
        conn = http.client.HTTPConnection(*self.panel.server_address, timeout=5)
        try:
            hdrs = dict(headers or {})
            payload = None
            if body is not None:
                payload = json.dumps(body).encode("utf-8")
                hdrs["Content-Type"] = "application/json"
            conn.request(method, path, body=payload, headers=hdrs)
            resp = conn.getresponse()
            data = json.loads(resp.read().decode("utf-8"))
            return resp.status, data
        finally:
            conn.close()

    def test_get_checks_and_refuse_a_foreign_origin(self):
        status, data = self._request("GET", "/api/checks")
        self.assertEqual((status, data["running"], data["last"]), (200, None, None))
        self.assertEqual(len(data["checks"]), len(security_checks.CHECK_IDS))

        status, state = self._request("GET", "/api/state")
        self.assertEqual((status, state["check_running"]), (200, None))
        self.assertIn("last_check", state)

        status, data = self._request("POST", "/api/check", {"id": "no-cert"}, {"Origin": "http://evil.example"})
        self.assertEqual((status, data["ok"]), (403, False))
        self.assertIsNone(self.runner.status()["last"])

    def test_post_check_202_and_409_single_flight(self):
        gate = threading.Event()
        started = threading.Event()

        def blocking():
            started.set()
            gate.wait(timeout=5)
            return True, "blocked: done"

        self.runner._runners["ufw-probe"] = blocking
        self.assertEqual(self._request("POST", "/api/check", {"id": "ufw-probe"}),
                         (202, {"ok": True, "id": "ufw-probe"}))
        self.assertTrue(started.wait(timeout=2))

        status, data = self._request("POST", "/api/check", {"id": "no-cert"})
        self.assertEqual((status, data["ok"], data["running"]), (409, False, "ufw-probe"))

        gate.set()
        wait_idle(self.runner)
        _, state = self._request("GET", "/api/state")
        last = state["last_check"]
        self.assertIsNone(state["check_running"])
        self.assertEqual((last["id"], last["ok"], last["summary"], last["passed"], last["total"]),
                         ("ufw-probe", True, "blocked: done", 1, 1))
        self.assertNotIn("error", last)


if __name__ == "__main__":
    unittest.main()
