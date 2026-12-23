"""Offline unit tests for the bounded, host-only Control Panel security checks backend."""

import http.client
import json
from pathlib import Path
import tempfile
import threading
import time
import unittest
from unittest import mock

from src.control_panel import security_checks, server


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
            return "rejected (SSLError)"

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
        self.assertEqual(st["last"]["summary"], "rejected (SSLError)")

    def test_all_runs_all_checks_sequentially_with_pauses(self):
        order = []
        sleeps = []
        mocked = {
            cid: (lambda c=cid: (order.append(c) or f"ok-{c}"))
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
        self.assertEqual(last["summary"], f"completed {len(security_checks.CHECK_IDS)} checks")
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


class SecurityCheckEndpointTests(unittest.TestCase):
    def setUp(self):
        self.runner = security_checks.SecurityCheckRunner(
            sequence_pause=0,
            sleep_fn=lambda _: None,
            runners={cid: (lambda c=cid: f"ran-{c}") for cid in security_checks.CHECK_IDS},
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
            return "done"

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
