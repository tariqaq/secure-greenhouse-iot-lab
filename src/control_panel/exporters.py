#!/usr/bin/env python3
"""Smart Greenhouse Control Panel — CSV/ZIP and HTML/PDF report exporters (stdlib only)."""

from __future__ import annotations

import base64
import csv
from datetime import datetime, timezone
import html
import io
import json
import math
import os
from pathlib import Path
import re
import statistics
import subprocess
import threading
import time
from typing import Any
import uuid
import zipfile

BASE_DIR = Path(__file__).resolve().parent
REPO_ROOT = BASE_DIR.parent.parent
CHROME_PROFILE_DIR = REPO_ROOT / ".local" / "chrome-profile"
EXPORT_TMP_DIR = REPO_ROOT / ".local" / "export-tmp"

AVAILABLE_DATASETS = (
    "telemetry",
    "mosquitto",
    "nginx_onem2m",
    "ubuntu_auth",
    "docker_monitoring",
    "bridge",
    "sensors_proc",
    "system_snapshot",
)

REPORT_LOG_STREAMS = (
    "mosquitto",
    "nginx_onem2m",
    "ubuntu_auth",
    "docker_monitoring",
    "bridge",
    "sensor01",
    "sensor02b",
)

REPORT_STREAM_TITLES = {
    "mosquitto": "Mosquitto broker",
    "nginx_onem2m": "nginx, oneM2M requests",
    "ubuntu_auth": "Ubuntu authentication",
    "docker_monitoring": "Node-RED detection",
    "bridge": "MQTT to oneM2M bridge",
    "sensor01": "Zone A sensor",
    "sensor02b": "Zone B sensor",
}

REPORT_SECTIONS = (
    "executive_summary",
    "telemetry_charts",
    "security_posture",
    "infra_docker",
    "logs",
    "lab_compliance",
)

VALID_TIMESTAMP_FORMATS = ("iso_utc", "iso_local", "unix")
VALID_PACKAGING = ("single_csv", "zip_csvs")
VALID_REPORT_FORMATS = ("pdf", "html")
VALID_PAPERS = ("A4", "Letter")

DEVICE_ZONES = {
    "sensor01": "Zone A",
    "sensor02b": "Zone B",
}

PDF_BROWSER_CANDIDATES = (
    ("Chrome", Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe")),
    ("Chrome (x86)", Path(r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe")),
    ("Edge", Path(r"C:\Program Files\Microsoft\Edge\Application\msedge.exe")),
    ("Edge (x86)", Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe")),
)

_PDF_RENDER_LOCK = threading.Lock()

# Defense-in-depth secret redaction patterns for exported logs/snapshots.
_SECRET_PATTERNS = (
    (re.compile(r"(-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----)"), "[REDACTED_PRIVATE_KEY]"),
    (re.compile(r"(?i)(authorization\s*[:=]\s*(?:bearer|basic|token)\s+)([^\s\"';,]+)"), r"\1[REDACTED]"),
    (re.compile(r"(?i)(\b(?:password|passwd|secret|api[_-]?key|influx[_-]?token|access[_-]?token|auth[_-]?token|x-api-key)\s*[:=]\s*[\"']?)([^\s\"';,}{]+)"), r"\1[REDACTED]"),
)

_MOSQ_EPOCH_RE = re.compile(r"^(\d{10}(?:\.\d+)?):\s*(.*)$")
_ISO_PREFIX_RE = re.compile(r"^(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\s+(.*)$")
_HMS_SOURCE_RE = re.compile(r"^(\d{2}:\d{2}:\d{2})\s+\[([^\]]+)\]\s*(.*)$")
_SYSLOG_RE = re.compile(r"^([A-Z][a-z]{2}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2})\s+(\S+)\s+([^:\s]+)(?:\[\d+\])?:\s*(.*)$")
_NODERED_TS_RE = re.compile(r"^(\d{1,2}\s+[A-Z][a-z]{2}\s+\d{2}:\d{2}:\d{2})\s*-\s*\[([^\]]+)\]\s*(.*)$")

LAB_COMPLIANCE_ROWS = (
    (
        "Lab 1",
        "Insecure Baseline & Attack Capture",
        "Plaintext MQTT :1883 -> baseline_bridge -> Mobius :7579; wildcard sniff, anonymous 99.9 C injection, origin spoof captured & remediated.",
        "PASS",
    ),
    (
        "Lab 2",
        "Context, Assets & Security RTM",
        "Harmonized assets A1-A12, MTSFB Table 14 controls 1-29, Design Methodology Steps 1-10, M1-M12 & SR-01..SR-12 traced (SR-13 HW deferred).",
        "PASS",
    ),
    (
        "Lab 3",
        "Broker mTLS, ACL, CRL & Signed Updater",
        "10 EC P-256 certs, Mosquitto :8883 mTLS (TLS 1.2+), :1883 closed, per-device ACL, 90-day CRL (sensor02 revoked), T1-T7 & updater 5/5 PASS.",
        "PASS",
    ),
    (
        "Lab 4",
        "Gateway Hardening & RBAC",
        "VM RBAC (secadmin/operator/auditor), SSH key-only (MaxAuthTries 3), fail2ban 30m ban, UFW host-only 22/8443, unused :80 removed, Lynis & SBOMs.",
        "PASS",
    ),
    (
        "Lab 5 & 5A",
        "oneM2M Platform Security (Mobius 3.0.1)",
        "Nginx :8443 mTLS CN-to-X-M2M-Origin binding + CRL, explicit /admin-acp & /telemetry-acp, 403/4103 default-deny, grpLatest fan-out, ACP subs.",
        "PASS",
    ),
    (
        "Lab 6",
        "STRIDE Threat Model & Risk Assessment",
        "OWASP Threat Dragon v2 JSON + DFD PNG, 14 rated threats (G01-G14) mapped to A1-A12, G01 attack tree, 6 measured baseline-vs-current comparisons.",
        "PASS",
    ),
    (
        "Lab 7",
        "Monitoring, Wave 3 Alerting & IR Drill",
        "Node-RED -> InfluxDB 2.7 (30d) -> Grafana 11.4.0 (RBAC); all 5 alert rules <60s (A5 0.24s, A2 0.55s, A6 <1s, A4 2.04s, A3 58.0s); layered CRL drill.",
        "PASS",
    ),
    (
        "SR-13",
        "Physical ESP32-2432S028R + Dual-DHT22",
        "Two Python simulators (sensor01, sensor02b) active in current testbed; Control Panel ESP32 Hardware swap mode ready pending physical hardware.",
        "DEFERRED-HW",
    ),
)


def sanitize_text(value: Any) -> str:
    """Redact potential credentials/keys from exported text lines."""
    text = str(value if value is not None else "")
    for pattern, repl in _SECRET_PATTERNS:
        text = pattern.sub(repl, text)
    return text


def detect_pdf_browser() -> tuple[str | None, Path | None]:
    """Locate Chrome or Edge executable for headless PDF generation."""
    for name, path in PDF_BROWSER_CANDIDATES:
        if path.exists():
            return name, path
    return None, None


def is_pdf_available() -> bool:
    return detect_pdf_browser()[1] is not None


def detect_pdf_browser_name() -> str | None:
    return detect_pdf_browser()[0]


def get_export_capabilities() -> dict[str, Any]:
    browser_name, browser_path = detect_pdf_browser()
    return {
        "pdf_available": browser_path is not None,
        "pdf_browser": browser_name,
        "available_datasets": list(AVAILABLE_DATASETS),
        "report_sections": list(REPORT_SECTIONS),
        "report_log_streams": list(REPORT_LOG_STREAMS),
    }


def parse_epoch(value: Any) -> float | None:
    """Parse float/int/ISO timestamp into Unix epoch seconds."""
    if value is None or value == "" or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        fval = float(value)
        if fval != fval or fval in (float("inf"), float("-inf")):
            return None
        return fval
    text = str(value).strip()
    if not text:
        return None
    try:
        return float(text)
    except ValueError:
        pass
    try:
        iso_text = text.replace("Z", "+00:00")
        dt = datetime.fromisoformat(iso_text)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.timestamp()
    except ValueError:
        pass
    now_utc = datetime.now(timezone.utc)
    for fmt in ("%b %d %H:%M:%S", "%d %b %H:%M:%S"):
        try:
            dt = datetime.strptime(f"{now_utc.year} {text}", f"%Y {fmt}").replace(tzinfo=timezone.utc)
            return dt.timestamp()
        except ValueError:
            continue
    if re.fullmatch(r"\d{2}:\d{2}:\d{2}", text):
        try:
            h, m, s = (int(part) for part in text.split(":"))
            dt = now_utc.replace(hour=h, minute=m, second=s, microsecond=0)
            return dt.timestamp()
        except ValueError:
            return None
    return None


def format_timestamp(value: Any, fmt: str = "iso_utc") -> str:
    """Format an epoch or timestamp string according to iso_utc, iso_local, or unix."""
    if fmt not in VALID_TIMESTAMP_FORMATS:
        raise ValueError(f"timestamp_format must be one of {', '.join(VALID_TIMESTAMP_FORMATS)}")
    epoch = parse_epoch(value)
    if epoch is None:
        return ""
    if fmt == "unix":
        return f"{epoch:.3f}"
    if fmt == "iso_utc":
        dt = datetime.fromtimestamp(epoch, tz=timezone.utc)
        return dt.strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"
    dt_local = datetime.fromtimestamp(epoch, tz=timezone.utc).astimezone()
    return dt_local.isoformat(timespec="milliseconds")


def _file_timestamp() -> str:
    return datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%SZ")


def _infer_log_level(line: str) -> str:
    low = line.lower()
    if any(k in low for k in ("error", "fail", "denied", "reject", "refused", "critical", "alert", "ban ", "403", "4103")):
        return "error"
    if any(k in low for k in ("warn", "timeout", "disconnect", "retry", "stopped", "offline")):
        return "warn"
    if any(k in low for k in ("forwarded", "connected", "active", "started", "2001", "200 ok", "201")):
        return "ok"
    return "info"


def _parse_max_rows(raw: Any, default: int | None = None, upper_bound: int = 10000) -> int | None:
    if raw is None:
        return default
    if isinstance(raw, bool):
        raise ValueError("max_rows must be a positive integer or 'all'")
    if isinstance(raw, str):
        cleaned = raw.strip().lower()
        if cleaned in ("", "all"):
            return None
        try:
            n = int(cleaned)
        except ValueError as exc:
            raise ValueError("max_rows must be a positive integer or 'all'") from exc
    elif isinstance(raw, int):
        n = raw
    else:
        raise ValueError("max_rows must be a positive integer or 'all'")
    if n <= 0 or n > upper_bound:
        raise ValueError(f"max_rows must be between 1 and {upper_bound}, or 'all'")
    return n


def _slice_tail(items: list[Any], limit: int | None) -> list[Any]:
    if limit is None or len(items) <= limit:
        return list(items)
    return list(items[-limit:])


def _parse_generic_log_entry(item: Any, default_source: str, ts_fmt: str) -> dict[str, str]:
    if isinstance(item, dict):
        raw_ts = item.get("ts")
        source = str(item.get("source") or default_source)
        msg = sanitize_text(item.get("message") or item.get("raw") or "")
        level = str(item.get("level") or _infer_log_level(msg))
        return {
            "timestamp": format_timestamp(raw_ts, ts_fmt),
            "source": source,
            "level": level,
            "message": msg,
        }

    line = sanitize_text(item).strip()
    if not line:
        return {"timestamp": "", "source": default_source, "level": "info", "message": ""}

    m_mosq = _MOSQ_EPOCH_RE.match(line)
    if m_mosq:
        return {
            "timestamp": format_timestamp(m_mosq.group(1), ts_fmt),
            "source": default_source,
            "level": _infer_log_level(m_mosq.group(2)),
            "message": m_mosq.group(2).strip(),
        }

    m_hms = _HMS_SOURCE_RE.match(line)
    if m_hms:
        return {
            "timestamp": format_timestamp(m_hms.group(1), ts_fmt),
            "source": m_hms.group(2).strip(),
            "level": _infer_log_level(m_hms.group(3)),
            "message": m_hms.group(3).strip(),
        }

    m_iso = _ISO_PREFIX_RE.match(line)
    if m_iso:
        rest = m_iso.group(2).strip()
        return {
            "timestamp": format_timestamp(m_iso.group(1), ts_fmt),
            "source": default_source,
            "level": _infer_log_level(rest),
            "message": rest,
        }

    m_sys = _SYSLOG_RE.match(line)
    if m_sys:
        return {
            "timestamp": format_timestamp(m_sys.group(1), ts_fmt),
            "source": m_sys.group(3).strip(),
            "level": _infer_log_level(m_sys.group(4)),
            "message": m_sys.group(4).strip(),
        }

    m_nr = _NODERED_TS_RE.match(line)
    if m_nr:
        lvl = m_nr.group(2).strip().lower()
        return {
            "timestamp": format_timestamp(m_nr.group(1), ts_fmt),
            "source": default_source,
            "level": lvl or _infer_log_level(m_nr.group(3)),
            "message": m_nr.group(3).strip(),
        }

    return {
        "timestamp": "",
        "source": default_source,
        "level": _infer_log_level(line),
        "message": line,
    }


def _parse_nginx_entry(item: Any, ts_fmt: str) -> dict[str, str]:
    raw_line = item.get("raw") if isinstance(item, dict) else str(item or "")
    cleaned = sanitize_text(raw_line).strip()
    if cleaned.startswith("{"):
        try:
            obj = json.loads(cleaned)
            if isinstance(obj, dict):
                ts_raw = obj.get("ts") or obj.get("time_iso8601") or obj.get("time") or obj.get("timestamp")
                status = str(obj.get("status", ""))
                method = str(obj.get("method") or obj.get("request_method") or "")
                uri = str(obj.get("uri") or obj.get("request_uri") or "")
                client_dn = str(obj.get("ssl_client_s_dn") or obj.get("client_dn") or obj.get("ssl_client_cn") or "")
                origin = str(obj.get("x_m2m_origin") or obj.get("origin") or "")
                rsc = str(obj.get("x_m2m_rsc") or obj.get("rsc") or "")
                remote_addr = str(obj.get("remote_addr") or obj.get("client_ip") or "")
                summary = f"{method} {uri} status={status} rsc={rsc} origin={origin}".strip()
                return {
                    "timestamp": format_timestamp(ts_raw, ts_fmt),
                    "status": status,
                    "method": method,
                    "uri": uri,
                    "client_dn": sanitize_text(client_dn),
                    "origin": sanitize_text(origin),
                    "rsc": rsc,
                    "remote_addr": remote_addr,
                    "message": sanitize_text(summary),
                }
        except ValueError:
            pass
    parsed = _parse_generic_log_entry(cleaned, "nginx_onem2m", ts_fmt)
    return {
        "timestamp": parsed["timestamp"],
        "status": parsed["level"],
        "method": "",
        "uri": "",
        "client_dn": "",
        "origin": "",
        "rsc": "",
        "remote_addr": "",
        "message": parsed["message"],
    }


def _get_telemetry_rows(context: dict[str, Any]) -> list[dict[str, Any]]:
    history = list(context.get("telemetry_history") or [])
    if history:
        return history
    rows: list[dict[str, Any]] = []
    procs = context.get("processes") or {}
    bridge_running = bool((procs.get("bridge") or {}).get("running"))
    for dev, reading in (context.get("telemetry") or {}).items():
        if isinstance(reading, dict) and reading.get("temperature") is not None and reading.get("hum") is not None:
            rows.append(
                {
                    "ts": reading.get("ts"),
                    "device": dev,
                    "zone": reading.get("zone") or DEVICE_ZONES.get(dev, dev),
                    "temperature": reading.get("temperature"),
                    "hum": reading.get("hum"),
                    "unit": reading.get("unit", "C"),
                    "bridge_running": bridge_running,
                }
            )
    rows.sort(key=lambda r: parse_epoch(r.get("ts")) or 0.0)
    return rows


def _build_system_snapshot_rows(context: dict[str, Any], ts_fmt: str) -> list[dict[str, str]]:
    snap_ts = format_timestamp(context.get("timestamp") or time.time(), ts_fmt)
    rows: list[dict[str, str]] = []

    def add(category: str, component: str, metric: str, value: Any, status: str = "ok", details: str = ""):
        rows.append(
            {
                "timestamp": snap_ts,
                "category": category,
                "component": component,
                "metric": metric,
                "value": sanitize_text(value),
                "status": status,
                "details": sanitize_text(details),
            }
        )

    git = context.get("git") or {}
    add("platform", "control_panel", "mode", context.get("mode", "virtual"), "ok", f"git={git.get('branch', 'main')}@{git.get('head', 'unknown')}")

    host = context.get("host_stats") or {}
    add("host", "windows_host", "cpu_pct", host.get("cpu_pct", 0.0), "ok", f"cores={host.get('cpu_cores', 0)}")
    add("host", "windows_host", "ram_pct", host.get("ram_pct", 0), "warn" if (host.get("ram_pct") or 0) >= 88 else "ok", f"{host.get('ram_used_gb', 0)}/{host.get('ram_total_gb', 0)} GB")
    mosq_svc = str(host.get("mosquitto_service", "unknown"))
    add("host", "mosquitto", "service", mosq_svc, "ok" if mosq_svc == "running" else "down", "Windows Broker 192.168.56.1:8883")
    add("host", "logshipper", "running", bool(host.get("logshipper_running")), "ok" if host.get("logshipper_running") else "warn", "Windows host logshipper")

    vm = context.get("vm_stats") or {}
    vm_online = bool(vm.get("online"))
    add("vm", "iot_ubuntu_server", "online", vm_online, "ok" if vm_online else "down", f"uptime={vm.get('uptime', 'offline')} spec=3072MB/4vCPU")
    add("vm", "iot_ubuntu_server", "cpu_pct", vm.get("cpu_pct", 0.0), "ok" if vm_online else "down", f"load_avg={vm.get('load_avg', '--')}")
    add("vm", "iot_ubuntu_server", "ram_pct", vm.get("ram_pct", 0.0), "warn" if (vm.get("ram_pct") or 0) >= 85 else ("ok" if vm_online else "down"), f"{vm.get('ram_used_mb', 0)}/{vm.get('ram_total_mb', 3072)} MB")
    add("vm", "iot_ubuntu_server", "disk_pct", vm.get("disk_pct", 0.0), "ok" if vm_online else "down", f"{vm.get('disk_used_gb', 0)}/{vm.get('disk_total_gb', 0)} GB")

    for name, info in (context.get("processes") or {}).items():
        running = bool((info or {}).get("running"))
        pid = (info or {}).get("pid")
        add("process", name, "running", running, "ok" if running else "stopped", f"pid={pid}" if pid else "stopped")

    br = context.get("bridge") or {}
    add("bridge", "mqtt_to_mobius", "forwarded", br.get("forwarded", 0), "ok", f"rejected={br.get('rejected', 0)} last_device={br.get('last_device') or 'none'}")

    for probe in context.get("probes") or []:
        up = bool(probe.get("up"))
        expect_closed = bool(probe.get("expect_closed"))
        if expect_closed:
            st = "down" if up else "ok"
            val = "OPEN" if up else "CLOSED"
        else:
            st = "ok" if up else "down"
            val = "UP" if up else "DOWN"
        lat = probe.get("latency_ms")
        det = f"{probe.get('host')}:{probe.get('port')}" + (f" latency={lat}ms" if lat is not None else "")
        add("probe", str(probe.get("id") or probe.get("label")), "connectivity", val, st, det)

    for svc_name, svc_state in (vm.get("services") or {}).items():
        st_str = str(svc_state)
        add("vm_service", svc_name, "systemd", st_str, "ok" if st_str == "active" else "down", "Ubuntu VM systemd")

    for c in vm.get("docker") or []:
        if isinstance(c, dict):
            cname = str(c.get("name", "container"))
            cstatus = str(c.get("status", "unknown"))
            cimage = str(c.get("image", ""))
        else:
            parts = str(c).split("|")
            cname = parts[0] if parts else "container"
            cstatus = parts[1] if len(parts) > 1 else "unknown"
            cimage = parts[2] if len(parts) > 2 else ""
        add("docker", cname, "status", cstatus, "ok" if cstatus.lower().startswith("up") else "warn", cimage)

    last_seen = context.get("last_seen_ts") or {}
    for dev, reading in (context.get("telemetry") or {}).items():
        if isinstance(reading, dict):
            add(
                "telemetry_latest",
                dev,
                "reading",
                f"{reading.get('temperature')}C / {reading.get('hum')}%",
                "ok",
                f"zone={DEVICE_ZONES.get(dev, dev)} last_seen={format_timestamp(last_seen.get(dev) or reading.get('ts'), ts_fmt)}",
            )

    return rows


def _extract_stream_entries(context: dict[str, Any], stream_name: str) -> list[Any]:
    structured = context.get("structured_proc_streams") or {}
    if stream_name in structured:
        return list(structured[stream_name])
    streams = context.get("log_streams") or {}
    if stream_name in streams:
        return list(streams[stream_name])
    ext = context.get("ext_logs") or {}
    if stream_name in ext:
        return list(ext[stream_name])
    return []


def _get_dataset_table(
    dataset: str,
    context: dict[str, Any],
    ts_fmt: str,
    max_rows: int | None,
) -> tuple[list[str], list[list[str]], list[list[str]]]:
    """Return (individual_headers, individual_rows, unified_rows_for_single_csv) for a dataset."""
    if dataset == "telemetry":
        headers = ["timestamp", "device", "zone", "temperature_c", "humidity_pct", "unit", "bridge_running"]
        raw_rows = _slice_tail(_get_telemetry_rows(context), max_rows)
        ind_rows: list[list[str]] = []
        uni_rows: list[list[str]] = []
        for r in raw_rows:
            ts_str = format_timestamp(r.get("ts"), ts_fmt)
            dev = sanitize_text(r.get("device", ""))
            zone = sanitize_text(r.get("zone") or DEVICE_ZONES.get(dev, dev))
            temp = "" if r.get("temperature") is None else str(r.get("temperature"))
            hum = "" if r.get("hum") is None else str(r.get("hum"))
            unit = sanitize_text(r.get("unit", "C"))
            br_run = bool(r.get("bridge_running"))
            ind_rows.append([ts_str, dev, zone, temp, hum, unit, "true" if br_run else "false"])
            uni_rows.append([
                "telemetry",
                ts_str,
                dev,
                zone,
                temp,
                hum,
                unit,
                "forwarded" if br_run else "local_only",
                f"bridge_running={'true' if br_run else 'false'}",
            ])
        return headers, ind_rows, uni_rows

    if dataset == "nginx_onem2m":
        headers = ["timestamp", "status", "method", "uri", "client_dn", "origin", "rsc", "remote_addr", "message"]
        entries = _slice_tail(_extract_stream_entries(context, "nginx_onem2m"), max_rows)
        ind_rows = []
        uni_rows = []
        for item in entries:
            p = _parse_nginx_entry(item, ts_fmt)
            ind_rows.append([
                p["timestamp"], p["status"], p["method"], p["uri"],
                p["client_dn"], p["origin"], p["rsc"], p["remote_addr"], p["message"],
            ])
            uni_rows.append([
                "nginx_onem2m", p["timestamp"], p["origin"] or "nginx", "",
                "", "", "", p["status"], p["message"],
            ])
        return headers, ind_rows, uni_rows

    if dataset in ("mosquitto", "ubuntu_auth", "docker_monitoring", "bridge"):
        headers = ["timestamp", "source", "level", "message"]
        entries = _slice_tail(_extract_stream_entries(context, dataset), max_rows)
        ind_rows = []
        uni_rows = []
        for item in entries:
            p = _parse_generic_log_entry(item, dataset, ts_fmt)
            ind_rows.append([p["timestamp"], p["source"], p["level"], p["message"]])
            uni_rows.append([dataset, p["timestamp"], p["source"], "", "", "", "", p["level"], p["message"]])
        return headers, ind_rows, uni_rows

    if dataset == "sensors_proc":
        headers = ["timestamp", "source", "level", "message"]
        combined: list[tuple[float, dict[str, str]]] = []
        for dev in ("sensor01", "sensor02b"):
            for item in _extract_stream_entries(context, dev):
                p = _parse_generic_log_entry(item, dev, ts_fmt)
                sort_ts = parse_epoch(item.get("ts")) if isinstance(item, dict) else parse_epoch(p["timestamp"])
                combined.append((sort_ts or 0.0, p))
        combined.sort(key=lambda pair: pair[0])
        sliced = _slice_tail([p for _, p in combined], max_rows)
        ind_rows = [[p["timestamp"], p["source"], p["level"], p["message"]] for p in sliced]
        uni_rows = [
            ["sensors_proc", p["timestamp"], p["source"], DEVICE_ZONES.get(p["source"], ""), "", "", "", p["level"], p["message"]]
            for p in sliced
        ]
        return headers, ind_rows, uni_rows

    if dataset == "system_snapshot":
        headers = ["timestamp", "category", "component", "metric", "value", "status", "details"]
        snap_rows = _slice_tail(_build_system_snapshot_rows(context, ts_fmt), max_rows)
        ind_rows = [
            [r["timestamp"], r["category"], r["component"], r["metric"], r["value"], r["status"], r["details"]]
            for r in snap_rows
        ]
        uni_rows = [
            [
                "system_snapshot",
                r["timestamp"],
                r["component"],
                r["category"],
                "",
                "",
                r["metric"],
                r["status"],
                f"{r['value']} ({r['details']})" if r["details"] else r["value"],
            ]
            for r in snap_rows
        ]
        return headers, ind_rows, uni_rows

    raise ValueError(f"Unknown dataset: {dataset}")


def _write_csv_bytes(
    headers: list[str],
    rows: list[list[str]],
    metadata_lines: list[str] | None = None,
) -> bytes:
    buf = io.StringIO(newline="")
    if metadata_lines:
        for meta in metadata_lines:
            buf.write(f"# {meta}\r\n")
    writer = csv.writer(buf, dialect="excel", lineterminator="\r\n")
    writer.writerow(headers)
    writer.writerows(rows)
    return buf.getvalue().encode("utf-8")


def export_csv(context: dict[str, Any], options: dict[str, Any] | None = None) -> tuple[bytes, str, str]:
    """Generate RFC-4180 CSV or ZIP of tidy CSVs. Returns (body_bytes, content_type, filename)."""
    opts = options if isinstance(options, dict) else {}

    raw_datasets = opts.get("datasets")
    if raw_datasets is None:
        datasets = list(AVAILABLE_DATASETS)
    else:
        if not isinstance(raw_datasets, list) or not raw_datasets:
            raise ValueError("datasets must be a non-empty list")
        datasets = []
        for ds in raw_datasets:
            if not isinstance(ds, str) or ds not in AVAILABLE_DATASETS:
                raise ValueError(f"Unsupported dataset: {ds!r}")
            if ds not in datasets:
                datasets.append(ds)

    ts_fmt = opts.get("timestamp_format", "iso_utc")
    if ts_fmt not in VALID_TIMESTAMP_FORMATS:
        raise ValueError(f"timestamp_format must be one of {', '.join(VALID_TIMESTAMP_FORMATS)}")

    include_metadata = bool(opts.get("include_metadata", True))

    packaging = opts.get("packaging", "single_csv")
    if packaging not in VALID_PACKAGING:
        raise ValueError(f"packaging must be one of {', '.join(VALID_PACKAGING)}")

    max_rows = _parse_max_rows(opts.get("max_rows", "all"), default=None)

    exported_at = format_timestamp(time.time(), ts_fmt)
    git = context.get("git") or {}
    mode = str(context.get("mode", "virtual"))
    base_meta = [
        "Smart Greenhouse IoT Control Panel — Telemetry & Audit CSV Export",
        f"exported_at: {exported_at}",
        f"timestamp_format: {ts_fmt}",
        f"packaging: {packaging}",
        f"datasets: {','.join(datasets)}",
        f"max_rows: {'all' if max_rows is None else max_rows}",
        f"mode: {mode}",
        f"git: {git.get('branch', 'main')}@{git.get('head', 'unknown')}",
    ]

    stamp = _file_timestamp()

    if packaging == "single_csv":
        unified_headers = [
            "dataset",
            "timestamp",
            "source",
            "zone",
            "temperature_c",
            "humidity_pct",
            "unit",
            "status",
            "details",
        ]
        all_rows: list[list[str]] = []
        for ds in datasets:
            _, _, uni_rows = _get_dataset_table(ds, context, ts_fmt, max_rows)
            all_rows.extend(uni_rows)
        payload = _write_csv_bytes(unified_headers, all_rows, base_meta if include_metadata else None)
        return payload, "text/csv; charset=utf-8", f"greenhouse-export-{stamp}.csv"

    # packaging == "zip_csvs"
    zbuf = io.BytesIO()
    manifest_counts: dict[str, int] = {}
    with zipfile.ZipFile(zbuf, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
        for ds in datasets:
            ind_headers, ind_rows, _ = _get_dataset_table(ds, context, ts_fmt, max_rows)
            manifest_counts[ds] = len(ind_rows)
            ds_meta = base_meta + [f"dataset: {ds}", f"row_count: {len(ind_rows)}"] if include_metadata else None
            csv_bytes = _write_csv_bytes(ind_headers, ind_rows, ds_meta)
            zf.writestr(f"{ds}.csv", csv_bytes)
        if include_metadata:
            manifest = {
                "generator": "Smart Greenhouse Control Panel",
                "exported_at": exported_at,
                "timestamp_format": ts_fmt,
                "packaging": packaging,
                "max_rows": "all" if max_rows is None else max_rows,
                "mode": mode,
                "git": {"branch": git.get("branch", "main"), "head": git.get("head", "unknown")},
                "datasets": manifest_counts,
            }
            zf.writestr("manifest.json", json.dumps(manifest, indent=2).encode("utf-8"))
    return zbuf.getvalue(), "application/zip", f"greenhouse-export-{stamp}.zip"


# ---------------------------------------------------------------------------
# Publication-grade HTML & Headless-Browser PDF Report Generation
# ---------------------------------------------------------------------------

def _compute_pipeline_summary(context: dict[str, Any]) -> tuple[str, str, str]:
    """Return (headline, detail, tone) matching Control Panel state machine."""
    procs = context.get("processes") or {}
    s1 = bool((procs.get("sensor01") or {}).get("running"))
    s2 = bool((procs.get("sensor02b") or {}).get("running"))
    br = bool((procs.get("bridge") or {}).get("running"))
    mode = context.get("mode", "virtual")
    vm = context.get("vm_stats") or {}
    vm_online = bool(vm.get("online"))
    p_map = {p.get("id"): p for p in (context.get("probes") or []) if isinstance(p, dict)}
    broker_up = bool((p_map.get("mosquitto_8883") or {}).get("up"))
    nginx_up = bool((p_map.get("nginx_8443") or {}).get("up"))

    if not broker_up:
        return "Broker Offline", "Mosquitto mTLS :8883 unreachable.", "danger"
    if not vm_online or not nginx_up:
        return "Platform Degraded", "Ubuntu VM or Nginx mTLS :8443 unreachable.", "danger"

    active_sensors = (1 if (s1 or mode == "esp32") else 0) + (1 if s2 else 0)
    if active_sensors == 0:
        return "Sensors Offline", "No active sensor telemetry streams.", "warn"
    if not br:
        return "Bridge Paused", "MQTT local only — Mobius HTTPS forwarding halted.", "warn"
    if active_sensors == 1:
        active_label = "Zone A (sensor01)" if (s1 or mode == "esp32") else "Zone B (sensor02b)"
        return "Partial Telemetry", f"{active_label} active; secondary zone stopped.", "warn"
    return "Telemetry Streaming", "All systems nominal — mTLS :8883 -> Bridge -> Mobius :8443 active.", "ok"


def _sensor_stats(rows: list[dict[str, Any]], device: str) -> dict[str, Any]:
    dev_rows = [r for r in rows if r.get("device") == device]
    temps = [float(r["temperature"]) for r in dev_rows if isinstance(r.get("temperature"), (int, float))]
    hums = [float(r["hum"]) for r in dev_rows if isinstance(r.get("hum"), (int, float))]
    latest = dev_rows[-1] if dev_rows else None
    return {
        "count": len(dev_rows),
        "latest": latest,
        "temp_min": min(temps) if temps else None,
        "temp_avg": statistics.mean(temps) if temps else None,
        "temp_max": max(temps) if temps else None,
        "hum_min": min(hums) if hums else None,
        "hum_avg": statistics.mean(hums) if hums else None,
        "hum_max": max(hums) if hums else None,
    }


def _nice_ticks(lo: float, hi: float, target: int = 4) -> list[float]:
    span = max(hi - lo, 1e-6)
    raw = span / target
    mag = 10 ** math.floor(math.log10(raw))
    step = next((m * mag for m in (1, 2, 2.5, 5, 10) if m * mag >= raw), 10 * mag)
    first = math.floor(lo / step) * step
    ticks = []
    value = first
    while value < hi + step * 0.999:
        ticks.append(round(value, 6))
        value += step
    return ticks


def _bucket_mean(points: list[tuple[float, float]], buckets: int = 48) -> list[tuple[float, float]]:
    """Average readings into equal time buckets so the trend stays readable."""
    if len(points) <= buckets:
        return points
    lo, hi = points[0][0], points[-1][0]
    width = max((hi - lo) / buckets, 1e-6)
    groups: dict[int, list[tuple[float, float]]] = {}
    for ts, val in points:
        groups.setdefault(min(buckets - 1, int((ts - lo) / width)), []).append((ts, val))
    return [(statistics.mean(p[0] for p in g), statistics.mean(p[1] for p in g)) for _, g in sorted(groups.items())]


SERIES = (("sensor01", "Zone A", "#16181b"), ("sensor02b", "Zone B", "#b4441e"))


def _render_svg_chart(label: str, unit: str, field: str, rows: list[dict[str, Any]], bounds: tuple[float, float]) -> str:
    """Two-series line chart, labelled at the line ends."""
    w, h, left, right, top, bottom = 660, 200, 34, 62, 12, 24
    pw, ph = w - left - right, h - top - bottom
    muted, grid = "#6a6c6f", "#dddbd7"
    series: dict[str, list[tuple[float, float]]] = {}
    for dev, _, _ in SERIES:
        pts = []
        for idx, row in enumerate(rows):
            val = row.get(field)
            if row.get("device") == dev and isinstance(val, (int, float)):
                epoch = parse_epoch(row.get("ts"))
                pts.append((epoch if epoch is not None else float(idx), float(val)))
        series[dev] = _bucket_mean(sorted(pts))

    points = [p for pts in series.values() for p in pts]
    lo, hi = (min(p[1] for p in points), max(p[1] for p in points)) if points else bounds
    if hi - lo < 2:
        lo, hi = lo - 1, hi + 1
    ticks = _nice_ticks(lo, hi)
    y0, y1 = ticks[0], ticks[-1]
    out = [f'<svg viewBox="0 0 {w} {h}" role="img" aria-label="{html.escape(label)}">']
    for tick in ticks:
        y = top + ph - (tick - y0) / (y1 - y0) * ph
        out.append(f'<line x1="{left}" y1="{y:.1f}" x2="{left + pw}" y2="{y:.1f}" stroke="{grid}"/>')
        out.append(f'<text x="{left - 8}" y="{y + 3:.1f}" text-anchor="end" font-size="9" fill="{muted}">{tick:g}</text>')
    if not points:
        out.append(f'<text x="{left + pw / 2:.0f}" y="{top + ph / 2:.0f}" text-anchor="middle" font-size="11" fill="{muted}">No telemetry samples buffered</text></svg>')
        return "".join(out)

    x0, x1 = min(p[0] for p in points), max(p[0] for p in points)
    if x1 <= x0:
        x0, x1 = x0 - 1, x1 + 1
    for frac, anchor in ((0, "start"), (0.5, "middle"), (1, "end")):
        stamp = x0 + (x1 - x0) * frac
        text = datetime.fromtimestamp(stamp).strftime("%H:%M:%S") if stamp > 1e9 else f"{stamp:g}"
        out.append(f'<text x="{left + pw * frac:.1f}" y="{h - 6}" text-anchor="{anchor}" font-size="9" fill="{muted}">{text}</text>')
    ends = []
    for dev, name, colour in SERIES:
        xy = [(left + (x - x0) / (x1 - x0) * pw, top + ph - (y - y0) / (y1 - y0) * ph) for x, y in series[dev]]
        if not xy:
            continue
        path = " ".join(f"{x:.1f},{y:.1f}" for x, y in xy)
        out.append(f'<polyline fill="none" stroke="{colour}" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" points="{path}"/>')
        out.append(f'<circle cx="{xy[-1][0]:.1f}" cy="{xy[-1][1]:.1f}" r="2.8" fill="{colour}"/>')
        ends.append([xy[-1][1], name, colour])
    ends.sort()
    if len(ends) == 2 and ends[1][0] - ends[0][0] < 13:
        middle = (ends[0][0] + ends[1][0]) / 2
        ends[0][0], ends[1][0] = middle - 6.5, middle + 6.5
    for y, name, colour in ends:
        out.append(f'<text x="{left + pw + 9}" y="{y + 3.5:.1f}" font-size="10" font-weight="600" fill="{colour}">{name}</text>')
    out.append("</svg>")
    return "".join(out)


def _fmt_num(val: Any, suffix: str = "") -> str:
    return f"{val:.1f}{suffix}" if isinstance(val, (int, float)) else "n/a"


def _state(text: str, good: bool) -> str:
    return html.escape(text) if good else f'<span class="bad">{html.escape(text)}</span>'


def _table(headers: tuple[str, ...], rows: list[tuple[str, ...]], classes: tuple[str, ...] = (), css: str = "", widths: tuple[str, ...] = ()) -> str:
    """Rows hold ready-to-insert HTML; classes apply per column."""
    cls = classes + ("",) * (len(headers) - len(classes))
    attr = lambda c: f' class="{c}"' if c else ""
    cols = "<colgroup>" + "".join(f'<col style="width:{x}">' for x in widths) + "</colgroup>" if widths else ""
    head = "".join(f"<th{attr('n' if c == 'n' else '')}>{html.escape(t)}</th>" for t, c in zip(headers, cls))
    body = "".join("<tr>" + "".join(f"<td{attr(c)}>{v}</td>" for v, c in zip(row, cls)) + "</tr>" for row in rows)
    return f'<table{attr(css)}>{cols}<thead><tr>{head}</tr></thead><tbody>{body}</tbody></table>'


def _clock(stamp: str) -> str:
    found = re.search(r"\d{2}:\d{2}:\d{2}", stamp or "")
    return found.group(0) if found else ""


_ROUTINE_BROKER_RE = re.compile(r"PUBACK|PINGREQ|PINGRESP|Sending PUBLISH|OpenSSL Error while trying to get the error")


def _log_block(context: dict[str, Any], stream: str, limit: int) -> str:
    entries = _extract_stream_entries(context, stream)
    title = REPORT_STREAM_TITLES[stream]
    if stream == "nginx_onem2m":
        parsed = [_parse_nginx_entry(e, "iso_local") for e in entries][-limit:]
        rows = []
        for p in parsed:
            if p["method"]:
                refused = not p["status"].startswith("2")
                rows.append((_clock(p["timestamp"]), html.escape(p["origin"]), html.escape(p["method"]), html.escape(p["uri"]), _state(p["status"], not refused), _state(p["rsc"], not refused)))
            else:
                rows.append((_clock(p["timestamp"]), "", "", html.escape(p["message"]), "", ""))
        body = _table(("Time", "Origin", "Method", "Resource", "HTTP", "oneM2M"), rows, css="log", widths=("11%", "15%", "10%", "42%", "10%", "12%"))
    else:
        rows = []
        for entry in entries:
            p = _parse_generic_log_entry(entry, stream, "iso_local")
            text = p["message"]
            if stream == "mosquitto" and _ROUTINE_BROKER_RE.search(text):
                continue
            brace = text.find('{"timestamp"')
            if stream == "docker_monitoring" and brace >= 0:
                try:
                    event = json.loads(text[brace:])
                    alerts = ", ".join(str(a.get("rule") or a.get("type") or a) if isinstance(a, dict) else str(a) for a in event.get("alerts") or [])
                    text = f"{event.get('type')} from {event.get('source')} ({event.get('layer')})" + (f", alert: {alerts}" if alerts else "")
                except ValueError:
                    pass
            text = re.sub(r"^\[[\w-]+\]\s*", "", text)
            flagged = bool(re.search(r"denied|reject|failed|\bban\b|alert:", text, re.I))
            rows.append((_clock(p["timestamp"]), _state(text, not flagged)))
        rows = rows[-limit:]
        body = _table(("Time", "Event"), rows, css="log", widths=("11%", "89%"))
    if not rows:
        body = '<p class="note">No lines buffered.</p>'
    return f'<div class="stream{" short" if len(rows) <= 30 else ""}"><h3>{title}<span>last {len(rows)}</span></h3>{body}</div>'


def _font_faces() -> str:
    faces = []
    for family, name, weights in (("Inter", "inter-latin.woff2", "400 700"), ("JetBrains Mono", "jetbrains-mono-latin.woff2", "400 600")):
        path = BASE_DIR / "fonts" / name
        if path.exists():
            data = base64.b64encode(path.read_bytes()).decode("ascii")
            faces.append(f'@font-face{{font-family:"{family}";font-weight:{weights};src:url(data:font/woff2;base64,{data}) format("woff2");}}')
    return "".join(faces)


def render_report_html(context: dict[str, Any], options: dict[str, Any] | None = None) -> str:
    """Render the standalone report used for both browser preview and headless PDF."""
    opts = options if isinstance(options, dict) else {}
    esc = html.escape
    title = str(opts.get("title") or "Smart Greenhouse Security & Telemetry Report").strip()[:160]
    author = str(opts.get("author") or "IIB20804 IoT Security Lab").strip()[:120]

    paper = {"a4": "A4", "letter": "Letter"}.get(str(opts.get("paper") or "A4").strip().lower())
    if paper is None:
        raise ValueError(f"paper must be one of {', '.join(VALID_PAPERS)}")

    raw_sections = opts.get("sections")
    if raw_sections is None:
        sections = {k: True for k in REPORT_SECTIONS}
    elif isinstance(raw_sections, dict):
        sections = {k: bool(raw_sections.get(k, True)) for k in REPORT_SECTIONS}
    else:
        raise ValueError("sections must be an object mapping section names to booleans")

    raw_streams = opts.get("log_streams")
    if raw_streams is None:
        raw_streams = ["mosquitto", "nginx_onem2m", "ubuntu_auth", "docker_monitoring", "bridge"]
    if not isinstance(raw_streams, list):
        raise ValueError("log_streams must be a list")
    streams: list[str] = []
    for item in raw_streams:
        for name in ("sensor01", "sensor02b") if item == "sensors_proc" else (item,):
            if name not in REPORT_LOG_STREAMS:
                raise ValueError(f"Unsupported log stream: {item!r}")
            if name not in streams:
                streams.append(name)
    limit = _parse_max_rows(opts.get("max_log_rows", 10), default=10, upper_bound=500) or 500

    now = datetime.now().astimezone()
    rows = _get_telemetry_rows(context)
    procs, bridge = context.get("processes") or {}, context.get("bridge") or {}
    vm, host = context.get("vm_stats") or {}, context.get("host_stats") or {}
    services, git = vm.get("services") or {}, context.get("git") or {}
    probes = [p for p in context.get("probes") or [] if isinstance(p, dict)]
    probe = {p.get("id"): p for p in probes}
    esp32 = context.get("mode") == "esp32"
    stats = {dev: _sensor_stats(rows, dev) for dev, _, _ in SERIES}
    running = {dev: bool((procs.get(dev) or {}).get("running")) or (esp32 and dev == "sensor01") for dev, _, _ in SERIES}
    fwd, rej = bridge.get("forwarded") or 0, bridge.get("rejected") or 0
    parts: list[str] = []

    def section(key: str, name: str, headline: str, body: str) -> None:
        number = sum(p.startswith("<section") for p in parts) + 1
        parts.append(f'<section id="sec-{key}"><p class="kicker">{number:02d} / {name}</p><h2>{headline}</h2>{body}</section>')

    parts.append(
        f'<header class="cover"><p class="kicker">{now:%d %b %Y} · {now:%H:%M}</p>'
        f'<div class="lead"><h1>{esc(title)}</h1><p>Live state of the greenhouse testbed at the time of export.</p></div>'
        f'<div class="meta"><div><b>{esc(author)}</b><span>UniKL MIIT</span></div>'
        f'<div><b>{"ESP32 and simulator" if esp32 else "Two simulated sensors"}</b><span>{len(rows)} buffered readings</span></div>'
        f'<div><b>Revision {esc(str(git.get("head") or "unknown"))}</b><span>Branch {esc(str(git.get("branch") or "unknown"))}</span></div></div></header>'
    )

    if sections["executive_summary"]:
        head, detail, tone = _compute_pipeline_summary(context)
        if tone == "ok":
            head = "Both zones are reporting."
            detail = f"{fwd:,} readings forwarded, {'none' if not rej else format(rej, ',')} rejected."
        else:
            head += "."
        cols = []
        for dev, name, _ in SERIES:
            last = stats[dev]["latest"] or {}
            value = f"{_fmt_num(last.get('temperature'), ' °C')}, {_fmt_num(last.get('hum'), '% RH')}" if last else "No reading"
            cols.append(f'<div class="col"><h3>{name}</h3><p>{value}<br>{dev}, {"running" if running[dev] else "stopped"}</p></div>')
        up = sum(v == "active" for v in services.values())
        boxes = vm.get("docker") or []
        cols.append(
            f'<div class="col key"><h3>Platform</h3><p>{up} of {len(services)} services active<br>'
            f'{sum(str(d.get("status", "")).lower().startswith("up") for d in boxes)} of {len(boxes)} containers up</p></div>'
        )
        parts.append(f'<section class="statement" id="sec-executive-summary"><p class="kicker">01 / Summary</p><h2>{esc(head)}<em>{esc(detail)}</em></h2><div class="cols">{"".join(cols)}</div></section>')

    if sections["telemetry_charts"]:
        span = ""
        epochs = [e for e in (parse_epoch(r.get("ts")) for r in rows) if e]
        if len(epochs) > 1:
            minutes = (max(epochs) - min(epochs)) / 60
            span = f"{minutes:.0f} minutes" if minutes >= 1.5 else f"{minutes * 60:.0f} seconds"
        summary = _table(
            ("Sensor", "Readings", "Temp. min", "Temp. mean", "Temp. max", "Hum. min", "Hum. mean", "Hum. max"),
            [(f"{name}, {dev}", f"{s['count']:,}", *(_fmt_num(s[k], "°") for k in ("temp_min", "temp_avg", "temp_max")), *(_fmt_num(s[k], "%") for k in ("hum_min", "hum_avg", "hum_max")))
             for dev, name, _ in SERIES for s in (stats[dev],)],
            ("k",) + ("n",) * 7,
        )
        recent = _table(
            ("Time", "Sensor", "Temperature", "Humidity", "Delivery"),
            [(datetime.fromtimestamp(parse_epoch(r.get("ts")) or 0).strftime("%H:%M:%S"), esc(f"{r.get('zone')}, {r.get('device')}"), _fmt_num(r.get("temperature"), " °C"), _fmt_num(r.get("hum"), "%"),
              _state("Bridge running" if r.get("bridge_running") else "Bridge stopped", bool(r.get("bridge_running")))) for r in reversed(rows[-6:])],
            ("m", "k", "n", "n"),
        )
        section(
            "telemetry-charts", "Telemetry", f"{len(rows):,} readings{' over ' + span if span else ''}." if rows else "No readings buffered.",
            f'<div class="chart"><h3>Temperature, °C</h3>{_render_svg_chart("Temperature by zone", "°C", "temperature", rows, (15, 40))}</div>'
            f'<div class="chart"><h3>Relative humidity, %</h3>{_render_svg_chart("Relative humidity by zone", "%", "hum", rows, (30, 90))}</div>'
            + ('<p class="note">Lines show the average per time slice. The full range is in the table below.</p>' if len(rows) > 96 else "")
            + f'<div class="block"><h3>Range by sensor</h3>{summary}</div>'
            + (f'<div class="block"><h3>Latest readings</h3>{recent}</div>' if rows else ""),
        )

    if sections["security_posture"]:
        def up(pid: str) -> bool:
            return bool((probe.get(pid) or {}).get("up"))

        def svc(name: str) -> str:
            return str(services.get(name, "unknown"))

        closed = "mosquitto_1883" in probe and not up("mosquitto_1883")
        live = [
            ("MQTT over mutual TLS", "Sensors and bridge present a certificate on port 8883", _state("Listening" if up("mosquitto_8883") else "Down", up("mosquitto_8883"))),
            ("Plaintext MQTT", "Port 1883 from the Lab 1 baseline", _state("Closed" if closed else "Open", closed)),
            ("oneM2M over mutual TLS", "nginx binds the certificate name to the oneM2M origin on port 8443", _state("Listening" if up("nginx_8443") else "Down", up("nginx_8443"))),
            ("Firewall", "UFW allows ports 22 and 8443 from the host only", _state(svc("ufw").capitalize(), svc("ufw") == "active")),
            ("Brute-force blocking", "fail2ban bans repeated SSH failures for 30 minutes", _state(svc("fail2ban").capitalize(), svc("fail2ban") == "active")),
            ("Log shipping", "Host security events reach the monitoring stack", _state(svc("greenhouse-logshipper").capitalize(), svc("greenhouse-logshipper") == "active")),
        ]
        recorded = [
            ("Certificate revocation", "90-day CRL, sensor02 revoked and replaced by sensor02b", "Lab 3, Lab 7"),
            ("Least-privilege topics", "Each device may publish only to its own topic", "Lab 3"),
            ("oneM2M access control", "Requests outside the policy return 403 with code 4103", "Lab 5"),
            ("Named roles", "secadmin, operator and auditor on the VM and in Grafana", "Lab 4, Lab 7"),
            ("Signed updates", "Tampered, replayed and older updates are refused", "Lab 3"),
        ]
        faults = sum('class="bad"' in r[2] for r in live)
        endpoints = [
            (esc(str(p.get("label"))), esc(f"{p.get('host')}:{p.get('port')}"), "Closed" if p.get("expect_closed") else "Open",
             _state("Open" if p.get("up") else "Closed", bool(p.get("up")) != bool(p.get("expect_closed"))), _fmt_num(p.get("latency_ms"), " ms") if p.get("up") else "")
            for p in probes
        ]
        section(
            "security-posture", "Security", "Every live check passes." if not faults else f"{faults} live check{'s' if faults > 1 else ''} need attention.",
            _table(("Checked at export", "What it does", "State"), live, ("k",), widths=("27%", "56%", "17%"))
            + f'<div class="block"><h3>Verified earlier in the labs</h3>{_table(("Control", "What it does", "Recorded in"), recorded, ("k",), widths=("27%", "56%", "17%"))}</div>'
            + f'<div class="block"><h3>Endpoints</h3>{_table(("Endpoint", "Address", "Expected", "Observed", "Latency"), endpoints, ("k", "m", "", "", "n"))}</div>',
        )

    if sections["infra_docker"]:
        online = bool(vm.get("online"))
        def meter(label: str, value: str) -> str:
            return f'<div class="col"><h3>{label}</h3><p class="figure">{value}</p>'
        cols = (
            meter("VM memory", f"{vm.get('ram_pct', 0):.0f}%") + f"<p>{vm.get('ram_used_mb', 0):,} of {vm.get('ram_total_mb', 0):,} MB usable</p></div>"
            + meter("VM disk", f"{vm.get('disk_pct', 0):.0f}%") + f"<p>{vm.get('disk_used_gb', 0)} of {vm.get('disk_total_gb', 0)} GB</p></div>"
            + meter("VM processor", f"{vm.get('cpu_pct', 0):.0f}%") + f"<p>Load {esc(str(vm.get('load_avg') or 'n/a'))}</p></div>"
            + meter("Host memory", f"{host.get('ram_pct', 0):.0f}%") + f"<p>{host.get('ram_used_gb', 0)} of {host.get('ram_total_gb', 0)} GB</p></div>"
        )
        svc_rows = [(esc(n), "Ubuntu VM", _state(str(s).capitalize(), s == "active")) for n, s in services.items()]
        svc_rows += [
            ("mosquitto", "Windows host", _state(str(host.get("mosquitto_service", "unknown")).capitalize(), host.get("mosquitto_service") == "running")),
            ("logshipper", "Windows host", _state("Running" if host.get("logshipper_running") else "Stopped", bool(host.get("logshipper_running")))),
        ]
        boxes = [(esc(str(d.get("name"))), esc(str(d.get("image"))), _state(str(d.get("status")), str(d.get("status", "")).lower().startswith("up"))) for d in vm.get("docker") or []]
        section(
            "infra-docker", "Infrastructure", f"The VM has been up for {esc(str(vm.get('uptime')))}." if online else "The VM is offline.",
            f'<div class="cols">{cols}</div>'
            f'<div class="block"><h3>Services</h3>{_table(("Service", "Runs on", "State"), svc_rows, ("k",), widths=("40%", "35%", "25%"))}</div>'
            f'<div class="block"><h3>Containers</h3>{_table(("Container", "Image", "State"), boxes, ("k", "m"), widths=("40%", "35%", "25%"))}</div>'
            '<p class="note">VM allocation is fixed at 3072 MB RAM / 4 vCPU.</p>',
        )

    if sections["logs"]:
        body = "".join(_log_block(context, s, limit) for s in streams) or '<p class="note">No log streams selected.</p>'
        section("logs", "Logs", "Latest events by source.", body + '<p class="note">Credentials are redacted. Routine broker acknowledgements and deliveries are left out.</p>')

    if sections["lab_compliance"]:
        lab_rows = [(esc(scope), esc(domain), esc(text), _state({"PASS": "Pass"}.get(status, "Deferred"), status == "PASS")) for scope, domain, text, status in LAB_COMPLIANCE_ROWS]
        section("lab-compliance", "Lab compliance", "Labs 1 to 7 are complete. The physical sensor is next.", _table(("Lab", "Focus", "Evidence", "Status"), lab_rows, ("k",), widths=("11%", "24%", "53%", "12%")))

    css = (BASE_DIR / "report.css").read_text(encoding="utf-8").replace("__PAPER__", paper).replace("__FOOT__", re.sub(r'[\\"<>\n]', "", title))
    return (
        f'<!doctype html><html lang="en" class="{paper.lower()}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
        f"<title>{esc(title)}</title><style>{_font_faces()}{css}</style></head><body>{''.join(parts)}</body></html>"
    )


def render_html_to_pdf(html_content: str, timeout_s: float = 45.0) -> bytes:
    """Render standalone HTML to PDF using local Chrome/Edge under .local/chrome-profile & .local/export-tmp."""
    browser_name, browser_path = detect_pdf_browser()
    if browser_path is None:
        raise RuntimeError("Headless Chrome/Edge executable not found; use format='html' preview/print.")

    os.makedirs(CHROME_PROFILE_DIR, exist_ok=True)
    os.makedirs(EXPORT_TMP_DIR, exist_ok=True)

    token = uuid.uuid4().hex
    html_path = (EXPORT_TMP_DIR / f"report-{token}.html").resolve()
    pdf_path = (EXPORT_TMP_DIR / f"report-{token}.pdf").resolve()

    # Safety assertion: strictly remain inside EXPORT_TMP_DIR
    export_root = EXPORT_TMP_DIR.resolve()
    if html_path.parent != export_root or pdf_path.parent != export_root:
        raise RuntimeError("Invalid export temp path")

    try:
        html_path.write_text(html_content, encoding="utf-8")
        cmd = [
            str(browser_path),
            "--headless=new",
            "--no-sandbox",
            "--disable-gpu",
            f"--user-data-dir={CHROME_PROFILE_DIR.resolve()}",
            f"--print-to-pdf={pdf_path}",
            "--no-pdf-header-footer",
            html_path.as_uri(),
        ]
        with _PDF_RENDER_LOCK:
            res = subprocess.run(
                cmd,
                cwd=str(REPO_ROOT),
                capture_output=True,
                text=True,
                timeout=timeout_s,
                check=False,
            )
            # On Windows, chrome.exe may return 0 while its headless child finishes writing the PDF.
            deadline = time.monotonic() + min(25.0, max(5.0, timeout_s))
            last_size = -1
            stable_ticks = 0
            pdf_bytes = b""
            while time.monotonic() < deadline:
                if pdf_path.exists():
                    try:
                        cur_size = pdf_path.stat().st_size
                        if cur_size > 0:
                            data = pdf_path.read_bytes()
                            if data.startswith(b"%PDF-") and b"%%EOF" in data[-1024:]:
                                if cur_size == last_size:
                                    stable_ticks += 1
                                else:
                                    stable_ticks = 1
                                    last_size = cur_size
                                if stable_ticks >= 2:
                                    pdf_bytes = data
                                    break
                            else:
                                last_size = cur_size
                                stable_ticks = 0
                    except OSError:
                        pass
                time.sleep(0.06)
        if not pdf_bytes:
            if not pdf_path.exists():
                raise RuntimeError(f"{browser_name} PDF generation failed (exit={res.returncode})")
            pdf_bytes = pdf_path.read_bytes()
        if not pdf_bytes.startswith(b"%PDF-"):
            raise RuntimeError(f"{browser_name} produced invalid PDF output")
        return pdf_bytes
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError(f"{browser_name} PDF generation timed out after {timeout_s:.0f}s") from exc
    finally:
        for p in (html_path, pdf_path):
            for _ in range(5):
                try:
                    p.unlink(missing_ok=True)
                    break
                except OSError:
                    time.sleep(0.05)


def export_report(context: dict[str, Any], options: dict[str, Any] | None = None) -> tuple[bytes, str, str]:
    """Generate HTML or PDF report. Returns (body_bytes, content_type, filename)."""
    opts = options if isinstance(options, dict) else {}
    fmt = str(opts.get("format") or "pdf").strip().lower()
    if fmt not in VALID_REPORT_FORMATS:
        raise ValueError(f"format must be one of {', '.join(VALID_REPORT_FORMATS)}")

    html_doc = render_report_html(context, opts)
    stamp = _file_timestamp()
    if fmt == "html":
        return html_doc.encode("utf-8"), "text/html; charset=utf-8", f"greenhouse-report-{stamp}.html"

    pdf_bytes = render_html_to_pdf(html_doc)
    return pdf_bytes, "application/pdf", f"greenhouse-report-{stamp}.pdf"
