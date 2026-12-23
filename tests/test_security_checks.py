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


class SecurityCheckCatalogTests(unittest.TestCase):
    def test_catalog_has_all_expected_checks_and_no_ssh_check(self):
        catalog = security_checks.list_checks()
        ids = [item["id"] for item in catalog]
        expected = [
            "no-cert",
            "untrusted-ca",
            "revoked-cert",
            "acl-mismatch",
            "origin-mismatch",
            "acp-denied",
            "invalid-json",
            "implausible",
            "rate-burst",
            "ufw-probe",
        ]
        self.assertEqual(ids, expected)
        for item in catalog:
            self.assertIn(item["stage"], ("broker", "bridge", "platform", "host", "alert"))
            self.assertTrue(item["label"])
            self.assertTrue(item["group"])
            self.assertNotIn("ssh", item["id"].lower())

        # Mutating returned list does not mutate module catalog
        catalog[0]["label"] = "MUTATED"
        self.assertNotEqual(security_checks.list_checks()[0]["label"], "MUTATED")

    def test_throwaway_untrusted_cert_generation_and_cleanup(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            cert_path, key_path = security_checks._make_throwaway_client_cert(Path(tmpdir))
            self.assertTrue(Path(cert_path).exists())
            self.assertTrue(Path(key_path).exists())
            self.assertIn(b"BEGIN CERTIFICATE", Path(cert_path).read_bytes())
            self.assertIn(b"BEGIN PRIVATE KEY", Path(key_path).read_bytes())
        self.assertFalse(Path(cert_path).exists())
        self.assertFalse(Path(key_path).exists())


class SecurityCheckRunnerTests(unittest.TestCase):
    def test_unknown_check_returns_400(self):
        runner = security_checks.SecurityCheckRunner(sequence_pause=0, sleep_fn=lambda _: None)
        code, body = runner.start("ssh-login-test")
        self.assertEqual(code, 400)
        self.assertFalse(body["ok"])
        self.assertIn("Unknown check", body["error"])

    def test_single_flight_returns_409_while_running(self):
        gate = threading.Event()
        started = threading.Event()

        def slow_runner():
            started.set()
            gate.wait(timeout=5)
            return True, "blocked: No certificate"

        runner = security_checks.SecurityCheckRunner(
            sequence_pause=0,
            sleep_fn=lambda _: None,
            runners={"no-cert": slow_runner},
        )
        code1, body1 = runner.start("no-cert")
        self.assertEqual(code1, 202)
        self.assertEqual(body1, {"ok": True, "id": "no-cert"})
        self.assertTrue(started.wait(timeout=2))
        self.assertEqual(runner.status()["running"], "no-cert")

        code2, body2 = runner.start("acl-mismatch")
        self.assertEqual(code2, 409)
        self.assertFalse(body2["ok"])
        self.assertEqual(body2["running"], "no-cert")

        gate.set()
        deadline = time.monotonic() + 2
        while runner.status()["running"] is not None and time.monotonic() < deadline:
            time.sleep(0.01)
        st = runner.status()
        self.assertIsNone(st["running"])
        self.assertEqual(st["last"]["id"], "no-cert")
        self.assertTrue(st["last"]["ok"])
        self.assertEqual(st["last"]["summary"], "blocked: No certificate")
        self.assertEqual((st["last"]["passed"], st["last"]["total"]), (1, 1))
        self.assertNotIn("error", st["last"])

    def test_all_runs_all_checks_sequentially_with_pauses(self):
        order = []
        sleeps = []
        mocked = {
            cid: (lambda c=cid: (order.append(c) or (True, f"blocked: {c}")))
            for cid in security_checks.CHECK_IDS
        }
        runner = security_checks.SecurityCheckRunner(
            sequence_pause=2.2,
            sleep_fn=sleeps.append,
            runners=mocked,
        )
        code, body = runner.start("all")
        self.assertEqual(code, 202)
        self.assertEqual(body, {"ok": True, "id": "all"})

        deadline = time.monotonic() + 2
        while runner.status()["running"] is not None and time.monotonic() < deadline:
            time.sleep(0.01)

        self.assertEqual(order, list(security_checks.CHECK_IDS))
        self.assertEqual(len(sleeps), len(security_checks.CHECK_IDS) - 1)
        self.assertTrue(all(s == 2.2 for s in sleeps))
        last = runner.status()["last"]
        self.assertEqual(last["id"], "all")
        self.assertTrue(last["ok"])
        self.assertEqual(last["summary"], "10/10 passed")
        self.assertEqual(len(last["steps"]), len(security_checks.CHECK_IDS))

    def test_no_secret_leakage_on_exception(self):
        def failing_runner():
            raise RuntimeError("-----BEGIN PRIVATE KEY----- supersecretkey")

        runner = security_checks.SecurityCheckRunner(
            sequence_pause=0,
            sleep_fn=lambda _: None,
            runners={"no-cert": failing_runner},
        )
        code, _ = runner.start("no-cert")
        self.assertEqual(code, 202)
        deadline = time.monotonic() + 2
        while runner.status()["running"] is not None and time.monotonic() < deadline:
            time.sleep(0.01)
        last = runner.status()["last"]
        self.assertFalse(last["ok"])
        serialized = json.dumps(last)
        self.assertNotIn("PRIVATE KEY", serialized)
        self.assertNotIn("supersecretkey", serialized)
        self.assertEqual(last["summary"], "error (RuntimeError)")
        self.assertEqual(last["error"], "error (RuntimeError)")


def make_runner(**kwargs):
    kwargs.setdefault("event_timeout", 0.05)
    kwargs.setdefault("sequence_pause", 0)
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

    def test_certificate_check_needs_refusal_and_broker_event(self):
        event = denied("No certificate")
        self.assertEqual(self.run_check("no-cert", emit=[event]), (True, "blocked: No certificate"))
        self.assertFalse(self.run_check("no-cert")[0])
        self.assertEqual(self.run_check("no-cert", "connected", [event]),
                         (False, "not blocked: client connected"))
        self.assertEqual(self.run_check("no-cert", "unreachable", [event]),
                         (False, "not confirmed: broker unreachable"))
        self.assertFalse(self.run_check("no-cert", emit=[denied("TLS failed")])[0])
        self.assertTrue(self.run_check("untrusted-ca", emit=[denied("Unknown CA")])[0])

    def test_without_a_hub_nothing_is_confirmed(self):
        passed, detail = self.run_check("no-cert", runner=make_runner())
        self.assertFalse(passed)
        self.assertTrue(detail.startswith("not confirmed: "))

    def test_unrelated_events_do_not_end_the_wait(self):
        hub = events.EventHub()
        runner = make_runner(hub=hub, event_timeout=2)
        hub_events = [events.event("broker", "accepted", "sensor01", "sensor01")]
        later = threading.Timer(0.2, hub.emit, [denied("No certificate")])
        later.start()
        self.addCleanup(later.cancel)
        self.assertTrue(self.run_check("no-cert", emit=hub_events, runner=runner)[0])

    def test_events_from_before_the_mark_are_ignored(self):
        hub = events.EventHub()
        hub.emit(denied("No certificate"))
        self.assertFalse(self.run_check("no-cert", runner=make_runner(hub=hub))[0])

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

    def test_rate_burst_needs_all_denials_and_its_own_alert(self):
        own = lambda client_id: alert("brute-force", client_id)
        self.assertEqual(self.run_check("rate-burst", "connected", [(ACL, 25), own]),
                         (True, "blocked: 25 of 25, brute-force alert"))
        self.assertEqual(self.run_check("rate-burst", "connected", [(ACL, 24), own]),
                         (False, "not confirmed: 24 of 25, brute-force alert"))
        self.assertFalse(self.run_check("rate-burst", "connected", [(ACL, 25)])[0])
        old = alert("brute-force", "chk-burst-zzzz")
        self.assertFalse(self.run_check("rate-burst", "connected", [(ACL, 25), old])[0])

    def test_rate_burst_client_id_is_new_each_run_and_reaches_the_alert(self):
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
                with mock.patch("requests.request", return_value=resp):
                    self.assertIs(make_runner()._run_one(check_id)[0], expected)
        with mock.patch("requests.request", side_effect=requests.ConnectionError("secret")):
            self.assertEqual(make_runner()._run_one("acp-denied"), (False, "not confirmed: ConnectionError"))

    def test_revoked_cert_needs_both_halves(self):
        event = denied("Certificate revoked")
        for state, resp, expected in (("refused", response(400), True), ("refused", response(200), False),
                                      ("refused", response(400, "4000"), False),
                                      ("connected", response(400), False),
                                      ("unreachable", response(400), False)):
            with self.subTest(state=state, status=resp.status_code):
                with mock.patch("requests.request", return_value=resp):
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
        with mock.patch("requests.request", return_value=response(403)) as request, \
                mock.patch.object(security_checks.socket, "socket"):
            for check_id in security_checks.CHECK_IDS:
                runner._run_one(check_id)
        self.assertEqual({call.args[0] for call in request.call_args_list}, {"GET"})
        self.assertEqual(request.call_count, 3)

    def test_all_with_one_failure_is_not_ok(self):
        runners = {cid: lambda: (True, "blocked: x") for cid in security_checks.CHECK_IDS}
        runners["ufw-probe"] = lambda: (False, "not blocked: port 7579 open")
        runner = make_runner(runners=runners)
        runner._execute("all")
        last = runner.status()["last"]
        self.assertFalse(last["ok"])
        self.assertEqual((last["passed"], last["total"], last["summary"]), (9, 10, "9/10 passed"))
        self.assertEqual(last["error"], "9/10 passed, failed: Port 7579 Probe")

    def test_only_a_true_tuple_passes(self):
        for result in ("connected", None, (1, "x"), ("yes", "x")):
            with self.subTest(result=result):
                runner = make_runner(runners={"no-cert": lambda r=result: r})
                runner._execute("no-cert")
                self.assertFalse(runner.status()["last"]["ok"])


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
    def setUp(self):
        self.runner = security_checks.SecurityCheckRunner(
            sequence_pause=0,
            sleep_fn=lambda _: None,
            runners={cid: (lambda c=cid: (True, f"blocked: {c}")) for cid in security_checks.CHECK_IDS},
        )
        self.patch_checks = mock.patch.object(server, "CHECKS", self.runner)
        self.patch_checks.start()
        self.panel = server.PanelServer(("127.0.0.1", 0), server.ControlPanelHandler)
        self.thread = threading.Thread(target=self.panel.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.panel.shutdown()
        self.panel.server_close()
        self.patch_checks.stop()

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

    def test_get_checks_and_state_fields(self):
        status, data = self._request("GET", "/api/checks")
        self.assertEqual(status, 200)
        self.assertTrue(data["host_only"])
        self.assertTrue(data["allowed"])
        self.assertIsNone(data["running"])
        self.assertIsNone(data["last"])
        self.assertEqual(len(data["checks"]), len(security_checks.CHECK_IDS))

        status, state = self._request("GET", "/api/state")
        self.assertEqual(status, 200)
        self.assertIn("check_running", state)
        self.assertIn("last_check", state)
        self.assertIsNone(state["check_running"])

    def test_post_check_host_only_403_for_lan_viewer(self):
        with mock.patch.object(server.ControlPanelHandler, "_is_local", return_value=False):
            status, data = self._request("POST", "/api/check", {"id": "no-cert"})
            self.assertEqual(status, 403)
            self.assertFalse(data["ok"])

            status, info = self._request("GET", "/api/checks")
            self.assertEqual(status, 200)
            self.assertFalse(info["allowed"])

    def test_post_check_csrf_origin_403(self):
        status, data = self._request(
            "POST",
            "/api/check",
            {"id": "no-cert"},
            headers={"Origin": "http://evil.example"},
        )
        self.assertEqual(status, 403)
        self.assertFalse(data["ok"])

    def test_post_check_202_and_409_single_flight(self):
        gate = threading.Event()
        started = threading.Event()

        def blocking():
            started.set()
            gate.wait(timeout=5)
            return True, "blocked: done"

        self.runner._runners["ufw-probe"] = blocking
        status, data = self._request("POST", "/api/check", {"id": "ufw-probe"})
        self.assertEqual(status, 202)
        self.assertEqual(data, {"ok": True, "id": "ufw-probe"})
        self.assertTrue(started.wait(timeout=2))

        status2, data2 = self._request("POST", "/api/check", {"id": "no-cert"})
        self.assertEqual(status2, 409)
        self.assertFalse(data2["ok"])

        gate.set()
        deadline = time.monotonic() + 2
        while self.runner.status()["running"] is not None and time.monotonic() < deadline:
            time.sleep(0.01)

        _, state = self._request("GET", "/api/state")
        self.assertIsNone(state["check_running"])
        self.assertEqual(state["last_check"]["id"], "ufw-probe")


if __name__ == "__main__":
    unittest.main()
