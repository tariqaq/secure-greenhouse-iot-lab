"""Parsers, buffer and stream of the live events. Log lines are copied from the lab."""

import ast
import http.client
import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest import mock

from src.control_panel import events, server


def parse_broker(*lines, parser=None):
    parser = parser or events.BrokerParser()
    return [e for line in lines for e in parser.feed(line, 100.0)]


def tls(error, client="192.168.56.1", port=47954):
    return [f"1797938346: New connection from 192.168.56.1:{port} on port 8883.",
            f"1797938346: OpenSSL Error while trying to get the error[0]: error:{error}",
            f"1797938346: Client {client} [192.168.56.1:{port}] disconnected: protocol error."]


def connected(client, cn):
    return f"1797938241: New client connected from 192.168.56.1:55101 as {client} (p4, c1, k5, u'{cn}')."


def publish(kind, client, topic):
    return f"1797938241: {kind} PUBLISH from {client} (d0, q1, r0, m2, '{topic}', ... (45 bytes))"


def nginx(cn, origin, method, uri, status, rsc):
    return json.dumps({"ts": "2026-12-22T19:18:48+08:00", "src": "192.168.56.1", "cn": cn, "origin": origin,
                       "method": method, "uri": uri, "status": status, "rsc": rsc})


class BrokerTests(unittest.TestCase):
    def test_publishes_and_disconnects(self):
        out = parse_broker(connected("sensor01", "sensor01"), publish("Received", "sensor01", "greenhouse/sensor01/telemetry"),
                           connected("dashboard-panel", "panel"), publish("Received", "logshipper-windows", "secmon/windows/events"),
                           "1797938241: Sending PUBLISH to bridge (d0, q1, r0, m1, 'greenhouse/sensor01/telemetry', ... (43 bytes))",
                           "1797938241: Client sensor02b [192.168.56.1:2] disconnected: connection closed by client.")
        self.assertEqual([(e["verdict"], e["lane"]) for e in out], [("accepted", "sensor01")])
        # A denial uses the certificate name and counts once
        out = parse_broker(connected("verify-sensor01", "sensor01"),
                           publish("Denied", "verify-sensor01", "greenhouse/sensor02/telemetry"),
                           "1797938241: Sending PUBACK to verify-sensor01 (m2, rc135)")
        self.assertEqual([(e["reason"], e["source"], e["lane"], e["detail"]) for e in out],
                         [("ACL denied", "sensor01", "sensor01", "greenhouse/sensor02/telemetry")])
        # The simulator has its own certificate and shares the lane of sensor01
        out = parse_broker(connected("sensor01", "sensor01-sim"), publish("Received", "sensor01", "greenhouse/sensor01/telemetry"),
                           publish("Denied", "sensor01", "greenhouse/sensor02b/telemetry"))
        self.assertEqual([(e["source"], e["lane"]) for e in out], [("sensor01", "sensor01"), ("sensor01-sim", "sensor01")])
        # A client id alone gives no lane
        out = parse_broker(publish("Denied", "sensor01", "greenhouse/sensor02b/telemetry"))
        self.assertEqual(out[0]["lane"], "external")

    def test_tls_failures_count_once(self):
        cases = {"0A0000C7:SSL routines::peer did not return a certificate": "No certificate",
                 "0A000418:SSL routines::tlsv1 alert unknown ca": "Unknown CA",
                 "0A000414:SSL routines::sslv3 alert certificate revoked": "Certificate revoked",
                 "0A000086:SSL routines::certificate verify failed": "Certificate rejected",
                 "0A000126:SSL routines::unexpected eof while reading": "TLS failed",
                 "0A00010B:SSL routines::wrong version number": "TLS failed"}
        for error, reason in cases.items():
            out = parse_broker(*tls(error))
            self.assertEqual([(e["reason"], e["source"], e["lane"]) for e in out], [(reason, "192.168.56.1", "external")], error)
        out = parse_broker(
            "1797938331: OpenSSL Error while trying to get the error[0]: error:1C800066:Provider routines::cipher operation failed",
            "1797938331: OpenSSL Error while trying to get the error[1]: error:0A000119:SSL routines::decryption failed or bad record mac",
            "1797938331: Client 192.168.56.1 [192.168.56.1:2586] disconnected: protocol error.")
        self.assertEqual(len(out), 1)
        # Without a disconnect line the failure is still reported after a short wait
        parser = events.BrokerParser()
        self.assertEqual(parser.feed(tls("0A0000C7:SSL routines::peer did not return a certificate")[1], 100.0), [])
        self.assertEqual(parser.flush(100.1), [])
        self.assertEqual(parser.flush(100.6)[0]["source"], "unknown")
        self.assertEqual(parser.flush(101.0), [])


class OtherParserTests(unittest.TestCase):
    def test_bridge(self):
        ok = events.parse_bridge("forwarded sensor02b")
        self.assertEqual((ok["verdict"], ok["lane"]), ("accepted", "sensor02b"))
        bad = events.parse_bridge("rejected or failed: missing required fields")
        self.assertEqual((bad["reason"], bad["lane"], bad["source"]), ("Invalid reading", "uplink", "bridge"))
        named = events.parse_bridge("rejected or failed: invalid JSON (device sensor02b)")
        self.assertEqual((named["reason"], named["lane"]), ("Invalid reading", "sensor02b"))
        http_error = events.parse_bridge("rejected or failed: 403 Client Error: Forbidden for url: https://192.168.56.10:8443/Mobius/sensor01/telemetry")
        self.assertEqual((http_error["reason"], http_error["lane"], http_error["detail"]), ("Not delivered", "sensor01", "HTTP 403"))
        down = events.parse_bridge("rejected or failed: HTTPSConnectionPool(host='192.168.56.10', port=8443): Max retries exceeded")
        self.assertEqual((down["verdict"], down["reason"], down["detail"]), ("failed", "Not delivered", "platform unreachable"))
        for status, kind, verdict in ((400, "Client", "denied"), (403, "Client", "denied"), (429, "Client", "denied"),
                                      (404, "Client", "failed"), (502, "Server", "failed")):
            line = f"rejected or failed: {status} {kind} Error: x for url: u (device sensor01)"
            self.assertEqual(events.parse_bridge(line)["verdict"], verdict, status)
        odd = events.parse_bridge("rejected or failed: unexpected oneM2M response status (device sensor01)")
        self.assertEqual(odd["verdict"], "failed")
        limited = events.parse_bridge("rejected or failed: rate limit exceeded, 12 dropped (device sensor01)")
        self.assertEqual((limited["reason"], limited["lane"], limited["detail"]), ("Rate limit", "sensor01", "12 dropped"))
        for error in ("old timestamp", "timestamp in the future", "repeated timestamp"):
            old = events.parse_bridge(f"rejected or failed: {error} (device sensor01)")
            self.assertEqual((old["verdict"], old["reason"], old["lane"], old["detail"]), ("denied", "Old reading", "sensor01", error))
        self.assertIsNone(events.parse_bridge("Traceback (most recent call last):"))

    def test_platform(self):
        ok = events.parse_platform(nginx("bridge", "Cbridge", "POST", "/Mobius/sensor02b/telemetry", 201, "2001"))
        self.assertEqual((ok["verdict"], ok["source"], ok["lane"], ok["detail"]), ("accepted", "bridge", "uplink", "sensor02b"))
        cases = [(nginx("", "Cdashboard", "GET", "/Mobius/sensor01/telemetry", 400, ""), "No certificate", "external"),
                 (nginx("dashboard", "Cbridge", "GET", "/Mobius/sensor01/telemetry", 403, ""), "Origin mismatch", "uplink"),
                 (nginx("bridge", "Cbridge", "DELETE", "/Mobius/sensor01/telemetry", 403, "4103"), "Access denied", "uplink")]
        for line, reason, lane in cases:
            out = events.parse_platform(line)
            self.assertEqual((out["verdict"], out["reason"], out["lane"]), ("denied", reason, lane))
        self.assertIsNone(events.parse_platform(nginx("dashboard", "Cdashboard", "GET", "/Mobius/sensor01", 200, "2000")))
        self.assertIsNone(events.parse_platform("half a li"))
        revoked = events.parse_platform(nginx("sensor02", "Csensor02", "GET", "/Mobius/sensor01/telemetry", 400, ""))
        self.assertEqual((revoked["reason"], revoked["source"], revoked["lane"]), ("Certificate rejected", "192.168.56.1", "external"))
        self.assertTrue(revoked["detail"].startswith("CN=sensor02 GET /Mobius/"))

        def parse(status, rsc="", cn="bridge", verify=None):
            entry = json.loads(nginx(cn, "Cbridge", "POST", "/Mobius/sensor01/telemetry", status, rsc))
            if verify is not None:
                entry["ssl_client_verify"] = verify
            out = events.parse_platform(json.dumps(entry))
            return out and (out["verdict"], out["reason"], out["lane"])

        self.assertEqual(parse(429), ("denied", "Rate limit", "uplink"))
        self.assertEqual(parse(429, verify="SUCCESS"), ("denied", "Rate limit", "uplink"))
        for verify in (None, "FAILED:certificate revoked"):
            self.assertEqual(parse(400, verify=verify), ("denied", "Certificate rejected", "external"), verify)
            self.assertEqual(parse(400, cn="sensor01", verify=verify)[2], "external", verify)
        self.assertEqual(parse(400, cn="", verify="NONE"), ("denied", "No certificate", "external"))
        self.assertEqual(parse(400, cn=""), ("denied", "No certificate", "external"))
        self.assertIsNone(parse(400, verify="SUCCESS"))  # a bad request with a good certificate
        self.assertEqual(parse(403, "4103", verify="SUCCESS"), ("denied", "Access denied", "uplink"))

    def test_alerts(self):
        for rule in ("brute-force", "acp-changed", "implausible-value", "rate-anomaly"):
            body = {"type": "x", "alerts": [{"rule": rule, "severity": "high", "source": "sensor01", "detail": "d"}]}
            out = events.parse_alerts("23 Dec 13:50:38 - [warn] [function:Detect attacks] " + json.dumps(body))
            self.assertEqual((out[0]["stage"], out[0]["verdict"], out[0]["reason"], out[0]["lane"]), ("alert", "alert", rule, "sensor01"))
        quiet = '23 Dec 13:50:38 - [warn] [function:Detect attacks] {"source":"192.168.56.1","type":"ssh_login","alerts":[]}'
        self.assertEqual(events.parse_alerts(quiet), [])

    def test_host(self):
        for kind, reason in (("ssh_auth_failure", "SSH login failed"), ("fw_block", "Firewall blocked"), ("fail2ban_ban", "Address banned")):
            out = events.parse_host(json.dumps({"type": kind, "source": "192.168.56.1", "identity": "192.168.56.1",
                                                "message": "[UFW BLOCK] SRC=192.168.56.1 DPT=7579 password=hunter2"}))
            self.assertEqual((out["reason"], out["lane"]), (reason, "external"))
            self.assertNotIn("hunter2", out["detail"])
        for kind in ("ssh_login", "fail2ban_unban", "disk_usage", "admin_command"):
            self.assertIsNone(events.parse_host(json.dumps({"type": kind, "source": "x"})))
        self.assertIsNone(events.parse_host(b"not json"))
        self.assertIsNone(events.parse_host(b"[1]"))
        # Source and detail of every event are short and printable
        out = events.event("broker", "denied", "a\x00b", "external", "ACL denied", "t\n" * 200)
        self.assertEqual(out["source"], "ab")
        self.assertEqual(out["detail"], "t" * 120)


class HubTests(unittest.TestCase):
    def setUp(self):
        self.now = 1000.0
        self.hub = events.EventHub(clock=lambda: self.now)
        self.denied = events.event("broker", "denied", "192.168.56.1", "external", "No certificate")

    def test_joins_within_100_ms_and_totals_stay_exact(self):
        for _ in range(50):
            self.hub.emit(self.denied)
        self.now += 0.11
        out = self.hub.after(0)
        self.assertEqual([(e["id"], e["count"]) for e in out], [(1, 1), (2, 49)])
        self.assertEqual(self.hub.totals({})["denied"], 50)

    def test_resume_and_buffer_limit(self):
        for i in range(600):
            self.hub.emit(events.event("host", "denied", str(i), "external", "Firewall blocked"))
        self.assertEqual(len(self.hub.after(0)), events.BUFFER_SIZE)
        self.assertEqual([e["id"] for e in self.hub.after(598)], [599, 600])

    def test_a_refusal_reported_by_platform_and_bridge_counts_once(self):
        self.hub.emit(events.event("platform", "denied", "bridge", "uplink", "Access denied"))
        self.hub.emit(events.parse_bridge("rejected or failed: 403 Client Error: Forbidden for url: https://192.168.56.10:8443/Mobius/sensor01/telemetry"))
        totals = self.hub.totals({})
        self.assertEqual((totals["denied"], totals["denied_rate"], totals["stages"]["bridge"]["denied"]), (1, 0.1, 1))
        self.hub.emit(events.parse_bridge("rejected or failed: 429 Client Error: x for url: https://192.168.56.10:8443/Mobius/sensor01/telemetry"))
        self.assertEqual(self.hub.totals({})["denied"], 1)
        self.hub.emit(events.parse_bridge("rejected or failed: 500 Server Error: x for url: https://192.168.56.10:8443/Mobius/sensor01/telemetry"))
        totals = self.hub.totals({})
        self.assertEqual((totals["denied"], totals["failed"], totals["denied_rate"]), (1, 1, 0.1))

    def test_one_reading_is_accepted_once_and_rate_covers_10_s(self):
        for stage in ("broker", "bridge", "platform"):
            self.hub.emit(events.event(stage, "accepted", "sensor01", "sensor01"))
        self.hub.emit(self.denied)
        self.hub.emit(events.event("alert", "alert", "x", "external", "brute-force"))
        totals = self.hub.totals({"broker": True})
        self.assertEqual((totals["accepted"], totals["denied"], totals["accepted_rate"], totals["denied_rate"]), (1, 1, 0.1, 0.1))
        self.assertEqual(totals["stages"]["platform"], {"accepted": 1, "denied": 0, "failed": 0, "online": False})
        self.assertTrue(totals["stages"]["broker"]["online"])
        self.now += 11
        self.assertEqual(self.hub.totals({})["accepted_rate"], 0)


class LogTailTests(unittest.TestCase):
    def test_end_partial_truncation_and_rotation(self):
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "m.log")

            def write(text, mode="ab"):
                with open(path, mode) as fh:
                    fh.write(text)

            write(b"old\n")
            tail = events.LogTail(path)
            self.assertEqual(tail.read(), [])
            write(b"one\r\ntw")
            self.assertEqual(tail.read(), ["one"])
            write(b"o\n")
            self.assertEqual(tail.read(), ["two"])
            write(b"new\n", "wb")
            self.assertEqual(tail.read(), ["new"])
            os.rename(path, path + ".1")
            write(b"after rotation, longer than before\n", "wb")
            self.assertEqual(tail.read(), ["after rotation, longer than before"])

    def test_watcher_knows_clients_connected_before_start(self):
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "m.log")
            with open(path, "w", encoding="utf-8") as fh:
                fh.write(connected("s", "sensor02b") + "\n")
            hub = events.EventHub()
            watcher = events.BrokerWatcher(hub, [path])
            watcher.poll()
            with open(path, "a", encoding="utf-8") as fh:
                fh.write(publish("Received", "s", "greenhouse/sensor02b/telemetry") + "\n")
            watcher.poll()
            self.assertEqual([e["lane"] for e in hub.after(0)], ["sensor02b"])


class ServerTests(unittest.TestCase):
    READING = json.dumps({"device": "sensor01", "temperature": 25.5, "hum": 60, "unit": "C", "ts": 1798040000}).encode()

    def test_hardware_reading_only_in_esp32_mode(self):
        manager = server.ProcessManager()
        topic = "greenhouse/sensor01/telemetry"
        manager.record_hardware(topic, self.READING)
        self.assertEqual(len(manager.telemetry_history), 0)
        manager.mode = "esp32"
        manager.record_hardware(topic, b'{"device":"sensor01"}')
        manager.record_hardware("greenhouse/sensor02b/telemetry", self.READING)
        manager.record_hardware(topic, self.READING)
        self.assertEqual(len(manager.telemetry_history), 1)
        self.assertEqual(len(manager.structured_stream_logs["sensor01"]), 1)
        # The spike of a running Defense Check is no reading of the board; the same value from the board is one
        spike = json.dumps({**json.loads(self.READING), "temperature": 99.9}).encode()
        with mock.patch.object(server.CHECKS, "running_id", "implausible"):
            manager.record_hardware(topic, spike)
        self.assertEqual(len(manager.telemetry_history), 1)
        manager.record_hardware(topic, spike)
        self.assertEqual(len(manager.telemetry_history), 2)

    def test_every_security_message_is_archived(self):
        archived, hub = [], events.EventHub()
        with mock.patch("paho.mqtt.client.Client") as client, \
             mock.patch.object(events.keystore, "password_for", return_value="test-password"):
            events.start_subscriber(hub, mock.Mock(), lambda topic, payload: archived.append(topic), "h", 8883,
                                    "ca", "cert", "key")
            client = client.return_value
            self.assertEqual(client.tls_set.call_args.kwargs["keyfile_password"], "test-password")
            client.on_connect(client, None, None, 0, None)
            self.assertIn(("secmon/+/events", 1), client.subscribe.call_args.args[0])
            payload = json.dumps({"type": "ssh_auth_failure", "source": "192.168.56.1"}).encode()
            for topic in ("secmon/greenhouse/events", "secmon/windows/events"):
                client.on_message(client, None, mock.Mock(topic=topic, payload=payload, retain=False))
        self.assertEqual(archived, ["secmon/greenhouse/events", "secmon/windows/events"])
        self.assertEqual(len(hub.after(0)), 1)

    def test_vm_lines_and_port_table_probe(self):
        hub = events.EventHub()
        with mock.patch.object(server, "HUB", hub):
            cache = server.TelemetryCache()
            cache._vm_line(json.dumps({"event": "nginx", "line": nginx("", "", "GET", "/Mobius", 400, "")}))
            cache._vm_line(json.dumps({"follow": {"nginx": True, "nodered": False}, "uptime_s": 1}))
        self.assertEqual(hub.after(0)[0]["stage"], "platform")
        self.assertEqual(cache.stage_online(), {"platform": True, "alert": False})
        with mock.patch.object(server, "_is_local_tcp_listening", return_value=True):
            probe = cache._probe_tcp(server.PROBES[0])
        self.assertEqual((probe["up"], probe["latency_ms"]), (True, None))

    def test_bridge_counters_and_start_time(self):
        manager, hub = server.ProcessManager(), events.EventHub()
        proc = mock.Mock(pid=1, stdout=["forwarded sensor01\n", "MQTT connection lost\n",
                                        "rejected or failed: invalid JSON (device sensor01)\n",
                                        "rejected or failed: 500 Server Error: x for url: u (device sensor01)\n"])
        proc.wait.return_value = 0
        proc.poll.return_value = None
        with mock.patch.object(server, "HUB", hub), mock.patch.object(server.subprocess, "Popen", return_value=proc), \
             mock.patch.object(server.threading, "Thread"), \
             mock.patch.object(manager, "_build_cmd_and_env", return_value=(["bridge"], {})):
            self.assertIsNone(manager.bridge_stats["started_ts"])
            manager.start("bridge")
            self.assertIsNotNone(manager.bridge_stats["started_ts"])
            manager._reader_loop("bridge", proc)
        stats = manager.snapshot()["bridge"]
        self.assertEqual((stats["forwarded"], stats["rejected"], stats["failed"], stats["last_device"], stats["started_ts"]),
                         (1, 1, 1, "sensor01", None))
        totals = hub.totals({})
        self.assertEqual((totals["denied"], totals["failed"], totals["stages"]["bridge"]["failed"]), (1, 1, 1))

    def test_stopped_service_keeps_its_state(self):
        tree = ast.parse(server.VM_COLLECT_PY, feature_version=(3, 12))
        space = {"subprocess": subprocess}
        exec(compile(ast.Module([n for n in tree.body if getattr(n, "name", "") == "cmd"], []), "vm", "exec"), space)
        fail = subprocess.CalledProcessError(3, "x", output="inactive\n")
        with mock.patch.object(subprocess, "check_output", side_effect=fail):
            self.assertEqual(space["cmd"](["systemctl", "is-active", "nginx"]), "inactive")
            self.assertEqual(space["cmd"](["sudo", "docker", "ps"]), "")

    def test_collector_goes_on_after_an_error(self):
        cache = server.TelemetryCache()
        calls = []

        def collect(tick):
            calls.append(tick)
            if len(calls) == 2:
                cache.stop()
            raise RuntimeError

        with mock.patch.object(cache, "refresh_git"), mock.patch.object(cache, "_collect", collect), \
             mock.patch.object(cache._stop, "wait"), mock.patch("builtins.print") as warn:
            cache._loop()
        self.assertEqual((calls, warn.call_count), ([0, 1], 2))

    def test_import_starts_no_thread(self):
        code = "import threading; from src.control_panel import server; print(threading.active_count())"
        done = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True)
        self.assertEqual(done.stdout.strip(), "1", done.stderr)

    def test_local_copies_are_served(self):
        for path, content in (("/vendor/three.module.min.js", "javascript"), ("/vendor/addons/controls/OrbitControls.js", "javascript"),
                              ("/vendor/addons/utils/BufferGeometryUtils.js", "javascript"), ("/fonts/inter-latin.woff2", "font/woff2"),
                              ("/fonts/google-sans-latin.woff2", "font/woff2"), ("/fonts/google-sans-code-latin.woff2", "font/woff2")):
            file, content_type = server.STATIC_FILES[path]
            self.assertTrue(file.is_file(), path)
            self.assertIn(content, content_type)

    def test_stream_resumes_and_limits_clients(self):
        hub = events.EventHub()
        for i in range(3):
            hub.emit(events.event("host", "denied", str(i), "external", "Firewall blocked"))
        with mock.patch.object(server, "HUB", hub), mock.patch.object(server, "MAX_EVENT_CLIENTS", 1):
            panel = server.PanelServer(("127.0.0.1", 0), server.ControlPanelHandler)
            threading.Thread(target=panel.serve_forever, args=(0.01,), daemon=True).start()
            first = http.client.HTTPConnection(*panel.server_address, timeout=5)
            second = http.client.HTTPConnection(*panel.server_address, timeout=5)
            try:
                first.request("GET", "/api/events", headers={"Last-Event-ID": "1"})
                response = first.getresponse()
                self.assertEqual(response.getheader("Content-Type"), "text/event-stream")
                lines = [response.fp.readline() for _ in range(6)]
                self.assertEqual(lines[0], b"retry: 2000\n")
                self.assertEqual((lines[2], lines[5]), (b"id: 2\n", b"id: 3\n"))
                second.request("GET", "/api/events")
                self.assertEqual(second.getresponse().status, 503)
                response.close()
                first.close()
                hub.emit(events.event("host", "denied", "3", "external", "Firewall blocked"))  # wake the stream
                self.assertTrue(panel.event_slots.acquire(timeout=5))  # the closed client gave its slot back
            finally:
                first.close()
                second.close()
                panel.shutdown()
                panel.server_close()


if __name__ == "__main__":
    unittest.main()
