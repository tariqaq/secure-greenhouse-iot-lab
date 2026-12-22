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
import socket
import struct
import subprocess
import sys
import threading
import time
from urllib.parse import parse_qs, urlparse

HOST = "127.0.0.1"
PORT = 8788
BASE_DIR = Path(__file__).resolve().parent
REPO_ROOT = BASE_DIR.parent.parent
INDEX_FILE = BASE_DIR / "index.html"
PKI_DIR = REPO_ROOT / ".local" / "pki"
SSH_KEY = REPO_ROOT / ".local" / "lab-admin"
KNOWN_HOSTS = REPO_ROOT / ".local" / "known_hosts"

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
    "docs/LAB7_ANSWERS.md": REPO_ROOT / "docs" / "LAB7_ANSWERS.md",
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
    "/scene3d.js": (BASE_DIR / "scene3d.js", "application/javascript; charset=utf-8"),
    "/app.js": (BASE_DIR / "app.js", "application/javascript; charset=utf-8"),
}

MOSQUITTO_LOG_CANDIDATES = [
    Path(r"C:\ProgramData\greenhouse-lab\mosquitto.log"),
    Path(r"C:\ProgramData\mosquitto\log\mosquitto.log"),
    Path(r"C:\Program Files\mosquitto\mosquitto.log"),
    Path(r"C:\mosquitto\log\mosquitto.log"),
    REPO_ROOT / ".local" / "evidence" / "lab3-broker" / "mosquitto-tail.log",
]

VM_COLLECT_PY = """
import json, shutil, subprocess, time
def read_cpu():
    parts = open('/proc/stat').readline().split()[1:]
    vals = [int(x) for x in parts[:8]]
    idle = vals[3] + vals[4]
    return idle, sum(vals)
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
def cmd(a, timeout=2.5):
    try:
        return subprocess.check_output(a, stderr=subprocess.DEVNULL, text=True, timeout=timeout).strip()
    except Exception:
        return ''
svcs = {s: (cmd(['systemctl', 'is-active', s]) or 'unknown') for s in ('nginx', 'mobius', 'mysql', 'fail2ban', 'ufw', 'docker', 'greenhouse-logshipper')}
dk_raw = [l for l in cmd(['sudo', '-n', 'docker', 'ps', '--format', '{{.Names}}|{{.Status}}|{{.Image}}']).splitlines() if l]
dk = []
for row in dk_raw:
    p = row.split('|', 2)
    if len(p) == 3:
        dk.append({'name': p[0], 'status': p[1], 'image': p[2]})
def tail(p, n=60):
    try:
        with open(p, 'r', errors='replace') as f:
            return [x.rstrip() for x in f.readlines()[-n:]]
    except Exception:
        return []
ng = tail('/var/log/nginx/onem2m.json', 60)
au = tail('/var/log/auth.log', 40) or [l for l in cmd(['journalctl', '-u', 'ssh', '-n', '30', '--no-pager']).splitlines() if l]
dm = [l for l in cmd(['sudo', '-n', 'docker', 'logs', '--tail', '40', 'monitoring-nodered-1'], timeout=3.0).splitlines() if l]
print(json.dumps({
    'cpu_pct': cpu_pct, 'uptime_s': int(float(up)), 'load_avg': la,
    'ram_used_mb': used, 'ram_total_mb': tot, 'ram_pct': ram_pct,
    'disk_pct': disk_pct, 'disk_used_gb': disk_used_gb, 'disk_total_gb': disk_total_gb,
    'services': svcs, 'docker': dk,
    'logs': {'nginx_onem2m': ng[-60:], 'ubuntu_auth': au[-40:], 'docker_monitoring': dm[-40:]}
}))
""".strip()


def utc_now_hms() -> str:
    return datetime.now(timezone.utc).strftime("%H:%M:%S")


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
        self.bridge_stats = {"forwarded": 0, "rejected": 0, "last_device": None, "last_ts": None}
        self.logs = deque(maxlen=30)
        self.stream_logs = {
            "sensor01": deque(maxlen=30),
            "sensor02b": deque(maxlen=30),
            "bridge": deque(maxlen=30),
        }
        self._log("system", "Control panel initialized")

    def _log(self, source: str, message: str):
        entry = f"{utc_now_hms()} [{source}] {message}"
        self.logs.append(entry)
        if source in self.stream_logs:
            self.stream_logs[source].append(entry)

    def clear_logs(self, stream: str = "all"):
        with self.lock:
            if stream == "all":
                self.logs.clear()
                for q in self.stream_logs.values():
                    q.clear()
            elif stream in self.stream_logs:
                self.stream_logs[stream].clear()

    def _build_cmd_and_env(self, target: str):
        env = os.environ.copy()
        env["PYTHONUNBUFFERED"] = "1"
        ca = str(PKI_DIR / "ca.crt")
        if target == "sensor01":
            env.update({
                "DEVICE_ID": "sensor01",
                "MQTT_HOST": "192.168.56.1",
                "MQTT_PORT": "8883",
                "MQTT_CA": ca,
                "MQTT_CERT": str(PKI_DIR / "sensor01.crt"),
                "MQTT_KEY": str(PKI_DIR / "sensor01.key"),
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
                if target in ("sensor01", "sensor02b"):
                    try:
                        parsed = json.loads(line)
                        if isinstance(parsed, dict) and "temperature" in parsed and "hum" in parsed:
                            self.telemetry[target] = {
                                "temperature": parsed.get("temperature"),
                                "hum": parsed.get("hum"),
                                "unit": parsed.get("unit", "C"),
                                "ts": parsed.get("ts"),
                            }
                            self._log(target, f"T={parsed['temperature']}C H={parsed['hum']}%")
                            continue
                    except ValueError:
                        pass
                elif target == "bridge":
                    if line.startswith("forwarded "):
                        dev = line.split(" ", 1)[1].strip()
                        self.bridge_stats["forwarded"] += 1
                        self.bridge_stats["last_device"] = dev
                        self.bridge_stats["last_ts"] = time.time()
                    elif line.startswith("rejected or failed:"):
                        self.bridge_stats["rejected"] += 1
                self._log(target, line)
        rc = proc.wait()
        with self.lock:
            if self.procs.get(target) is proc:
                self.procs[target] = None
            self._log(target, f"exited (code={rc})")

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
                self.procs[target] = None
                return {"ok": True, "status": "already_stopped"}
            self.procs[target] = None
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
            self.mode = mode
            self._log("mode", f"switched to {mode}")
        if mode == "esp32":
            self.stop("sensor01")
        return {"ok": True, "mode": mode}

    def snapshot(self) -> dict:
        with self.lock:
            proc_info = {}
            for name, proc in self.procs.items():
                running = proc is not None and proc.poll() is None
                proc_info[name] = {
                    "running": running,
                    "pid": proc.pid if running else None,
                }
            return {
                "mode": self.mode,
                "processes": proc_info,
                "telemetry": dict(self.telemetry),
                "bridge": dict(self.bridge_stats),
                "logs": list(self.logs),
                "proc_streams": {k: list(v) for k, v in self.stream_logs.items()},
            }


class TelemetryCache:
    """Non-blocking background collector so GET /api/state stays <20ms."""

    def __init__(self):
        self.lock = threading.Lock()
        self._prev_cpu_times = None
        self._cached_logshipper = False
        self._cached_git = {"head": "unknown", "branch": "main"}
        self.data = {
            "probes": [dict(p, up=False, latency_ms=None) for p in PROBES],
            "git": {"head": "unknown", "branch": "main"},
            "vm_stats": {"online": False, "cpu_pct": 0.0, "ram_used_mb": 0, "ram_total_mb": 3072, "ram_pct": 0.0, "disk_pct": 0.0, "disk_used_gb": 0.0, "disk_total_gb": 0.0, "uptime_s": 0, "services": {}, "docker": []},
            "host_stats": {"cpu_pct": 0.0, "cpu_cores": os.cpu_count() or 0, "ram_pct": 0, "ram_used_gb": 0, "ram_total_gb": 0, "mosquitto_service": "unknown", "logshipper_running": False},
            "ext_logs": {
                "mosquitto": [],
                "nginx_onem2m": [],
                "ubuntu_auth": [],
                "docker_monitoring": [],
            },
            "collected_at": None,
        }
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._loop, daemon=True)
        self._thread.start()

    def _probe_tcp(self, item: dict, timeout: float = 0.35) -> dict:
        start = time.perf_counter()
        ok = False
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
            "latency_ms": round((time.perf_counter() - start) * 1000, 1) if ok else None,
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
                    lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
                    return lines[-80:]
                except OSError:
                    continue
        return []

    def _collect_vm(self) -> tuple:
        if not SSH_KEY.exists():
            return {"online": False, "cpu_pct": 0.0, "ram_used_mb": 0, "ram_total_mb": 3072, "ram_pct": 0.0, "disk_pct": 0.0, "disk_used_gb": 0.0, "disk_total_gb": 0.0, "uptime_s": 0, "services": {}, "docker": []}, {}
        try:
            b64 = base64.b64encode(VM_COLLECT_PY.encode("utf-8")).decode("ascii")
            ssh_cmd = [
                "ssh", "-i", str(SSH_KEY),
                "-o", "BatchMode=yes",
                "-o", "ConnectTimeout=2",
            ]
            if KNOWN_HOSTS.exists():
                ssh_cmd.extend([
                    "-o", "HostKeyAlias=greenhouse-installed",
                    "-o", f"UserKnownHostsFile={KNOWN_HOSTS}",
                    "-o", "StrictHostKeyChecking=yes",
                ])
            else:
                ssh_cmd.extend(["-o", "StrictHostKeyChecking=accept-new"])
            ssh_cmd.extend([
                "labadmin@192.168.56.10",
                f"python3 -c \"import base64;exec(base64.b64decode('{b64}'))\"",
            ])
            res = subprocess.run(
                ssh_cmd,
                capture_output=True, text=True, timeout=6.0, check=False,
            )
            if res.returncode == 0 and res.stdout.strip():
                payload = json.loads(res.stdout.strip().splitlines()[-1])
                up_s = int(payload.get("uptime_s", 0))
                hrs, rem = divmod(up_s, 3600)
                mins = rem // 60
                load_vals = payload.get("load_avg") or ["0", "0", "0"]
                vm_stats = {
                    "online": True,
                    "cpu_pct": payload.get("cpu_pct", 0.0),
                    "ram_used_mb": payload.get("ram_used_mb", 0),
                    "ram_total_mb": payload.get("ram_total_mb", 3072),
                    "ram_pct": payload.get("ram_pct", 0.0),
                    "load_avg": " ".join(load_vals),
                    "disk_pct": payload.get("disk_pct", 0.0),
                    "disk_used_gb": payload.get("disk_used_gb", 0.0),
                    "disk_total_gb": payload.get("disk_total_gb", 0.0),
                    "uptime_s": up_s,
                    "uptime": f"{hrs}h {mins}m",
                    "services": payload.get("services", {}),
                    "docker": payload.get("docker", []),
                }
                return vm_stats, payload.get("logs", {})
        except Exception:
            pass
        return {"online": False, "cpu_pct": 0.0, "ram_used_mb": 0, "ram_total_mb": 3072, "ram_pct": 0.0, "disk_pct": 0.0, "disk_used_gb": 0.0, "disk_total_gb": 0.0, "uptime_s": 0, "services": {}, "docker": []}, {}

    def _loop(self):
        tick = 0
        while not self._stop.is_set():
            refresh_slow = (tick % 6 == 0)
            with ThreadPoolExecutor(max_workers=len(PROBES) + 2) as pool:
                probe_futs = [pool.submit(self._probe_tcp, p, 0.35) for p in PROBES]
                git_fut = pool.submit(self._probe_git) if refresh_slow else None
                host_fut = pool.submit(self._collect_host_stats, refresh_slow)
                probes = [f.result() for f in probe_futs]
                if git_fut is not None:
                    self._cached_git = git_fut.result()
                git_info = self._cached_git
                host_stats = host_fut.result()

            mosq_log = self._collect_mosquitto_log()
            vm_stats = None
            vm_logs = None
            if tick % 2 == 0:
                vm_stats, vm_logs = self._collect_vm()

            with self.lock:
                self.data["probes"] = probes
                self.data["git"] = git_info
                self.data["host_stats"] = host_stats
                self.data["ext_logs"]["mosquitto"] = mosq_log
                if vm_stats is not None:
                    self.data["vm_stats"] = vm_stats
                if vm_logs:
                    for key in ("nginx_onem2m", "ubuntu_auth", "docker_monitoring"):
                        if key in vm_logs:
                            self.data["ext_logs"][key] = vm_logs[key]
                self.data["collected_at"] = datetime.now(timezone.utc).isoformat()

            tick += 1
            self._stop.wait(1.5)

    def get(self) -> dict:
        with self.lock:
            return {
                "probes": list(self.data["probes"]),
                "git": dict(self.data["git"]),
                "vm_stats": dict(self.data["vm_stats"]),
                "host_stats": dict(self.data["host_stats"]),
                "ext_logs": {k: list(v) for k, v in self.data["ext_logs"].items()},
                "collected_at": self.data["collected_at"],
            }


MANAGER = ProcessManager()
CACHE = TelemetryCache()


def build_state() -> dict:
    snap = MANAGER.snapshot()
    cached = CACHE.get()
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
    snap["log_streams"] = log_streams
    snap["timestamp"] = datetime.now(timezone.utc).isoformat()
    return snap


class ControlPanelHandler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        pass

    def _send(self, code: int, content_type: str, body: bytes):
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _send_json(self, code: int, obj: dict):
        self._send(code, "application/json; charset=utf-8", json.dumps(obj).encode("utf-8"))

    def _read_json_body(self) -> dict:
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0 or length > 65536:
            return {}
        return json.loads(self.rfile.read(length).decode("utf-8"))

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path in STATIC_FILES:
            fpath, ctype = STATIC_FILES[parsed.path]
            if not fpath.exists():
                self._send_json(404, {"error": "Static file not found"})
                return
            self._send(200, ctype, fpath.read_bytes())
        elif parsed.path == "/api/state":
            self._send_json(200, build_state())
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

    def do_POST(self):
        parsed = urlparse(self.path)
        try:
            body = self._read_json_body()
        except ValueError:
            self._send_json(400, {"error": "Invalid JSON"})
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
            self._send_json(200, {"ok": True})
        else:
            self._send_json(404, {"error": "Not found"})


def main():
    server = ThreadingHTTPServer((HOST, PORT), ControlPanelHandler)
    print(f"Smart Greenhouse Control Panel listening on http://{HOST}:{PORT}", flush=True)
    try:
        server.serve_forever()
    finally:
        MANAGER.stop("all")


if __name__ == "__main__":
    main()
