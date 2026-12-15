#!/usr/bin/env python3
"""Smart Greenhouse Control Panel — local stdlib HTTP server."""

from collections import deque
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import socket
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

VENV_PYTHON = REPO_ROOT / ".local" / "Scripts" / "python.exe"
PYTHON_BIN = str(VENV_PYTHON if VENV_PYTHON.exists() else Path(sys.executable))

ALLOWED_DOCS = {
    "README.md": REPO_ROOT / "README.md",
    "docs/LAB7_ANSWERS.md": REPO_ROOT / "docs" / "LAB7_ANSWERS.md",
    "docs/INCIDENT_PLAYBOOK.md": REPO_ROOT / "docs" / "INCIDENT_PLAYBOOK.md",
    "docs/LAB2_RTM.md": REPO_ROOT / "docs" / "LAB2_RTM.md",
    "docs/LAB6_THREAT_MODEL.md": REPO_ROOT / "docs" / "LAB6_THREAT_MODEL.md",
    "docs/GREENHOUSE_DESIGN.md": REPO_ROOT / "docs" / "GREENHOUSE_DESIGN.md",
}

PROBES = [
    {"id": "mosquitto_8883", "label": "Mosquitto mTLS", "host": "192.168.56.1", "port": 8883},
    {"id": "mosquitto_1883", "label": "Plaintext MQTT", "host": "192.168.56.1", "port": 1883, "expect_closed": True},
    {"id": "vm_ssh", "label": "Ubuntu VM SSH", "host": "192.168.56.10", "port": 22},
    {"id": "nginx_8443", "label": "Nginx mTLS / Mobius", "host": "192.168.56.10", "port": 8443},
    {"id": "grafana_3000", "label": "Grafana", "host": "127.0.0.1", "port": 3000, "url": "http://127.0.0.1:3000"},
    {"id": "nodered_1880", "label": "Node-RED", "host": "127.0.0.1", "port": 1880},
]


def utc_now_hms() -> str:
    return datetime.now(timezone.utc).strftime("%H:%M:%S")


class ProcessManager:
    def __init__(self):
        self.lock = threading.Lock()
        self.mode = "virtual"  # "virtual" | "esp32"
        self.procs = {"sensor01": None, "sensor02b": None, "bridge": None}
        self.telemetry = {"sensor01": None, "sensor02b": None}
        self.bridge_stats = {"forwarded": 0, "rejected": 0, "last_device": None, "last_ts": None}
        self.logs = deque(maxlen=30)
        self._log("system", "Control panel initialized")

    def _log(self, source: str, message: str):
        self.logs.append(f"{utc_now_hms()} [{source}] {message}")

    def clear_logs(self):
        with self.lock:
            self.logs.clear()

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
            }


MANAGER = ProcessManager()


def probe_tcp(item: dict, timeout: float = 0.4) -> dict:
    start = time.perf_counter()
    ok = False
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.settimeout(timeout)
    try:
        sock.connect((item["host"], item["port"]))
        ok = True
    except OSError:
        ok = False
    finally:
        sock.close()
    latency_ms = round((time.perf_counter() - start) * 1000, 1) if ok else None
    return {
        "id": item["id"],
        "label": item["label"],
        "host": item["host"],
        "port": item["port"],
        "up": ok,
        "expect_closed": bool(item.get("expect_closed", False)),
        "url": item.get("url"),
        "latency_ms": latency_ms,
    }


def probe_git() -> dict:
    try:
        head = subprocess.run(
            ["git", "rev-parse", "--short", "HEAD"],
            cwd=str(REPO_ROOT),
            capture_output=True,
            text=True,
            timeout=1.5,
            check=False,
        ).stdout.strip() or "unknown"
        branch = subprocess.run(
            ["git", "rev-parse", "--abbrev-ref", "HEAD"],
            cwd=str(REPO_ROOT),
            capture_output=True,
            text=True,
            timeout=1.5,
            check=False,
        ).stdout.strip() or "main"
        return {"head": head, "branch": branch}
    except Exception:
        return {"head": "unknown", "branch": "main"}


def build_state() -> dict:
    snap = MANAGER.snapshot()
    with ThreadPoolExecutor(max_workers=len(PROBES) + 1) as pool:
        git_fut = pool.submit(probe_git)
        probe_futs = [pool.submit(probe_tcp, p, 0.4) for p in PROBES]
        probes = [f.result() for f in probe_futs]
        git_info = git_fut.result()
    snap["probes"] = probes
    snap["git"] = git_info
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
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path in ("/", "/index.html"):
            self._send(200, "text/html; charset=utf-8", INDEX_FILE.read_bytes())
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
            MANAGER.clear_logs()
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
