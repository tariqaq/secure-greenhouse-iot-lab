import csv
import http.client
from http.server import ThreadingHTTPServer
import io
import json
import threading
import time
import unittest
from unittest import mock
import urllib.error
import urllib.request
import zipfile

from src.control_panel import exporters
from src.control_panel import server


def _sample_context() -> dict:
    base_ts = 1766419200.0  # 2025-12-22T16:00:00Z
    history = [
        {"ts": base_ts + 0, "device": "sensor01", "zone": "Zone A", "temperature": 25.4, "hum": 60.2, "unit": "C", "bridge_running": True},
        {"ts": base_ts + 5, "device": "sensor02b", "zone": "Zone B", "temperature": 27.1, "hum": 64.8, "unit": "C", "bridge_running": True},
        {"ts": base_ts + 10, "device": "sensor01", "zone": "Zone A", "temperature": 26.0, "hum": 59.5, "unit": "C", "bridge_running": True},
        {"ts": base_ts + 15, "device": "sensor02b", "zone": "Zone B", "temperature": 27.9, "hum": 66.1, "unit": "C", "bridge_running": False},
        {"ts": base_ts + 20, "device": "sensor01", "zone": "Zone A", "temperature": 26.5, "hum": 61.0, "unit": "C", "bridge_running": True},
    ]
    return {
        "mode": "virtual",
        "timestamp": "2026-12-22T17:15:00+00:00",
        "git": {"branch": "main", "head": "fa27dce"},
        "processes": {
            "sensor01": {"running": True, "pid": 1111},
            "sensor02b": {"running": True, "pid": 2222},
            "bridge": {"running": True, "pid": 3333},
        },
        "telemetry": {
            "sensor01": {"temperature": 26.5, "hum": 61.0, "unit": "C", "ts": base_ts + 20, "zone": "Zone A", "last_seen_ts": base_ts + 20},
            "sensor02b": {"temperature": 27.9, "hum": 66.1, "unit": "C", "ts": base_ts + 15, "zone": "Zone B", "last_seen_ts": base_ts + 15},
        },
        "last_seen_ts": {"sensor01": base_ts + 20, "sensor02b": base_ts + 15},
        "telemetry_history": history,
        "telemetry_history_count": len(history),
        "bridge": {"forwarded": 42, "rejected": 1, "last_device": "sensor01", "last_ts": base_ts + 20},
        "probes": [
            {"id": "mosquitto_8883", "label": "Mosquitto mTLS", "host": "192.168.56.1", "port": 8883, "up": True, "expect_closed": False, "latency_ms": 0.4},
            {"id": "mosquitto_1883", "label": "Plaintext MQTT", "host": "192.168.56.1", "port": 1883, "up": False, "expect_closed": True, "latency_ms": None},
            {"id": "vm_ssh", "label": "Ubuntu VM SSH", "host": "192.168.56.10", "port": 22, "up": True, "expect_closed": False, "latency_ms": 1.1},
            {"id": "nginx_8443", "label": "Nginx mTLS / Mobius", "host": "192.168.56.10", "port": 8443, "up": True, "expect_closed": False, "latency_ms": 1.8},
            {"id": "grafana_3000", "label": "Grafana", "host": "127.0.0.1", "port": 3000, "up": True, "expect_closed": False, "latency_ms": 0.9},
            {"id": "nodered_1880", "label": "Node-RED", "host": "127.0.0.1", "port": 1880, "up": True, "expect_closed": False, "latency_ms": 0.8},
        ],
        "host_stats": {
            "cpu_pct": 18.5,
            "cpu_cores": 12,
            "ram_pct": 54,
            "ram_used_gb": 8.6,
            "ram_total_gb": 16.0,
            "mosquitto_service": "running",
            "logshipper_running": True,
        },
        "vm_stats": {
            "online": True,
            "cpu_pct": 12.4,
            "load_avg": "0.24 0.19 0.15",
            "ram_used_mb": 1480,
            "ram_total_mb": 2048,
            "ram_pct": 48.2,
            "disk_pct": 34.5,
            "disk_used_gb": 8.2,
            "disk_total_gb": 23.8,
            "uptime_s": 5400,
            "uptime": "1h 30m",
            "services": {
                "nginx": "active",
                "mobius": "active",
                "mysql": "active",
                "fail2ban": "active",
                "ufw": "active",
                "docker": "active",
                "greenhouse-logshipper": "active",
            },
            "docker": [
                {"name": "monitoring-grafana-1", "status": "Up 1 hour", "image": "grafana/grafana:11.4.0"},
                {"name": "monitoring-influxdb-1", "status": "Up 1 hour", "image": "influxdb:2.7"},
                {"name": "monitoring-nodered-1", "status": "Up 1 hour (healthy)", "image": "nodered/node-red:4.0.9"},
            ],
        },
        "log_streams": {
            "mosquitto": [
                "1766419200: New client connected from 192.168.56.1 as sensor01 (mTLS).",
                "1766419205: Denied PUBLISH from rogue01 password=supersecretvalue",
            ],
            "nginx_onem2m": [
                json.dumps({
                    "ts": "2026-12-22T17:10:00Z",
                    "status": 201,
                    "method": "POST",
                    "uri": "/Mobius/sensor01/telemetry",
                    "ssl_client_s_dn": "CN=bridge",
                    "x_m2m_origin": "Cbridge",
                    "x_m2m_rsc": "2001",
                    "remote_addr": "192.168.56.1",
                }),
                json.dumps({
                    "ts": "2026-12-22T17:10:05Z",
                    "status": 403,
                    "method": "POST",
                    "uri": "/Mobius/sensor01/telemetry",
                    "ssl_client_s_dn": "CN=dashboard",
                    "x_m2m_origin": "Cdashboard",
                    "x_m2m_rsc": "4103",
                    "remote_addr": "192.168.56.1",
                }),
            ],
            "ubuntu_auth": [
                "2026-12-22T17:09:10+00:00 iot-ubuntu sshd[1024]: Accepted publickey for labadmin from 192.168.56.1",
                "2026-12-22T17:09:20+00:00 iot-ubuntu fail2ban.actions[812]: Ban 192.168.56.99 Authorization: Bearer leakedtok123",
            ],
            "docker_monitoring": [
                "22 Dec 17:10:01 - [info] Started flows on Node-RED",
                "22 Dec 17:10:05 - [warn] Rate check baseline active",
            ],
            "bridge": [
                "17:10:00 [bridge] forwarded sensor01",
                "17:10:05 [bridge] rejected or failed: invalid schema",
            ],
            "sensor01": [
                "17:10:00 [sensor01] T=26.5C H=61.0%",
            ],
            "sensor02b": [
                "17:10:05 [sensor02b] T=27.9C H=66.1%",
            ],
        },
        "structured_proc_streams": {
            "bridge": [
                {"ts": base_ts + 10, "source": "bridge", "message": "forwarded sensor01", "raw": "16:00:10 [bridge] forwarded sensor01"},
                {"ts": base_ts + 15, "source": "bridge", "message": "rejected or failed: invalid schema", "raw": "16:00:15 [bridge] rejected or failed: invalid schema"},
            ],
            "sensor01": [
                {"ts": base_ts + 20, "source": "sensor01", "message": "T=26.5C H=61.0%", "raw": "16:00:20 [sensor01] T=26.5C H=61.0%"},
            ],
            "sensor02b": [
                {"ts": base_ts + 15, "source": "sensor02b", "message": "T=27.9C H=66.1%", "raw": "16:00:15 [sensor02b] T=27.9C H=66.1%"},
            ],
        },
    }


class ProcessManagerHistoryTests(unittest.TestCase):
    def test_rolling_telemetry_history_and_log_caps(self):
        pm = server.ProcessManager()
        # Verify telemetry cap at 2000 and per-device last_seen_ts
        for i in range(2050):
            dev = "sensor01" if i % 2 == 0 else "sensor02b"
            pm.record_telemetry(dev, {"temperature": 24.0 + (i % 10) * 0.1, "hum": 55.0, "unit": "C", "ts": 1700000000 + i})
        snap = pm.snapshot()
        exp = pm.export_snapshot()

        self.assertEqual(snap["telemetry_history_count"], 2000)
        self.assertEqual(len(exp["telemetry_history"]), 2000)
        self.assertEqual(exp["telemetry_history"][0]["ts"], 1700000050.0)
        self.assertEqual(exp["telemetry_history"][-1]["ts"], 1700002049.0)
        self.assertIn("zone", exp["telemetry_history"][-1])
        self.assertIn("bridge_running", exp["telemetry_history"][-1])
        self.assertIsNotNone(snap["last_seen_ts"]["sensor01"])
        self.assertIsNotNone(snap["last_seen_ts"]["sensor02b"])

        # Verify larger in-memory log buffer (500) vs compact /api/state tail (30)
        for i in range(120):
            pm._log("bridge", f"forwarded sensor01 #{i}")
        snap2 = pm.snapshot()
        exp2 = pm.export_snapshot()
        self.assertEqual(len(snap2["proc_streams"]["bridge"]), 30)
        self.assertEqual(len(exp2["proc_streams"]["bridge"]), 120)
        self.assertEqual(len(exp2["structured_proc_streams"]["bridge"]), 120)

        # Log lines carry the local clock time and are read back as that moment
        entry = pm.stream_logs["bridge"][-1]
        self.assertEqual(entry[:5], time.strftime("%H:%M"))
        row = exporters._parse_generic_log_entry(entry, "bridge", "unix")
        self.assertLess(abs(float(row["timestamp"]) - time.time()), 5)


class CsvExportTests(unittest.TestCase):
    def setUp(self):
        self.ctx = _sample_context()

    def test_single_csv_with_metadata_and_all_datasets(self):
        payload, ctype, fname = exporters.export_csv(
            self.ctx,
            {
                "datasets": list(exporters.AVAILABLE_DATASETS),
                "timestamp_format": "iso_utc",
                "include_metadata": True,
                "packaging": "single_csv",
                "max_rows": "all",
            },
        )
        self.assertEqual(ctype, "text/csv; charset=utf-8")
        self.assertRegex(fname, r"^greenhouse-export-\d{8}-\d{6}Z\.csv$")
        text = payload.decode("utf-8")
        self.assertIn("\r\n", text)
        self.assertTrue(text.split("\r\n")[0].isascii())
        # Ensure secret redaction applied
        self.assertNotIn("supersecretvalue", text)
        self.assertNotIn("leakedtok123", text)
        self.assertIn("[REDACTED]", text)

        lines = text.splitlines()
        meta_lines = [l for l in lines if l.startswith("#")]
        self.assertGreaterEqual(len(meta_lines), 5)
        data_lines = [l for l in lines if not l.startswith("#")]
        rows = list(csv.reader(io.StringIO("\n".join(data_lines))))
        self.assertEqual(rows[0][0], "dataset")
        present_datasets = {r[0] for r in rows[1:]}
        self.assertEqual(present_datasets, set(exporters.AVAILABLE_DATASETS))

    def test_row_limit_and_timestamp_formats(self):
        for fmt, pattern in (
            ("iso_utc", r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$"),
            ("iso_local", r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}[+-]\d{2}:\d{2}$"),
            ("unix", r"^\d{10}\.\d{3}$"),
        ):
            with self.subTest(fmt=fmt):
                payload, _, _ = exporters.export_csv(
                    self.ctx,
                    {
                        "datasets": ["telemetry"],
                        "timestamp_format": fmt,
                        "include_metadata": False,
                        "packaging": "single_csv",
                        "max_rows": 2,
                    },
                )
                text = payload.decode("utf-8")
                self.assertFalse(text.startswith("#"))
                rows = list(csv.reader(io.StringIO(text)))
                self.assertEqual([r[2] for r in rows[1:]], ["sensor02b", "sensor01"])  # latest 2 rows
                self.assertRegex(rows[1][1], pattern)

    def test_zip_csvs_packaging_and_manifest(self):
        payload, ctype, fname = exporters.export_csv(
            self.ctx,
            {
                "datasets": ["telemetry", "nginx_onem2m", "system_snapshot"],
                "timestamp_format": "iso_utc",
                "include_metadata": True,
                "packaging": "zip_csvs",
                "max_rows": "all",
            },
        )
        self.assertEqual(ctype, "application/zip")
        self.assertRegex(fname, r"^greenhouse-export-\d{8}-\d{6}Z\.zip$")
        with zipfile.ZipFile(io.BytesIO(payload), "r") as zf:
            names = set(zf.namelist())
            self.assertEqual(names, {"telemetry.csv", "nginx_onem2m.csv", "system_snapshot.csv", "manifest.json"})
            manifest = json.loads(zf.read("manifest.json").decode("utf-8"))
            self.assertEqual(manifest["datasets"]["telemetry"], 5)
            self.assertEqual(manifest["datasets"]["nginx_onem2m"], 2)

            ng_lines = [l for l in zf.read("nginx_onem2m.csv").decode("utf-8").splitlines() if not l.startswith("#")]
            ng_rows = list(csv.reader(io.StringIO("\n".join(ng_lines))))
            self.assertEqual(ng_rows[0], ["timestamp", "status", "method", "uri", "client_dn", "origin", "rsc", "remote_addr", "message"])
            self.assertEqual(ng_rows[1][1], "201")
            self.assertEqual(ng_rows[2][6], "4103")

        # The lab's nginx log uses the short names src and cn
        line = json.dumps({"ts": "2026-12-22T17:10:00Z", "src": "192.168.56.1", "cn": "bridge", "status": 201})
        row = exporters._parse_nginx_entry(line, "iso_utc")
        self.assertEqual((row["client_dn"], row["remote_addr"]), ("bridge", "192.168.56.1"))

        # Without metadata -> no manifest.json and no # comments
        payload_no_meta, _, _ = exporters.export_csv(
            self.ctx,
            {
                "datasets": ["telemetry"],
                "include_metadata": False,
                "packaging": "zip_csvs",
            },
        )
        with zipfile.ZipFile(io.BytesIO(payload_no_meta), "r") as zf:
            self.assertEqual(zf.namelist(), ["telemetry.csv"])
            self.assertFalse(zf.read("telemetry.csv").decode("utf-8").startswith("#"))

    def test_bad_options_are_refused(self):
        for options in (
            {"datasets": []},
            {"datasets": ["../secrets"]},
            {"timestamp_format": "bogus"},
            {"packaging": "tar_gz"},
            {"max_rows": 0},
        ):
            with self.subTest(options=options), self.assertRaises(ValueError):
                exporters.export_csv(self.ctx, options)
        with mock.patch.object(exporters, "detect_pdf_browser", return_value=(None, None)):
            with self.assertRaises(RuntimeError):
                exporters.export_report(self.ctx, {"format": "pdf"})

    def test_csv_cells_are_never_formulas(self):
        rows = [["=cmd|' /C calc'!A0", "@SUM(1+1)", "+1+cmd", "-2+3+cmd", "-4.5", "+3", "a=b", 7]]
        line = exporters._write_csv_bytes(["h"], rows).decode().split("\r\n")[1]
        self.assertEqual(line, "'=cmd|' /C calc'!A0,'@SUM(1+1),'+1+cmd,'-2+3+cmd,-4.5,+3,a=b,7")


class ReportExportTests(unittest.TestCase):
    def setUp(self):
        self.ctx = _sample_context()

    def test_html_report_all_sections_svg_and_sanitization(self):
        payload, ctype, fname = exporters.export_report(
            self.ctx,
            {
                "format": "html",
                "title": "Audit <script>alert(1)</script> Briefing",
                "author": "Security Team",
                "paper": "Letter",
                "sections": {k: True for k in exporters.REPORT_SECTIONS},
                "log_streams": ["mosquitto", "nginx_onem2m", "ubuntu_auth", "bridge"],
                "max_log_rows": 25,
            },
        )
        self.assertEqual(ctype, "text/html; charset=utf-8")
        self.assertRegex(fname, r"^greenhouse-report-\d{8}-\d{6}Z\.html$")
        doc = payload.decode("utf-8")

        self.assertIn("size: Letter;", doc)
        self.assertNotIn("<script>alert(1)</script>", doc)
        self.assertIn("&lt;script&gt;alert(1)&lt;/script&gt;", doc)
        self.assertNotIn("supersecretvalue", doc)
        self.assertNotIn("leakedtok123", doc)

        for sec_id in (
            "sec-executive-summary",
            "sec-telemetry-charts",
            "sec-security-posture",
            "sec-infra-docker",
            "sec-logs",
            "sec-lab-compliance",
        ):
            self.assertIn(f'id="{sec_id}"', doc)

        self.assertEqual(doc.count("<svg "), 2)
        self.assertIn("<polyline ", doc)
        self.assertIn("2048 MB RAM / 3 vCPU", doc)
        self.assertIn("Partial</span><br>30 Dec 2026", doc)
        self.assertIn("monitoring-grafana-1", doc)

        for text in ("Recorded result", "Recorded lab controls", "Pass<br>18 Dec 2026", "4 alert rules &lt;60s on 18 Dec",
                     "disk-full alert 46s on 25 Dec"):
            self.assertIn(text, doc)
        self.assertNotIn("all 5 alert rules", doc)

        # Sections can be switched off, and charts without samples say so
        empty_ctx = _sample_context()
        empty_ctx["telemetry_history"] = []
        empty_ctx["telemetry"] = {"sensor01": None, "sensor02b": None}
        payload, _, _ = exporters.export_report(
            empty_ctx,
            {
                "format": "html",
                "paper": "A4",
                "sections": {
                    "executive_summary": False,
                    "telemetry_charts": True,
                    "security_posture": False,
                    "infra_docker": False,
                    "logs": False,
                    "lab_compliance": False,
                },
            },
        )
        doc = payload.decode("utf-8")
        self.assertIn("size: A4;", doc)
        self.assertIn('id="sec-telemetry-charts"', doc)
        self.assertNotIn('id="sec-executive-summary"', doc)
        self.assertNotIn('id="sec-lab-compliance"', doc)
        self.assertEqual(doc.count("<svg "), 2)
        self.assertIn("No telemetry samples buffered", doc)

    def test_pdf_report_generation_and_temp_cleanup(self):
        if not exporters.is_pdf_available():
            self.skipTest("Chrome/Edge not installed on this host")

        before_tmp = set(exporters.EXPORT_TMP_DIR.glob("*")) if exporters.EXPORT_TMP_DIR.exists() else set()
        payload, ctype, fname = exporters.export_report(
            self.ctx,
            {
                "format": "pdf",
                "title": "Smart Greenhouse Live PDF Verification",
                "author": "Automated Test Suite",
                "paper": "A4",
                "sections": {k: True for k in exporters.REPORT_SECTIONS},
                "log_streams": ["mosquitto", "nginx_onem2m", "bridge"],
                "max_log_rows": 15,
            },
        )
        self.assertEqual(ctype, "application/pdf")
        self.assertRegex(fname, r"^greenhouse-report-\d{8}-\d{6}Z\.pdf$")
        self.assertTrue(payload.startswith(b"%PDF-"), "PDF binary must start with %PDF-")
        self.assertGreater(len(payload), 4000)
        self.assertTrue(exporters.CHROME_PROFILE_DIR.exists())

        after_tmp = set(exporters.EXPORT_TMP_DIR.glob("*")) if exporters.EXPORT_TMP_DIR.exists() else set()
        self.assertEqual(after_tmp - before_tmp, set(), "Temp HTML/PDF files should be cleaned up")

class LiveStateTests(unittest.TestCase):
    def test_second_sensor_values_and_zone_sources(self):
        manager = server.ProcessManager()
        manager.mode = "esp32"
        reading = {"device": "sensor01", "temperature": 25.5, "hum": 60, "unit": "C", "ts": 1798040000}
        for extra, check in (
            ({"temp2": 25.4, "hum2": 44}, {"temperature": 25.4, "hum": 44}),
            ({}, None),
            ({"temp2": 25.4, "hum2": 101}, None),
            ({"temp2": 81, "hum2": 44}, None),
            ({"temp2": True, "hum2": 44}, None),
            ({"temp2": "25", "hum2": 44}, None),
            ({"temp2": float("nan"), "hum2": 44}, None),
        ):
            manager.record_hardware("greenhouse/sensor01/telemetry", json.dumps({**reading, **extra}).encode())
            self.assertEqual(manager.telemetry["sensor01"]["check"], check, extra)
        history = manager.telemetry_history
        rows = exporters._get_dataset_table("telemetry", {"telemetry_history": list(history)}, "iso_utc", None)[1]
        self.assertEqual(rows[-1][2], "Zone A (ESP32 DHT22)")
        self.assertEqual(exporters.zone_label("sensor02b", "esp32"), "Zone B (virtual sim)")

    def test_zone_source_survives_a_mode_switch(self):
        manager = server.ProcessManager()
        manager.record_telemetry("sensor01", {"temperature": 24, "hum": 50, "ts": 1798040000})
        manager._log("sensor01", "simulator line")
        manager.set_mode("esp32")
        context = manager.export_snapshot()
        rows = exporters._get_dataset_table("sensors_proc", context, "iso_utc", None)[2]
        self.assertEqual(rows[0][3], "Zone A (virtual sim)")
        self.assertIn("Zone A (virtual sim), sensor01", exporters.render_report_html(context))

    def test_pipeline_state_and_failed_deliveries(self):
        ctx = _sample_context()
        ctx["mode"] = "esp32"  # not live until the board sends a reading
        ctx["processes"]["sensor01"] = {"running": False, "pid": None}
        self.assertEqual(exporters._compute_pipeline_summary(ctx)[0], "Partial Telemetry")
        ctx["last_seen_ts"]["sensor01"] = time.time()
        self.assertEqual(exporters._compute_pipeline_summary(ctx)[0], "Telemetry Streaming")

        ctx = _sample_context()
        ctx["bridge"].update(failed=7, started_ts=time.time() - 120, last_ts=time.time() - 60)
        ctx["last_seen_ts"]["sensor01"] = time.time()
        ctx["probes"][0]["latency_ms"] = None
        doc = exporters.render_report_html(ctx, {"log_streams": []})
        self.assertIn('Not delivered</td><td><span class="bad">7</span>', doc)
        self.assertNotIn('<td class="n">n/a</td>', doc)
        self.assertEqual(exporters._compute_pipeline_summary(ctx)[0], "Not Delivering")
        ctx["last_seen_ts"] = {"sensor01": time.time() - 60, "sensor02b": None}  # the sensor stopped, not Mobius
        self.assertNotEqual(exporters._compute_pipeline_summary(ctx)[0], "Not Delivering")
        ctx["bridge"]["last_ts"] = time.time()
        self.assertEqual(exporters._compute_pipeline_summary(ctx)[0], "Telemetry Streaming")
        rows = exporters._build_system_snapshot_rows(ctx, "iso_utc")
        self.assertIn("failed=7", next(r["details"] for r in rows if r["category"] == "bridge"))

    def test_clear_hides_collected_lines_only(self):
        cache = server.TelemetryCache()
        cache.data["ext_logs"]["mosquitto"] = ["a", "b"]
        cache.clear_logs("mosquitto")
        self.assertEqual(cache.get()["ext_logs"]["mosquitto"], [])
        cache.data["ext_logs"]["mosquitto"] = ["a", "b", "c"]
        self.assertEqual(cache.get()["ext_logs"]["mosquitto"], ["c"])
        self.assertEqual(cache.get()["log_counts"]["mosquitto"], 1)

    def test_export_reads_git_when_it_is_asked_for(self):
        with mock.patch.object(server.CACHE, "_probe_git", return_value={"head": "abc1234", "branch": "b"}):
            self.assertEqual(server.build_export_context()["git"]["head"], "abc1234")
        self.assertNotIn("lab3-broker", " ".join(map(str, server.MOSQUITTO_LOG_CANDIDATES)))


class ControlPanelHttpEndpointTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Stop background polling thread started on module import so tests stay deterministic & fast
        server.CACHE.stop()
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.ControlPanelHandler)
        cls.port = cls.httpd.server_address[1]
        cls.base_url = f"http://127.0.0.1:{cls.port}"
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, args=(0.01,), daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def _status(self, method, path, headers):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            body = json.dumps({"mode": "virtual"}).encode("utf-8") if method == "POST" else None
            conn.request(method, path, body=body, headers=headers)
            return conn.getresponse().status
        finally:
            conn.close()

    def test_foreign_host_and_origin_are_refused(self):
        with mock.patch.object(server, "MANAGER") as manager, \
             mock.patch.object(server, "build_state", return_value={}):
            for host in ("evil.example", f"evil.example:{self.port}", "192.168.56.1:8788", "127.0.0.1:1"):
                self.assertEqual(self._status("GET", "/api/state", {"Host": host}), 403, host)
                self.assertEqual(self._status("POST", "/api/mode", {"Host": host}), 403, host)
            self.assertEqual(self._status("POST", "/api/mode", {"Origin": "http://evil.example"}), 403)
            self.assertEqual(manager.mock_calls, [])

    def test_requests_from_this_computer_are_accepted(self):
        with mock.patch.object(server, "MANAGER") as manager, \
             mock.patch.object(server, "build_state", return_value={}):
            manager.set_mode.return_value = {"ok": True}
            for host in (f"127.0.0.1:{self.port}", f"localhost:{self.port}", "127.0.0.1:8788", "localhost:8788"):
                self.assertEqual(self._status("GET", "/api/state", {"Host": host}), 200, host)
                self.assertEqual(self._status("POST", "/api/mode", {"Host": host, "Origin": f"http://{host}"}), 200, host)
                self.assertEqual(self._status("POST", "/api/mode", {"Host": host}), 200, host)

    def test_panel_binds_loopback_only(self):
        # A launcher from before 25 December 2026 still passes --lan during its update
        for arguments in (["server.py"], ["server.py", "--lan"]):
            with mock.patch("sys.argv", arguments), \
                 mock.patch.object(server, "PanelServer", side_effect=OSError) as panel:
                with self.assertRaises(SystemExit):
                    server.main()
            self.assertEqual(panel.call_args.args[0], ("127.0.0.1", server.PORT))

    def _request(self, method: str, path: str, body: dict | None = None):
        data = json.dumps(body).encode("utf-8") if body is not None else None
        headers = {"Content-Type": "application/json"} if data is not None else {}
        req = urllib.request.Request(f"{self.base_url}{path}", data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                return resp.status, dict(resp.headers.items()), resp.read()
        except urllib.error.HTTPError as err:
            try:
                return err.code, dict(err.headers.items()), err.read()
            finally:
                err.close()

    def test_state_endpoint_backwards_compatible_with_new_fields(self):
        status, _, raw = self._request("GET", "/api/state")
        self.assertEqual(status, 200)
        data = json.loads(raw.decode("utf-8"))
        for key in (
            "mode", "processes", "telemetry", "bridge", "logs",
            "probes", "git", "vm_stats", "host_stats", "log_streams", "timestamp",
            "telemetry_history_count", "last_seen_ts", "export_capabilities",
        ):
            self.assertIn(key, data)
        caps = data["export_capabilities"]
        self.assertIn("pdf_available", caps)
        self.assertEqual(caps["available_datasets"], list(exporters.AVAILABLE_DATASETS))

    def test_http_export_downloads(self):
        ctx = _sample_context()
        with mock.patch.object(server, "build_export_context", return_value=ctx):
            st, hdrs, raw = self._request("POST", "/api/export/csv", {
                "datasets": ["telemetry", "bridge"],
                "timestamp_format": "unix",
                "include_metadata": True,
                "packaging": "single_csv",
                "max_rows": 50,
            })
            self.assertEqual(st, 200)
            self.assertEqual(hdrs.get("Content-Type"), "text/csv; charset=utf-8")
            self.assertRegex(hdrs.get("Content-Disposition", ""), r'attachment; filename="greenhouse-export-\d{8}-\d{6}Z\.csv"')
            self.assertIn("telemetry", raw.decode("utf-8"))

            st2, hdrs2, raw2 = self._request("POST", "/api/export/csv", {
                "datasets": ["telemetry", "system_snapshot"],
                "packaging": "zip_csvs",
            })
            self.assertEqual(st2, 200)
            self.assertEqual(hdrs2.get("Content-Type"), "application/zip")
            self.assertRegex(hdrs2.get("Content-Disposition", ""), r'attachment; filename="greenhouse-export-\d{8}-\d{6}Z\.zip"')
            with zipfile.ZipFile(io.BytesIO(raw2), "r") as zf:
                self.assertIn("telemetry.csv", zf.namelist())
                self.assertIn("system_snapshot.csv", zf.namelist())

            st, hdrs, raw = self._request("POST", "/api/export/report", {
                "format": "html",
                "title": "HTTP HTML Report",
                "paper": "A4",
            })
            self.assertEqual(st, 200)
            self.assertEqual(hdrs.get("Content-Type"), "text/html; charset=utf-8")
            self.assertIn("HTTP HTML Report", raw.decode("utf-8"))

    def test_http_validation_errors(self):
        st, _, raw = self._request("POST", "/api/export/csv", {"datasets": ["invalid_ds"]})
        self.assertEqual(st, 400)
        self.assertFalse(json.loads(raw.decode("utf-8"))["ok"])

        st2, _, raw2 = self._request("POST", "/api/export/report", {"format": "docx"})
        self.assertEqual(st2, 400)
        self.assertFalse(json.loads(raw2.decode("utf-8"))["ok"])

        st3, _, _ = self._request("GET", "/api/doc?name=../../.local/lab-admin")
        self.assertEqual(st3, 404)


if __name__ == "__main__":
    unittest.main()
