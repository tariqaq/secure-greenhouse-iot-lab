#!/usr/bin/env python3
"""Smart Greenhouse Control Panel — non-blocking stdlib HTTP server."""

from collections import deque
import base64
from concurrent.futures import ThreadPoolExecutor
import ctypes
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import select
import socket
import struct
import subprocess
import sys
import threading
import time
from urllib.parse import parse_qs, urlparse

try:
    from . import archive, events, exporters, security_checks
except ImportError:
    import archive
    import events
    import exporters
    import security_checks

HOST = "127.0.0.1"
PORT = 8788
VM_STALE_SECONDS = 15
LOG_TAIL_BYTES = 262144
BASE_DIR = Path(__file__).resolve().parent
REPO_ROOT = BASE_DIR.parent.parent
PKI_DIR = REPO_ROOT / ".local" / "pki"
SSH_KEY = REPO_ROOT / ".local" / "lab-admin"
KNOWN_HOSTS = REPO_ROOT / ".local" / "known_hosts"

TELEMETRY_HISTORY_MAXLEN = 2000
EXPORT_LOG_MAXLEN = 500
STATE_PROC_LOG_TAIL = 30
STATE_EXT_LOG_TAIL = {
    "mosquitto": 80,
    "nginx_onem2m": 60,
    "ubuntu_auth": 40,
    "docker_monitoring": 40,
}
DEVICE_ZONES = {
    "sensor01": "Zone A",
    "sensor02b": "Zone B",
}
MAX_JSON_BODY_BYTES = 262144
MAX_EVENT_CLIENTS = 16
EVENT_KEEPALIVE_SECONDS = 10

VENV_PYTHON = REPO_ROOT / ".local" / "Scripts" / "python.exe"
PYTHON_BIN = str(VENV_PYTHON if VENV_PYTHON.exists() else Path(sys.executable))

ALLOWED_DOCS = {
    "README.md": REPO_ROOT / "README.md",
    "docs/PROPOSAL_SMART_GREENHOUSE.md": REPO_ROOT / "docs" / "PROPOSAL_SMART_GREENHOUSE.md",
    "docs/LAB_AUDIT_REPORT.md": REPO_ROOT / "docs" / "LAB_AUDIT_REPORT.md",
    "docs/REPRODUCIBLE_SETUP.md": REPO_ROOT / "docs" / "REPRODUCIBLE_SETUP.md",
    "docs/LAB1_BASELINE.md": REPO_ROOT / "docs" / "LAB1_BASELINE.md",
    "docs/LAB2_RTM.md": REPO_ROOT / "docs" / "LAB2_RTM.md",
    "docs/LAB3_ANSWERS.md": REPO_ROOT / "docs" / "LAB3_ANSWERS.md",
    "docs/LAB4_5_ANSWERS.md": REPO_ROOT / "docs" / "LAB4_5_ANSWERS.md",
    "docs/LAB6_THREAT_MODEL.md": REPO_ROOT / "docs" / "LAB6_THREAT_MODEL.md",
    "docs/INCIDENT_PLAYBOOK.md": REPO_ROOT / "docs" / "INCIDENT_PLAYBOOK.md",
    "docs/GREENHOUSE_DESIGN.md": REPO_ROOT / "docs" / "GREENHOUSE_DESIGN.md",
    "docs/MINI_PROJECT_REPORT_APPENDICES.md": REPO_ROOT / "docs" / "MINI_PROJECT_REPORT_APPENDICES.md",
}

PROBES = [
    {"id": "mosquitto_8883", "label": "Mosquitto mTLS", "host": "192.168.56.1", "port": 8883, "local_listen": True},
    {"id": "mosquitto_1883", "label": "Plaintext MQTT", "host": "192.168.56.1", "port": 1883, "expect_closed": True, "local_listen": True},
    {"id": "vm_ssh", "label": "Ubuntu VM SSH", "host": "192.168.56.10", "port": 22},
    {"id": "nginx_8443", "label": "Nginx mTLS / Mobius", "host": "192.168.56.10", "port": 8443},
    {"id": "grafana_3000", "label": "Grafana", "host": "127.0.0.1", "port": 3000, "url": "http://127.0.0.1:3000"},
    {"id": "nodered_1880", "label": "Node-RED", "host": "127.0.0.1", "port": 1880, "url": "http://127.0.0.1:1880"},
]

STATIC_FILES = {
    "/": (BASE_DIR / "index.html", "text/html; charset=utf-8"),
    "/index.html": (BASE_DIR / "index.html", "text/html; charset=utf-8"),
    "/styles.css": (BASE_DIR / "styles.css", "text/css; charset=utf-8"),
    "/motion.css": (BASE_DIR / "motion.css", "text/css; charset=utf-8"),
    "/acrylic.css": (BASE_DIR / "acrylic.css", "text/css; charset=utf-8"),
    "/scene3d.js": (BASE_DIR / "scene3d.js", "application/javascript; charset=utf-8"),
    "/minimal.js": (BASE_DIR / "minimal.js", "application/javascript; charset=utf-8"),
    "/greenhouse_model.js": (BASE_DIR / "greenhouse_model.js", "application/javascript; charset=utf-8"),
    "/farm_fields.js": (BASE_DIR / "farm_fields.js", "application/javascript; charset=utf-8"),
    "/farm_buildings.js": (BASE_DIR / "farm_buildings.js", "application/javascript; charset=utf-8"),
    "/app.js": (BASE_DIR / "app.js", "application/javascript; charset=utf-8"),
    **{f"/{name}": (BASE_DIR / name, "application/javascript; charset=utf-8") for name in (
        "vendor/three.module.min.js", "vendor/addons/controls/OrbitControls.js",
        "vendor/addons/utils/BufferGeometryUtils.js")},
    **{f"/fonts/{name}": (BASE_DIR / "fonts" / name, "font/woff2") for name in (
        "google-sans-latin.woff2", "google-sans-code-latin.woff2", "inter-latin.woff2")},
    "/docs/Lab7_IoT_Security_Monitoring_and_Incident_Response.pdf": (REPO_ROOT / "docs" / "Lab7_IoT_Security_Monitoring_and_Incident_Response.pdf", "application/pdf"),
}

MOSQUITTO_LOG_CANDIDATES = [
    Path(r"C:\ProgramData\greenhouse-lab\mosquitto.log"),
    Path(r"C:\ProgramData\mosquitto\log\mosquitto.log"),
    Path(r"C:\Program Files\mosquitto\mosquitto.log"),
    Path(r"C:\mosquitto\log\mosquitto.log"),
]

VM_COLLECT_PY = """
from collections import deque
import json, os, shutil, signal, subprocess, sys, threading, time
dk, dm = [], []
lock, follow, nr = threading.Lock(), {'nginx': False, 'nodered': False}, None
def emit(obj):
    with lock:
        try:
            print(json.dumps(obj), flush=True)
        except OSError:
            quit()
def quit(*_):
    if nr is not None and nr.poll() is None:
        nr.terminate()
        try:
            nr.wait(3)
        except Exception:
            pass
    os._exit(0)
def watch_stdin():
    sys.stdin.buffer.read()
    quit()
def follow_nginx():
    p, f, buf, end = '/var/log/nginx/onem2m.json', None, b'', 2
    while True:
        try:
            if f:
                buf += f.read()
                *lines, buf = buf.split(b'\\n')
                for l in lines:
                    emit({'event': 'nginx', 'line': l.decode('utf-8', 'replace')})
            s = os.stat(p)
            if f is None or s.st_ino != os.fstat(f.fileno()).st_ino or s.st_size < f.tell():
                if f:
                    f.close()
                f, buf = open(p, 'rb'), b''
                f.seek(0, end)
                end = 0
            follow['nginx'] = True
        except OSError:
            follow['nginx'] = False
        time.sleep(0.2)
def follow_nodered():
    global nr
    while True:
        try:
            nr = subprocess.Popen(['sudo', '-n', 'docker', 'logs', '-f', '--since', '0s', 'monitoring-nodered-1'],
                stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, start_new_session=True)
            for l in nr.stdout:
                if b'[function:Detect attacks]' in l:
                    emit({'event': 'nodered', 'line': l.decode('utf-8', 'replace').rstrip()})
            nr.wait()
        except OSError:
            pass
        time.sleep(3)
def read_cpu():
    parts = open('/proc/stat').readline().split()[1:]
    vals = [int(x) for x in parts[:8]]
    idle = vals[3] + vals[4]
    return idle, sum(vals)
def cmd(a, timeout=2.5):
    try:
        return subprocess.check_output(a, stderr=subprocess.DEVNULL, text=True, timeout=timeout).strip()
    except subprocess.CalledProcessError as e:
        # is-active prints the state of a stopped service and exits with 3
        return e.output.strip() if a[0] == 'systemctl' else ''
    except Exception:
        return ''
def tail(p, n=500):
    try:
        with open(p, 'r', errors='replace') as f:
            return [x.rstrip() for x in deque(f, maxlen=n)]
    except Exception:
        return []
def docker():
    rows = [r.split('|', 2) for r in cmd(['sudo', '-n', 'docker', 'ps', '--format', '{{.Names}}|{{.Status}}|{{.Image}}']).splitlines()]
    logs = cmd(['sudo', '-n', 'docker', 'logs', '--tail', '500', 'monitoring-nodered-1'], timeout=3.5).splitlines()
    return [{'name': r[0], 'status': r[1], 'image': r[2]} for r in rows if len(r) == 3], [l for l in logs if l]
signal.signal(signal.SIGTERM, quit)
signal.signal(signal.SIGHUP, quit)
for t in (watch_stdin, follow_nginx, follow_nodered):
    threading.Thread(target=t, daemon=True).start()
tick = 0
while True:
    if tick % 10 == 0:
        dk, dm = docker()
    tick += 1
    try:
        i1, t1 = read_cpu()
        time.sleep(0.2)
        i2, t2 = read_cpu()
        dt = max(1, t2 - t1)
        cpu_pct = round(max(0.0, min(100.0, (1.0 - (i2 - i1) / dt) * 100.0)), 1)
    except Exception:
        cpu_pct = None
    up = open('/proc/uptime').read().split()[0]
    la = open('/proc/loadavg').read().split()[:3]
    if cpu_pct is None:
        cpu_pct = min(100.0, round(float(la[0]) * 25.0, 1))
    mi = {}
    for l in open('/proc/meminfo'):
        if ':' in l:
            mi[l.split(':')[0]] = int(l.split()[1])
    tot = round(mi.get('MemTotal', 0) / 1024)
    avail = round(mi.get('MemAvailable', 0) / 1024)
    used = max(0, tot - avail)
    ram_pct = round((used * 100.0 / tot), 1) if tot > 0 else 0.0
    du = shutil.disk_usage('/')
    disk_pct = round(du.used * 100.0 / du.total, 1)
    disk_used_gb = round(du.used / (1024 ** 3), 1)
    disk_total_gb = round(du.total / (1024 ** 3), 1)
    svcs = {s: (cmd(['systemctl', 'is-active', s]) or 'unknown') for s in ('nginx', 'mobius', 'mysql', 'fail2ban', 'ufw', 'docker', 'greenhouse-logshipper')}
    ng = tail('/var/log/nginx/onem2m.json', 500)
    au = tail('/var/log/auth.log', 500) or [l for l in cmd(['journalctl', '-u', 'ssh', '-n', '200', '--no-pager']).splitlines() if l]
    emit({
        'follow': dict(follow, nodered=nr is not None and nr.poll() is None),
        'cpu_pct': cpu_pct, 'uptime_s': int(float(up)), 'load_avg': la,
        'ram_used_mb': used, 'ram_total_mb': tot, 'ram_pct': ram_pct,
        'disk_pct': disk_pct, 'disk_used_gb': disk_used_gb, 'disk_total_gb': disk_total_gb,
        'services': svcs, 'docker': dk,
        'logs': {'nginx_onem2m': ng[-500:], 'ubuntu_auth': au[-500:], 'docker_monitoring': dm[-500:]}
    })
    time.sleep(3)
""".strip()


def local_now_hms() -> str:
    return datetime.now().strftime("%H:%M:%S")


class FILETIME(ctypes.Structure):
    _fields_ = [("dwLowDateTime", ctypes.c_ulong), ("dwHighDateTime", ctypes.c_ulong)]


def _ft_to_int(ft: FILETIME) -> int:
    return (ft.dwHighDateTime << 32) | ft.dwLowDateTime


def _is_local_tcp_listening(host: str, port: int):
    """Check local Windows TCP listening sockets via GetTcpTable without opening a connection."""
    if sys.platform != "win32":
        return None
    try:
        iphlpapi = ctypes.windll.iphlpapi
        size = ctypes.c_ulong(0)
        rc = iphlpapi.GetTcpTable(None, ctypes.byref(size), False)
        if rc not in (0, 122) or size.value == 0:
            return None
        for _ in range(2):
            buf = (ctypes.c_ubyte * size.value)()
            rc = iphlpapi.GetTcpTable(ctypes.byref(buf), ctypes.byref(size), False)
            if rc != 122:
                break
        if rc != 0:
            return None
        num = struct.unpack_from("<I", buf, 0)[0]
        for i in range(num):
            state, local_addr, local_port, _, _ = struct.unpack_from("<IIIII", buf, 4 + i * 20)
            if state == 2 and socket.ntohs(local_port & 0xFFFF) == port:
                ip = socket.inet_ntoa(struct.pack("<I", local_addr))
                if ip in (host, "0.0.0.0"):
                    return True
        return False
    except Exception:
        return None


class MEMORYSTATUSEX(ctypes.Structure):
    _fields_ = [
        ("dwLength", ctypes.c_ulong),
        ("dwMemoryLoad", ctypes.c_ulong),
        ("ullTotalPhys", ctypes.c_ulonglong),
        ("ullAvailPhys", ctypes.c_ulonglong),
        ("ullTotalPageFile", ctypes.c_ulonglong),
        ("ullAvailPageFile", ctypes.c_ulonglong),
        ("ullTotalVirtual", ctypes.c_ulonglong),
        ("ullAvailVirtual", ctypes.c_ulonglong),
        ("sullAvailExtendedVirtual", ctypes.c_ulonglong),
    ]


class ProcessManager:
    def __init__(self):
        self.lock = threading.Lock()
        self.mode = "virtual"
        self.procs = {"sensor01": None, "sensor02b": None, "bridge": None}
        self.telemetry = {"sensor01": None, "sensor02b": None}
        self.last_seen_ts = {"sensor01": None, "sensor02b": None}
        self.telemetry_history = deque(maxlen=TELEMETRY_HISTORY_MAXLEN)
        self.bridge_stats = {"forwarded": 0, "rejected": 0, "failed": 0, "last_device": None, "last_ts": None,
                             "started_ts": None}
        self.logs = deque(maxlen=EXPORT_LOG_MAXLEN)
        self.stream_logs = {
            "sensor01": deque(maxlen=EXPORT_LOG_MAXLEN),
            "sensor02b": deque(maxlen=EXPORT_LOG_MAXLEN),
            "bridge": deque(maxlen=EXPORT_LOG_MAXLEN),
        }
        self.structured_stream_logs = {
            "sensor01": deque(maxlen=EXPORT_LOG_MAXLEN),
            "sensor02b": deque(maxlen=EXPORT_LOG_MAXLEN),
            "bridge": deque(maxlen=EXPORT_LOG_MAXLEN),
        }
        self._log("system", "Control panel initialized")

    def _log(self, source: str, message: str, data_source: str = "virtual"):
        now_ts = time.time()
        entry = f"{local_now_hms()} [{source}] {message}"
        self.logs.append(entry)
        if source in self.stream_logs:
            self.stream_logs[source].append(entry)
            self.structured_stream_logs[source].append({
                "ts": now_ts,
                "source": source,
                "message": message,
                "raw": entry,
                "data_source": data_source,
            })

    def _record_telemetry_locked(self, target: str, parsed: dict, source: str = "virtual") -> dict:
        now_ts = time.time()
        raw_ts = parsed.get("ts")
        try:
            ts_val = float(raw_ts) if raw_ts is not None else now_ts
        except (TypeError, ValueError):
            ts_val = now_ts
        zone = DEVICE_ZONES.get(target, target)
        bridge_proc = self.procs.get("bridge")
        bridge_running = bridge_proc is not None and bridge_proc.poll() is None
        reading = {
            "ts": ts_val,
            "device": target,
            "zone": zone,
            "temperature": parsed.get("temperature"),
            "hum": parsed.get("hum"),
            "unit": parsed.get("unit", "C"),
            "bridge_running": bridge_running,
            "source": source,
        }
        self.telemetry[target] = {
            "temperature": reading["temperature"],
            "hum": reading["hum"],
            "unit": reading["unit"],
            "ts": reading["ts"],
            "zone": zone,
            "last_seen_ts": now_ts,
        }
        if target == "sensor01":
            self.telemetry[target]["check"] = parsed.get("check")
        self.last_seen_ts[target] = now_ts
        self.telemetry_history.append(reading)
        return reading

    def record_telemetry(self, target: str, parsed: dict) -> dict:
        with self.lock:
            return self._record_telemetry_locked(target, parsed)

    def record_hardware(self, topic: str, payload: bytes):
        """An MQTT reading is the only source of sensor01 while the ESP32 replaces the simulator."""
        if self.mode != "esp32" or topic != "greenhouse/sensor01/telemetry":
            return
        try:
            src_dir = str(REPO_ROOT / "src")
            if src_dir not in sys.path:
                sys.path.append(src_dir)
            from bridge import is_number, validate_payload
            data = validate_payload(topic, payload, {"sensor01"})
        except (ImportError, ValueError):
            return
        # validate_payload drops the DHT11 values, so read them from the raw message
        extra = json.loads(payload)
        # The spike of the Defense Check uses the name sensor01, but it is no reading of the board
        if data["temperature"] == security_checks.SPIKE_C and "temp2" not in extra and CHECKS.status()["running"]:
            return
        temp2, hum2 = extra.get("temp2"), extra.get("hum2")
        if is_number(temp2) and is_number(hum2) and -40 <= temp2 <= 80 and 0 <= hum2 <= 100:
            data["check"] = {"temperature": temp2, "hum": hum2}
        with self.lock:
            if self.mode == "esp32":
                self._record_telemetry_locked("sensor01", data, "esp32")
                self._log("sensor01", f"T={data['temperature']}C H={data['hum']}%", "esp32")

    def clear_logs(self, stream: str = "all"):
        with self.lock:
            if stream == "all":
                self.logs.clear()
                for q in self.stream_logs.values():
                    q.clear()
                for q in self.structured_stream_logs.values():
                    q.clear()
            elif stream in self.stream_logs:
                self.stream_logs[stream].clear()
                self.structured_stream_logs[stream].clear()

    def _build_cmd_and_env(self, target: str):
        env = os.environ.copy()
        env["PYTHONUNBUFFERED"] = "1"
        ca = str(PKI_DIR / "ca.crt")
        if target == "sensor01":
            cert = security_checks.sensor_cert_name(PKI_DIR)
            env.update({
                "DEVICE_ID": "sensor01",
                "MQTT_HOST": "192.168.56.1",
                "MQTT_PORT": "8883",
                "MQTT_CA": ca,
                "MQTT_CERT": str(PKI_DIR / f"{cert}.crt"),
                "MQTT_KEY": str(PKI_DIR / f"{cert}.key"),
                "INTERVAL_SECONDS": "5",
            })
            return [PYTHON_BIN, str(REPO_ROOT / "src" / "simulator.py")], env
        if target == "sensor02b":
            env.update({
                "DEVICE_ID": "sensor02b",
                "MQTT_HOST": "192.168.56.1",
                "MQTT_PORT": "8883",
                "MQTT_CA": ca,
                "MQTT_CERT": str(PKI_DIR / "sensor02b.crt"),
                "MQTT_KEY": str(PKI_DIR / "sensor02b.key"),
                "INTERVAL_SECONDS": "5",
            })
            return [PYTHON_BIN, str(REPO_ROOT / "src" / "simulator.py")], env
        if target == "bridge":
            bridge_cert = str(PKI_DIR / "bridge.crt")
            bridge_key = str(PKI_DIR / "bridge.key")
            env.update({
                "ALLOWED_DEVICES": "sensor01,sensor02b",
                "MQTT_HOST": "192.168.56.1",
                "MQTT_PORT": "8883",
                "MQTT_CA": ca,
                "MQTT_CERT": bridge_cert,
                "MQTT_KEY": bridge_key,
                "CSE_BASE": "https://192.168.56.10:8443/Mobius",
                "CSE_CA": ca,
                "CSE_CERT": bridge_cert,
                "CSE_KEY": bridge_key,
            })
            return [PYTHON_BIN, str(REPO_ROOT / "src" / "bridge.py")], env
        raise ValueError(f"Unknown target: {target}")

    def _reader_loop(self, target: str, proc: subprocess.Popen):
        assert proc.stdout is not None
        for raw_line in proc.stdout:
            line = raw_line.strip()
            if not line:
                continue
            with self.lock:
                if target == "sensor01" and self.mode == "esp32":
                    continue  # last lines of a simulator that is being stopped
                if target in ("sensor01", "sensor02b"):
                    try:
                        parsed = json.loads(line)
                        if isinstance(parsed, dict) and "temperature" in parsed and "hum" in parsed:
                            self._record_telemetry_locked(target, parsed)
                            self._log(target, f"T={parsed['temperature']}C H={parsed['hum']}%")
                            continue
                    except ValueError:
                        pass
                elif target == "bridge":
                    item = events.parse_bridge(line)
                    HUB.emit(item)
                    if item:
                        key = {"accepted": "forwarded", "denied": "rejected", "failed": "failed"}[item["verdict"]]
                        self.bridge_stats[key] += 1
                        if key == "forwarded":
                            self.bridge_stats["last_device"] = item["source"]
                            self.bridge_stats["last_ts"] = time.time()
                self._log(target, line)
        rc = proc.wait()
        with self.lock:
            if self.procs.get(target) is proc:
                self._forget_locked(target)
            self._log(target, f"exited (code={rc})")

    def _forget_locked(self, target: str):
        self.procs[target] = None
        if target == "bridge":
            self.bridge_stats["started_ts"] = None

    def start(self, target: str) -> dict:
        if target == "all":
            targets = ["bridge", "sensor02b"] if self.mode == "esp32" else ["bridge", "sensor01", "sensor02b"]
            for t in targets:
                self.start(t)
            return {"ok": True, "started": targets}

        with self.lock:
            if target not in self.procs:
                return {"ok": False, "error": f"Unknown target: {target}"}
            if target == "sensor01" and self.mode == "esp32":
                return {"ok": False, "error": "Virtual sensor01 disabled in ESP32 Hardware mode"}
            existing = self.procs[target]
            if existing is not None and existing.poll() is None:
                return {"ok": True, "status": "already_running", "pid": existing.pid}
            cmd, env = self._build_cmd_and_env(target)
            proc = subprocess.Popen(
                cmd,
                cwd=str(REPO_ROOT),
                env=env,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                bufsize=1,
            )
            self.procs[target] = proc
            if target == "bridge":
                self.bridge_stats["started_ts"] = time.time()
            self._log(target, f"started (pid={proc.pid})")
            t = threading.Thread(target=self._reader_loop, args=(target, proc), daemon=True)
            t.start()
            return {"ok": True, "status": "started", "pid": proc.pid}

    def stop(self, target: str) -> dict:
        if target == "all":
            for t in ("sensor01", "sensor02b", "bridge"):
                self.stop(t)
            return {"ok": True, "stopped": ["sensor01", "sensor02b", "bridge"]}

        with self.lock:
            if target not in self.procs:
                return {"ok": False, "error": f"Unknown target: {target}"}
            proc = self.procs[target]
            if proc is None or proc.poll() is not None:
                self._forget_locked(target)
                return {"ok": True, "status": "already_stopped"}
            self._forget_locked(target)
            self._log(target, f"stopping (pid={proc.pid})")

        proc.terminate()
        try:
            proc.wait(timeout=3)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=2)
        return {"ok": True, "status": "stopped"}

    def set_mode(self, mode: str) -> dict:
        if mode not in ("virtual", "esp32"):
            return {"ok": False, "error": "mode must be 'virtual' or 'esp32'"}
        with self.lock:
            if mode != self.mode:
                self.telemetry["sensor01"] = None
                self.last_seen_ts["sensor01"] = None
            self.mode = mode
            self._log("mode", f"switched to {mode}")
        if mode == "esp32":
            self.stop("sensor01")
        return {"ok": True, "mode": mode}

    def _proc_info_locked(self) -> dict:
        proc_info = {}
        for name, proc in self.procs.items():
            running = proc is not None and proc.poll() is None
            proc_info[name] = {
                "running": running,
                "pid": proc.pid if running else None,
            }
        return proc_info

    def snapshot(self) -> dict:
        with self.lock:
            return {
                "mode": self.mode,
                "processes": self._proc_info_locked(),
                "telemetry": {k: (dict(v) if isinstance(v, dict) else v) for k, v in self.telemetry.items()},
                "last_seen_ts": dict(self.last_seen_ts),
                "telemetry_history_count": len(self.telemetry_history),
                "bridge": dict(self.bridge_stats),
                "logs": list(self.logs)[-STATE_PROC_LOG_TAIL:],
                "proc_streams": {k: list(v)[-STATE_PROC_LOG_TAIL:] for k, v in self.stream_logs.items()},
                "log_counts": {k: len(v) for k, v in self.stream_logs.items()},
            }

    def export_snapshot(self) -> dict:
        with self.lock:
            return {
                "mode": self.mode,
                "processes": self._proc_info_locked(),
                "telemetry": {k: (dict(v) if isinstance(v, dict) else v) for k, v in self.telemetry.items()},
                "last_seen_ts": dict(self.last_seen_ts),
                "telemetry_history": [dict(r) for r in self.telemetry_history],
                "telemetry_history_count": len(self.telemetry_history),
                "bridge": dict(self.bridge_stats),
                "logs": list(self.logs),
                "proc_streams": {k: list(v) for k, v in self.stream_logs.items()},
                "structured_proc_streams": {
                    k: [dict(item) for item in v] for k, v in self.structured_stream_logs.items()
                },
            }


VM_OFFLINE = {"online": False, "cpu_pct": 0.0, "ram_used_mb": 0, "ram_total_mb": 2048, "ram_pct": 0.0, "disk_pct": 0.0, "disk_used_gb": 0.0, "disk_total_gb": 0.0, "uptime_s": 0, "services": {}, "docker": []}


class TelemetryCache:
    """Non-blocking background collector so GET /api/state stays <20ms."""

    def __init__(self):
        self.lock = threading.Lock()
        self._prev_cpu_times = None
        self._cached_logshipper = False
        self.data = {
            "probes": [dict(p, up=False, latency_ms=None) for p in PROBES],
            "git": {"head": "unknown", "branch": "main"},
            "vm_stats": dict(VM_OFFLINE),
            "host_stats": {"cpu_pct": 0.0, "cpu_cores": os.cpu_count() or 0, "ram_pct": 0, "ram_used_gb": 0, "ram_total_gb": 0, "mosquitto_service": "unknown", "logshipper_running": False},
            "ext_logs": {
                "mosquitto": [],
                "nginx_onem2m": [],
                "ubuntu_auth": [],
                "docker_monitoring": [],
            },
            "collected_at": None,
        }
        self._cleared = {}
        self._vm_seen = None
        self._vm_proc = None
        self._vm_follow = {}
        self._stop = threading.Event()

    def start(self):
        threading.Thread(target=self._loop, daemon=True).start()
        threading.Thread(target=self._vm_loop, daemon=True).start()

    def stop(self):
        self._stop.set()
        if self._vm_proc is not None:
            self._vm_proc.kill()

    def clear_logs(self, stream: str = "all"):
        """Hide the lines collected so far; the log files themselves stay untouched."""
        with self.lock:
            for key, lines in self.data["ext_logs"].items():
                if stream in ("all", key) and lines:
                    self._cleared[key] = lines[-1]

    def _visible(self, key: str, lines: list) -> list:
        marker = self._cleared.get(key)
        if marker is not None and marker in lines:
            return lines[len(lines) - lines[::-1].index(marker):]
        return list(lines)

    def _vm_online(self) -> bool:
        return self._vm_seen is not None and time.monotonic() - self._vm_seen < VM_STALE_SECONDS

    def stage_online(self) -> dict:
        vm = self._vm_online()
        return {"platform": vm and bool(self._vm_follow.get("nginx")), "alert": vm and bool(self._vm_follow.get("nodered"))}

    def log_shipper_active(self) -> bool:
        with self.lock:
            services = self.data["vm_stats"].get("services") or {}
        return self._vm_online() and services.get("greenhouse-logshipper") == "active"

    def _probe_tcp(self, item: dict, timeout: float = 0.35) -> dict:
        start = time.perf_counter()
        ok = False
        if item["id"] == "vm_ssh" and self._vm_online():
            return {**item, "up": True, "expect_closed": False, "url": None, "latency_ms": None}
        listening = _is_local_tcp_listening(item["host"], item["port"]) if item.get("local_listen") else None
        if listening is not None:
            ok = listening
        else:
            sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            sock.settimeout(timeout)
            try:
                sock.connect((item["host"], item["port"]))
                ok = True
            except OSError:
                ok = False
            finally:
                sock.close()
        return {
            "id": item["id"],
            "label": item["label"],
            "host": item["host"],
            "port": item["port"],
            "up": ok,
            "expect_closed": bool(item.get("expect_closed", False)),
            "url": item.get("url"),
            # A look into the port table is no network delay
            "latency_ms": round((time.perf_counter() - start) * 1000, 1) if ok and listening is None else None,
        }

    def _probe_git(self) -> dict:
        try:
            head = subprocess.run(
                ["git", "rev-parse", "--short", "HEAD"],
                cwd=str(REPO_ROOT), capture_output=True, text=True, timeout=1.5, check=False,
            ).stdout.strip() or "unknown"
            branch = subprocess.run(
                ["git", "rev-parse", "--abbrev-ref", "HEAD"],
                cwd=str(REPO_ROOT), capture_output=True, text=True, timeout=1.5, check=False,
            ).stdout.strip() or "main"
            return {"head": head, "branch": branch}
        except Exception:
            return {"head": "unknown", "branch": "main"}

    def refresh_git(self) -> dict:
        info = self._probe_git()
        with self.lock:
            self.data["git"] = info
        return info

    def _collect_host_stats(self, check_logshipper: bool = True) -> dict:
        cpu_pct = 0.0
        try:
            idle_ft, kernel_ft, user_ft = FILETIME(), FILETIME(), FILETIME()
            if ctypes.windll.kernel32.GetSystemTimes(ctypes.byref(idle_ft), ctypes.byref(kernel_ft), ctypes.byref(user_ft)):
                cur = (_ft_to_int(idle_ft), _ft_to_int(kernel_ft), _ft_to_int(user_ft))
                if self._prev_cpu_times is not None:
                    d_idle = cur[0] - self._prev_cpu_times[0]
                    d_kernel = cur[1] - self._prev_cpu_times[1]
                    d_user = cur[2] - self._prev_cpu_times[2]
                    d_total = d_kernel + d_user
                    if d_total > 0:
                        cpu_pct = round(max(0.0, min(100.0, (1.0 - d_idle / d_total) * 100.0)), 1)
                self._prev_cpu_times = cur
        except Exception:
            pass

        ram_pct, used_gb, total_gb = 0, 0.0, 0.0
        try:
            mem = MEMORYSTATUSEX()
            mem.dwLength = ctypes.sizeof(MEMORYSTATUSEX)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(mem)):
                ram_pct = int(mem.dwMemoryLoad)
                total_gb = round(mem.ullTotalPhys / (1024 ** 3), 1)
                used_gb = round((mem.ullTotalPhys - mem.ullAvailPhys) / (1024 ** 3), 1)
        except Exception:
            pass

        mosq_svc = "unknown"
        try:
            res = subprocess.run(
                ["sc", "query", "mosquitto"],
                capture_output=True, text=True, timeout=1.5, check=False,
            )
            if "RUNNING" in res.stdout:
                mosq_svc = "running"
            elif "STOPPED" in res.stdout:
                mosq_svc = "stopped"
        except Exception:
            pass

        logshipper_running = self._cached_logshipper
        if check_logshipper:
            logshipper_running = False
            try:
                res = subprocess.run(
                    [
                        "powershell",
                        "-NoProfile",
                        "-Command",
                        "(Get-CimInstance Win32_Process -Filter \"Name LIKE 'python%'\" | Where-Object { $_.CommandLine -like '*logshipper.py*' }).Count -gt 0",
                    ],
                    capture_output=True, text=True, timeout=4.0, check=False,
                )
                logshipper_running = res.stdout.strip().lower() == "true"
            except Exception:
                pass
            self._cached_logshipper = logshipper_running

        return {
            "cpu_pct": cpu_pct,
            "cpu_cores": os.cpu_count() or 0,
            "ram_pct": ram_pct,
            "ram_used_gb": used_gb,
            "ram_total_gb": total_gb,
            "mosquitto_service": mosq_svc,
            "logshipper_running": logshipper_running,
        }

    def _collect_mosquitto_log(self) -> list:
        for path in MOSQUITTO_LOG_CANDIDATES:
            if path.exists():
                try:
                    with path.open("rb") as fh:
                        fh.seek(max(0, path.stat().st_size - LOG_TAIL_BYTES))
                        return fh.read().decode("utf-8", errors="replace").splitlines()[-EXPORT_LOG_MAXLEN:]
                except OSError:
                    continue
        return []

    def _vm_command(self) -> list:
        b64 = base64.b64encode(VM_COLLECT_PY.encode("utf-8")).decode("ascii")
        cmd = ["ssh", "-i", str(SSH_KEY), "-o", "BatchMode=yes", "-o", "ConnectTimeout=5",
               "-o", "ServerAliveInterval=4", "-o", "ServerAliveCountMax=3"]
        if KNOWN_HOSTS.exists():
            cmd += ["-o", "HostKeyAlias=greenhouse-installed", "-o", "UserKnownHostsFile=.local/known_hosts", "-o", "StrictHostKeyChecking=yes"]
        else:
            cmd += ["-o", "StrictHostKeyChecking=accept-new"]
        return cmd + ["labadmin@192.168.56.10", f"python3 -c \"import base64;exec(base64.b64decode('{b64}'))\""]

    def _store_vm(self, payload: dict):
        up_s = int(payload.get("uptime_s", 0))
        hrs, rem = divmod(up_s, 3600)
        keys = ("cpu_pct", "ram_used_mb", "ram_total_mb", "ram_pct", "disk_pct", "disk_used_gb", "disk_total_gb", "services", "docker")
        vm_stats = {**VM_OFFLINE, **{k: payload[k] for k in keys if k in payload}, "online": True, "uptime_s": up_s,
                    "uptime": f"{hrs}h {rem // 60}m", "load_avg": " ".join(payload.get("load_avg") or ["0", "0", "0"])}
        logs = payload.get("logs", {})
        with self.lock:
            self.data["vm_stats"] = vm_stats
            for key in ("nginx_onem2m", "ubuntu_auth", "docker_monitoring"):
                if key in logs:
                    self.data["ext_logs"][key] = list(logs[key])[-EXPORT_LOG_MAXLEN:]
            self._vm_follow = payload.get("follow") or {}
            self._vm_seen = time.monotonic()

    def _vm_line(self, line: str):
        payload = json.loads(line)
        kind = payload.get("event")
        if kind == "nginx":
            HUB.emit(events.parse_platform(payload["line"]))
        elif kind == "nodered":
            for item in events.parse_alerts(payload["line"]):
                HUB.emit(item)
        else:
            self._store_vm(payload)

    def _vm_loop(self):
        """Hold one SSH session open; a login per refresh would fill the VM's own auth log."""
        while not self._stop.is_set():
            if SSH_KEY.exists():
                try:
                    self._vm_proc = subprocess.Popen(
                        # The open stdin tells the VM program that this session is still wanted.
                        self._vm_command(), cwd=str(REPO_ROOT), stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                        stderr=subprocess.DEVNULL, text=True, encoding="utf-8", errors="replace",
                    )
                    for line in self._vm_proc.stdout:
                        try:
                            self._vm_line(line)
                        except (ValueError, TypeError, KeyError, AttributeError):
                            continue
                    self._vm_proc.wait()
                except OSError:
                    pass
                except Exception as exc:
                    print(f"Warning: VM collector: {type(exc).__name__}", flush=True)
                    self._vm_proc.kill()
            self._stop.wait(5)

    def _collect(self, tick: int):
        with ThreadPoolExecutor(max_workers=len(PROBES) + 1) as pool:
            probe_futs = [pool.submit(self._probe_tcp, p, 0.8) for p in PROBES]
            host_fut = pool.submit(self._collect_host_stats, tick % 6 == 0)
            probes = [f.result() for f in probe_futs]
            host_stats = host_fut.result()

        mosq_log = self._collect_mosquitto_log()
        with self.lock:
            self.data["probes"] = probes
            self.data["host_stats"] = host_stats
            self.data["ext_logs"]["mosquitto"] = mosq_log[-EXPORT_LOG_MAXLEN:]
            if not self._vm_online():
                self.data["vm_stats"] = dict(VM_OFFLINE)
            self.data["collected_at"] = datetime.now(timezone.utc).isoformat()

    def _loop(self):
        tick = 0
        while not self._stop.is_set():
            try:
                if tick == 0:
                    self.refresh_git()
                self._collect(tick)
            except Exception as exc:
                print(f"Warning: collector: {type(exc).__name__}", flush=True)
            tick += 1
            self._stop.wait(1.5)

    def get(self, compact: bool = True) -> dict:
        with self.lock:
            visible = {k: self._visible(k, v) for k, v in self.data["ext_logs"].items()}
            ext_logs = {k: v[-STATE_EXT_LOG_TAIL.get(k, 80):] for k, v in visible.items()} if compact else visible
            return {
                "probes": list(self.data["probes"]),
                "git": dict(self.data["git"]),
                "vm_stats": dict(self.data["vm_stats"]),
                "host_stats": dict(self.data["host_stats"]),
                "ext_logs": ext_logs,
                "log_counts": {k: len(v) for k, v in visible.items()},
                "collected_at": self.data["collected_at"],
            }

    def get_full(self) -> dict:
        return self.get(compact=False)


HUB = events.EventHub()
MANAGER = ProcessManager()
CACHE = TelemetryCache()  # main() starts the collectors
CHECKS = security_checks.SecurityCheckRunner(pki_dir=PKI_DIR, hub=HUB)
BROKER = events.BrokerWatcher(HUB, MOSQUITTO_LOG_CANDIDATES)
MQTT_EVENTS = None


def event_totals() -> dict:
    bridge = MANAGER.procs.get("bridge")
    return HUB.totals({
        "broker": BROKER.readable and _is_local_tcp_listening("192.168.56.1", 8883) is not False,
        "bridge": bridge is not None and bridge.poll() is None,
        "host": MQTT_EVENTS is not None and MQTT_EVENTS.is_connected() and CACHE.log_shipper_active(),
        **CACHE.stage_online(),
    })


def build_state() -> dict:
    snap = MANAGER.snapshot()
    cached = CACHE.get(compact=True)
    proc_streams = snap.pop("proc_streams")
    log_streams = {
        "sensor01": proc_streams.get("sensor01", []),
        "sensor02b": proc_streams.get("sensor02b", []),
        "bridge": proc_streams.get("bridge", []),
        "mosquitto": cached["ext_logs"].get("mosquitto", []),
        "nginx_onem2m": cached["ext_logs"].get("nginx_onem2m", []),
        "ubuntu_auth": cached["ext_logs"].get("ubuntu_auth", []),
        "docker_monitoring": cached["ext_logs"].get("docker_monitoring", []),
    }
    snap["probes"] = cached["probes"]
    snap["git"] = cached["git"]
    snap["vm_stats"] = cached["vm_stats"]
    snap["host_stats"] = cached["host_stats"]
    snap["log_counts"].update(cached["log_counts"])
    snap["log_streams"] = log_streams
    snap["export_capabilities"] = exporters.get_export_capabilities()
    snap["event_totals"] = event_totals()
    chk_status = CHECKS.status()
    snap["check_running"] = chk_status["running"]
    snap["last_check"] = chk_status["last"]
    snap["timestamp"] = datetime.now(timezone.utc).isoformat()
    return snap


def build_export_context() -> dict:
    snap = MANAGER.export_snapshot()
    cached = CACHE.get_full()
    proc_streams = snap.pop("proc_streams")
    log_streams = {
        "sensor01": proc_streams.get("sensor01", []),
        "sensor02b": proc_streams.get("sensor02b", []),
        "bridge": proc_streams.get("bridge", []),
        "mosquitto": cached["ext_logs"].get("mosquitto", []),
        "nginx_onem2m": cached["ext_logs"].get("nginx_onem2m", []),
        "ubuntu_auth": cached["ext_logs"].get("ubuntu_auth", []),
        "docker_monitoring": cached["ext_logs"].get("docker_monitoring", []),
    }
    snap["probes"] = cached["probes"]
    snap["git"] = CACHE.refresh_git()
    snap["vm_stats"] = cached["vm_stats"]
    snap["host_stats"] = cached["host_stats"]
    snap["log_streams"] = log_streams
    snap["ext_logs"] = cached["ext_logs"]
    snap["export_capabilities"] = exporters.get_export_capabilities()
    snap["timestamp"] = datetime.now(timezone.utc).isoformat()
    return snap


class ControlPanelHandler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        pass

    def _send(self, code: int, content_type: str, body: bytes, extra_headers: dict | None = None):
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _send_download(
        self,
        code: int,
        content_type: str,
        body: bytes,
        filename: str | None = None,
        disposition: str = "attachment",
    ):
        headers = {}
        if filename:
            safe_name = re.sub(r"[^A-Za-z0-9._-]", "_", Path(filename).name)
            headers["Content-Disposition"] = f'{disposition}; filename="{safe_name}"'
            headers["X-Export-Filename"] = safe_name
        self._send(code, content_type, body, extra_headers=headers)

    def _send_json(self, code: int, obj: dict):
        self._send(code, "application/json; charset=utf-8", json.dumps(obj).encode("utf-8"))

    def _read_json_body(self) -> dict:
        raw_len = self.headers.get("Content-Length", "0") or "0"
        length = int(raw_len)
        if length < 0 or length > MAX_JSON_BODY_BYTES:
            raise ValueError(f"Request body exceeds limit ({MAX_JSON_BODY_BYTES} bytes)")
        if length == 0:
            return {}
        parsed = json.loads(self.rfile.read(length).decode("utf-8"))
        if not isinstance(parsed, dict):
            raise ValueError("JSON body must be an object")
        return parsed

    def _is_own_host(self) -> bool:
        """True if the Host header names this computer. Another name is refused (DNS rebinding)."""
        ports = {PORT, self.server.server_address[1]}
        return self.headers.get("Host", "").lower() in {f"{n}:{p}" for n in ("127.0.0.1", "localhost") for p in ports}

    def _is_same_site(self) -> bool:
        """Refuse requests that another website makes through this browser."""
        origin = self.headers.get("Origin")
        return self._is_own_host() and (origin is None or urlparse(origin).netloc == self.headers["Host"])

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path.startswith("/api/") and not self._is_own_host():
            self._send_json(403, {"error": "Forbidden host"})
            return
        if parsed.path in STATIC_FILES:
            fpath, ctype = STATIC_FILES[parsed.path]
            if not fpath.exists():
                self._send_json(404, {"error": "Static file not found"})
                return
            self._send(200, ctype, fpath.read_bytes())
        elif parsed.path == "/api/state":
            self._send_json(200, build_state())
        elif parsed.path == "/api/checks":
            chk_status = CHECKS.status()
            self._send_json(200, {
                "running": chk_status["running"],
                "last": chk_status["last"],
                "checks": security_checks.list_checks(),
            })
        elif parsed.path == "/api/events":
            self._stream_events()
        elif parsed.path == "/api/doc":
            qs = parse_qs(parsed.query)
            name = (qs.get("name") or [""])[0]
            doc_path = ALLOWED_DOCS.get(name)
            if not doc_path or not doc_path.exists():
                self._send_json(404, {"error": "Document not found"})
                return
            self._send_json(200, {"name": name, "content": doc_path.read_text(encoding="utf-8")})
        else:
            self._send_json(404, {"error": "Not found"})

    def _peer_closed(self) -> bool:
        try:
            return bool(select.select([self.connection], [], [], 0)[0]) and not self.connection.recv(1, socket.MSG_PEEK)
        except OSError:
            return True

    def _stream_events(self):
        slots = self.server.event_slots
        if not slots.acquire(blocking=False):
            self._send_json(503, {"error": "Too many event clients"})
            return
        try:
            try:
                last = int(self.headers.get("Last-Event-ID", ""))
            except ValueError:
                last = HUB.last_id
            if last > HUB.last_id:  # the panel restarted and counts from 1 again
                last = 0
            self.close_connection = True
            self.connection.settimeout(EVENT_KEEPALIVE_SECONDS)
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(b"retry: 2000\n\n")
            written = time.monotonic()
            while not self._peer_closed():
                found = HUB.after(last, timeout=1.0)
                if found:
                    self.wfile.write("".join(f"id: {e['id']}\ndata: {json.dumps(e)}\n\n" for e in found).encode("utf-8"))
                    last = found[-1]["id"]
                elif time.monotonic() - written >= EVENT_KEEPALIVE_SECONDS:
                    self.wfile.write(b": keep-alive\n\n")
                else:
                    continue
                written = time.monotonic()
        except OSError:
            pass
        finally:
            slots.release()

    def do_POST(self):
        parsed = urlparse(self.path)
        try:
            body = self._read_json_body()
        except ValueError as exc:
            self._send_json(400, {"ok": False, "error": str(exc) or "Invalid JSON"})
            return

        if not self._is_same_site():
            self._send_json(403, {"ok": False, "error": "Request came from another site"})
            return

        if parsed.path == "/api/control":
            target = body.get("target", "")
            action = body.get("action", "")
            if action == "start":
                res = MANAGER.start(target)
            elif action == "stop":
                res = MANAGER.stop(target)
            else:
                res = {"ok": False, "error": "action must be 'start' or 'stop'"}
            self._send_json(200 if res.get("ok") else 400, res)
        elif parsed.path == "/api/mode":
            res = MANAGER.set_mode(body.get("mode", ""))
            self._send_json(200 if res.get("ok") else 400, res)
        elif parsed.path == "/api/logs/clear":
            MANAGER.clear_logs(body.get("stream", "all"))
            CACHE.clear_logs(body.get("stream", "all"))
            self._send_json(200, {"ok": True})
        elif parsed.path == "/api/check":
            code, res = CHECKS.start(body.get("id", ""))
            self._send_json(code, res)
        elif parsed.path == "/api/export/csv":
            try:
                payload, ctype, filename = exporters.export_csv(build_export_context(), body)
            except ValueError as exc:
                self._send_json(400, {"ok": False, "error": str(exc)})
                return
            self._send_download(200, ctype, payload, filename=filename, disposition="attachment")
        elif parsed.path == "/api/export/report":
            try:
                payload, ctype, filename = exporters.export_report(build_export_context(), body)
            except ValueError as exc:
                self._send_json(400, {"ok": False, "error": str(exc)})
                return
            except RuntimeError as exc:
                status = 503 if "not found" in str(exc).lower() else 500
                self._send_json(status, {"ok": False, "error": str(exc)})
                return
            disp = "attachment" if ctype.startswith("application/pdf") else "inline"
            self._send_download(200, ctype, payload, filename=filename, disposition=disp)
        else:
            self._send_json(404, {"error": "Not found"})


class PanelServer(ThreadingHTTPServer):
    allow_reuse_address = False
    request_queue_size = 64  # the default of 5 refuses connections when a page asks for all its files at once

    def __init__(self, *args, **kwargs):
        self.event_slots = threading.BoundedSemaphore(MAX_EVENT_CLIENTS)
        super().__init__(*args, **kwargs)

    def server_bind(self):
        if sys.platform == "win32":
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def kill_children_on_exit():
    """Put this process in a Windows job, so sensors and the bridge end even if the panel is killed."""
    if sys.platform != "win32":
        return None

    class Limits(ctypes.Structure):  # JOBOBJECT_EXTENDED_LIMIT_INFORMATION
        _fields_ = [
            ("times", ctypes.c_int64 * 2), ("flags", ctypes.c_uint32), ("working_set", ctypes.c_size_t * 2),
            ("process_limit", ctypes.c_uint32), ("affinity", ctypes.c_size_t), ("classes", ctypes.c_uint32 * 2),
            ("io", ctypes.c_uint64 * 6), ("memory", ctypes.c_size_t * 4),
        ]

    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    k32.CreateJobObjectW.restype = k32.GetCurrentProcess.restype = ctypes.c_void_p
    k32.SetInformationJobObject.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_void_p, ctypes.c_uint32]
    k32.AssignProcessToJobObject.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
    job = k32.CreateJobObjectW(None, None)
    limits = Limits(flags=0x2000)  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    if not (job and k32.SetInformationJobObject(job, 9, ctypes.byref(limits), ctypes.sizeof(limits))
            and k32.AssignProcessToJobObject(job, k32.GetCurrentProcess())):
        print("Warning: sensors may keep running if the panel is killed", flush=True)
    return job


def main():
    try:
        server = PanelServer((HOST, PORT), ControlPanelHandler)
    except OSError:
        raise SystemExit(f"Port {PORT} is already in use. Is the panel already running?")
    kill_children_on_exit()
    global MQTT_EVENTS
    log_archive = archive.Archive()
    HUB.sink = log_archive.add_event
    CACHE.start()
    BROKER.start()
    # A setup package from before 30 December 2026 has no certificate for the panel
    own = "panel" if all((PKI_DIR / f"panel.{ext}").is_file() for ext in ("crt", "key")) else "dashboard"
    MQTT_EVENTS = events.start_subscriber(HUB, MANAGER.record_hardware, log_archive.add, "192.168.56.1", 8883,
                                          PKI_DIR / "ca.crt", PKI_DIR / f"{own}.crt", PKI_DIR / f"{own}.key")
    print(f"Smart Greenhouse Control Panel listening on http://{HOST}:{PORT}", flush=True)
    try:
        server.serve_forever()
    finally:
        MANAGER.stop("all")


if __name__ == "__main__":
    main()
