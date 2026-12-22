#!/usr/bin/env python3
"""Smart Greenhouse Control Panel — CSV/ZIP and HTML/PDF report exporters (stdlib only)."""

from __future__ import annotations

import csv
from datetime import datetime, timezone
import html
import io
import json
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
VALID_THEMES = ("light", "dark")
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


def _render_svg_chart(
    title: str,
    unit: str,
    field: str,
    rows: list[dict[str, Any]],
    colors: dict[str, str],
    theme: str,
    default_bounds: tuple[float, float],
) -> str:
    """Render a crisp, publication-grade inline SVG time-series chart."""
    w, h = 540, 215
    pad_l, pad_r, pad_t, pad_b = 46, 18, 30, 32
    plot_w = w - pad_l - pad_r
    plot_h = h - pad_t - pad_b

    grid_col = "#243247" if theme == "dark" else "#e2e8f0"
    axis_col = "#94a3b8" if theme == "dark" else "#64748b"
    title_col = "#f1f5f9" if theme == "dark" else "#0f172a"
    bg_col = "#0f1724" if theme == "dark" else "#ffffff"

    series: dict[str, list[tuple[float, float]]] = {"sensor01": [], "sensor02b": []}
    for idx, r in enumerate(rows):
        dev = r.get("device")
        val = r.get(field)
        if dev in series and isinstance(val, (int, float)):
            ep = parse_epoch(r.get("ts"))
            series[dev].append((ep if ep is not None else float(idx), float(val)))

    # Downsample gracefully if there are hundreds of points so SVG stays sleek
    for dev in list(series.keys()):
        pts = series[dev]
        if len(pts) > 120:
            step = max(1, len(pts) // 120)
            sampled = pts[::step]
            if sampled[-1] != pts[-1]:
                sampled.append(pts[-1])
            series[dev] = sampled

    all_pts = series["sensor01"] + series["sensor02b"]
    parts = [
        f'<svg class="chart-svg" viewBox="0 0 {w} {h}" width="100%" role="img" aria-label="{html.escape(title)}">',
        f'<rect x="0" y="0" width="{w}" height="{h}" rx="10" fill="{bg_col}" />',
        f'<text x="{pad_l}" y="19" font-size="12" font-weight="600" fill="{title_col}">{html.escape(title)}</text>',
    ]

    # Legend in top-right
    leg_x = w - 210
    for offset, (dev, label) in enumerate((("sensor01", "Zone A (sensor01)"), ("sensor02b", "Zone B (sensor02b)"))):
        lx = leg_x + offset * 105
        col = colors[dev]
        parts.append(f'<circle cx="{lx}" cy="15" r="4" fill="{col}" />')
        parts.append(f'<text x="{lx + 8}" y="19" font-size="10" fill="{axis_col}">{html.escape(label)}</text>')

    if not all_pts:
        y_min, y_max = default_bounds
        for i in range(5):
            yv = y_min + (y_max - y_min) * i / 4.0
            py = pad_t + plot_h - (i / 4.0) * plot_h
            parts.append(f'<line x1="{pad_l}" y1="{py:.1f}" x2="{w - pad_r}" y2="{py:.1f}" stroke="{grid_col}" stroke-width="1" />')
            parts.append(f'<text x="{pad_l - 6}" y="{py + 3:.1f}" text-anchor="end" font-size="9.5" fill="{axis_col}">{yv:.0f}{html.escape(unit)}</text>')
        parts.append(
            f'<text x="{pad_l + plot_w / 2:.1f}" y="{pad_t + plot_h / 2:.1f}" text-anchor="middle" '
            f'font-size="11" fill="{axis_col}">No telemetry samples buffered in current session</text>'
        )
        parts.append("</svg>")
        return "\n".join(parts)

    xs = [p[0] for p in all_pts]
    ys = [p[1] for p in all_pts]
    x_min, x_max = min(xs), max(xs)
    if x_max <= x_min:
        x_min -= 1.0
        x_max += 1.0

    raw_ymin, raw_ymax = min(ys), max(ys)
    span = max(2.0, raw_ymax - raw_ymin)
    y_min = raw_ymin - span * 0.15
    y_max = raw_ymax + span * 0.15
    if field == "hum":
        y_min = max(0.0, y_min)
        y_max = min(100.0, max(y_min + 5.0, y_max))

    def map_x(xv: float) -> float:
        return pad_l + ((xv - x_min) / (x_max - x_min)) * plot_w

    def map_y(yv: float) -> float:
        return pad_t + plot_h - ((yv - y_min) / (y_max - y_min)) * plot_h

    # Y gridlines + labels
    for i in range(5):
        frac = i / 4.0
        yv = y_min + (y_max - y_min) * frac
        py = pad_t + plot_h - frac * plot_h
        parts.append(f'<line x1="{pad_l}" y1="{py:.1f}" x2="{w - pad_r}" y2="{py:.1f}" stroke="{grid_col}" stroke-width="1" />')
        parts.append(f'<text x="{pad_l - 6}" y="{py + 3:.1f}" text-anchor="end" font-size="9.5" fill="{axis_col}">{yv:.1f}{html.escape(unit)}</text>')

    # X axis labels (start, mid, end)
    for frac, anchor in ((0.0, "start"), (0.5, "middle"), (1.0, "end")):
        xv = x_min + (x_max - x_min) * frac
        px = pad_l + frac * plot_w
        if xv > 1_000_000_000:
            lbl = datetime.fromtimestamp(xv, tz=timezone.utc).strftime("%H:%M:%S UTC")
        else:
            lbl = f"t+{int(xv)}"
        parts.append(f'<text x="{px:.1f}" y="{h - 10}" text-anchor="{anchor}" font-size="9.5" fill="{axis_col}">{html.escape(lbl)}</text>')

    # Series paths + subtle fills + endpoint markers
    for dev in ("sensor01", "sensor02b"):
        pts = series[dev]
        if not pts:
            continue
        col = colors[dev]
        coords = [(map_x(x), map_y(y)) for x, y in pts]
        if len(coords) == 1:
            cx, cy = coords[0]
            parts.append(f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="4.5" fill="{col}" />')
        else:
            poly = " ".join(f"{cx:.1f},{cy:.1f}" for cx, cy in coords)
            base_y = pad_t + plot_h
            area_pts = f"{coords[0][0]:.1f},{base_y:.1f} {poly} {coords[-1][0]:.1f},{base_y:.1f}"
            parts.append(f'<polygon points="{area_pts}" fill="{col}" fill-opacity="0.11" />')
            parts.append(f'<polyline fill="none" stroke="{col}" stroke-width="2.1" stroke-linejoin="round" stroke-linecap="round" points="{poly}" />')
            lx, ly = coords[-1]
            parts.append(f'<circle cx="{lx:.1f}" cy="{ly:.1f}" r="3.6" fill="{col}" />')

    parts.append("</svg>")
    return "\n".join(parts)


def _fmt_num(val: float | None, suffix: str = "") -> str:
    if val is None:
        return "--"
    return f"{val:.1f}{suffix}"


def _badge(text: str, tone: str = "neutral") -> str:
    return f'<span class="badge badge-{tone}">{html.escape(text)}</span>'


def _progress_bar(pct: float, tone: str = "ok") -> str:
    clamped = max(0.0, min(100.0, float(pct or 0.0)))
    return f'<div class="bar"><div class="bar-fill bar-{tone}" style="width:{clamped:.1f}%"></div></div>'


def render_report_html(context: dict[str, Any], options: dict[str, Any] | None = None) -> str:
    """Render a standalone, publication-grade HTML report suitable for browser preview or headless PDF."""
    opts = options if isinstance(options, dict) else {}

    title = str(opts.get("title") or "Smart Greenhouse IoT — Telemetry & Security Report").strip()[:160]
    author = str(opts.get("author") or "Smart Greenhouse Operations").strip()[:120]

    theme = str(opts.get("theme") or "light").strip().lower()
    if theme not in VALID_THEMES:
        raise ValueError(f"theme must be one of {', '.join(VALID_THEMES)}")

    raw_paper = str(opts.get("paper") or "A4").strip()
    if raw_paper.lower() == "a4":
        paper = "A4"
    elif raw_paper.lower() == "letter":
        paper = "Letter"
    else:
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
        log_streams = ["mosquitto", "nginx_onem2m", "ubuntu_auth", "docker_monitoring", "bridge"]
    else:
        if not isinstance(raw_streams, list):
            raise ValueError("log_streams must be a list")
        log_streams = []
        for s in raw_streams:
            if s == "sensors_proc":
                for sub in ("sensor01", "sensor02b"):
                    if sub not in log_streams:
                        log_streams.append(sub)
            elif isinstance(s, str) and s in REPORT_LOG_STREAMS:
                if s not in log_streams:
                    log_streams.append(s)
            else:
                raise ValueError(f"Unsupported log stream: {s!r}")

    max_log_rows = _parse_max_rows(opts.get("max_log_rows", 40), default=40, upper_bound=500)
    if max_log_rows is None:
        max_log_rows = 500

    now_utc = datetime.now(timezone.utc)
    gen_utc = now_utc.strftime("%Y-%m-%d %H:%M:%S UTC")
    gen_local = now_utc.astimezone().strftime("%Y-%m-%d %H:%M:%S %z")

    mode = str(context.get("mode", "virtual"))
    git = context.get("git") or {}
    procs = context.get("processes") or {}
    vm = context.get("vm_stats") or {}
    host = context.get("host_stats") or {}
    bridge = context.get("bridge") or {"forwarded": 0, "rejected": 0}
    probes = list(context.get("probes") or [])
    p_map = {p.get("id"): p for p in probes if isinstance(p, dict)}
    telemetry_rows = _get_telemetry_rows(context)
    telemetry_live = context.get("telemetry") or {}
    last_seen = context.get("last_seen_ts") or {}

    pipeline_title, pipeline_desc, pipeline_tone = _compute_pipeline_summary(context)

    if theme == "dark":
        css_vars = """
            --bg: #0b111b;
            --surface: #111a28;
            --surface-alt: #162133;
            --border: #24334a;
            --text: #f1f5f9;
            --muted: #cbd5e1;
            --subtle: #94a3b8;
            --accent: #34d399;
            --accent-2: #38bdf8;
            --ok-bg: rgba(16,185,129,0.16);
            --ok-fg: #6ee7b7;
            --warn-bg: rgba(245,158,11,0.16);
            --warn-fg: #fcd34d;
            --danger-bg: rgba(239,68,68,0.16);
            --danger-fg: #fca5a5;
            --neutral-bg: rgba(148,163,184,0.15);
            --neutral-fg: #cbd5e1;
            --log-bg: #070c14;
        """
    else:
        css_vars = """
            --bg: #ffffff;
            --surface: #f8fafc;
            --surface-alt: #f1f5f9;
            --border: #dbe3ee;
            --text: #0f172a;
            --muted: #334155;
            --subtle: #64748b;
            --accent: #059669;
            --accent-2: #0284c7;
            --ok-bg: #dcfce7;
            --ok-fg: #166534;
            --warn-bg: #fef3c7;
            --warn-fg: #92400e;
            --danger-bg: #fee2e2;
            --danger-fg: #991b1b;
            --neutral-bg: #e2e8f0;
            --neutral-fg: #334155;
            --log-bg: #0f172a;
        """

    blocks: list[str] = []

    # ---- Section 1: Executive Summary ----
    if sections.get("executive_summary"):
        s1_t = telemetry_live.get("sensor01") or {}
        s2_t = telemetry_live.get("sensor02b") or {}
        s1_run = bool((procs.get("sensor01") or {}).get("running"))
        s2_run = bool((procs.get("sensor02b") or {}).get("running"))
        br_run = bool((procs.get("bridge") or {}).get("running"))
        vm_svcs = vm.get("services") or {}
        svc_active = sum(1 for v in vm_svcs.values() if v == "active")
        svc_total = len(vm_svcs) or 7
        dk_count = len(vm.get("docker") or [])

        s1_val = f"{_fmt_num(s1_t.get('temperature'), ' °C')} · {_fmt_num(s1_t.get('hum'), '% RH')}" if s1_t else "No reading"
        s2_val = f"{_fmt_num(s2_t.get('temperature'), ' °C')} · {_fmt_num(s2_t.get('hum'), '% RH')}" if s2_t else "No reading"
        s1_badge = _badge("ESP32 HW", "warn") if mode == "esp32" else (_badge("LIVE", "ok") if s1_run else _badge("OFFLINE", "danger"))
        s2_badge = _badge("LIVE", "ok") if s2_run else _badge("OFFLINE", "danger")
        br_badge = _badge("RUNNING", "ok") if br_run else _badge("PAUSED", "warn")
        vm_badge = _badge("ONLINE", "ok") if vm.get("online") else _badge("OFFLINE", "danger")

        blocks.append(f"""
        <section class="section" id="sec-executive-summary">
          <div class="sec-head">
            <h2>1. Executive Summary</h2>
            <span class="sec-kicker">Live Operational Snapshot</span>
          </div>
          <div class="kpi-grid">
            <div class="kpi">
              <div class="kpi-top"><span class="kpi-label">Pipeline State</span>{_badge(pipeline_title, pipeline_tone)}</div>
              <div class="kpi-val">{html.escape(pipeline_title)}</div>
              <div class="kpi-sub">{html.escape(pipeline_desc)}</div>
            </div>
            <div class="kpi">
              <div class="kpi-top"><span class="kpi-label">Zone A · sensor01</span>{s1_badge}</div>
              <div class="kpi-val">{html.escape(s1_val)}</div>
              <div class="kpi-sub">mTLS :8883 · Last seen: {html.escape(format_timestamp(last_seen.get('sensor01') or s1_t.get('ts'), 'iso_utc') or 'N/A')}</div>
            </div>
            <div class="kpi">
              <div class="kpi-top"><span class="kpi-label">Zone B · sensor02b</span>{s2_badge}</div>
              <div class="kpi-val">{html.escape(s2_val)}</div>
              <div class="kpi-sub">mTLS :8883 · Last seen: {html.escape(format_timestamp(last_seen.get('sensor02b') or s2_t.get('ts'), 'iso_utc') or 'N/A')}</div>
            </div>
            <div class="kpi">
              <div class="kpi-top"><span class="kpi-label">MQTT-to-Mobius Bridge</span>{br_badge}</div>
              <div class="kpi-val">{int(bridge.get('forwarded', 0))} fwd / {int(bridge.get('rejected', 0))} rej</div>
              <div class="kpi-sub">Last device: {html.escape(str(bridge.get('last_device') or 'none'))} · HTTPS mTLS :8443</div>
            </div>
            <div class="kpi">
              <div class="kpi-top"><span class="kpi-label">Ubuntu Server VM</span>{vm_badge}</div>
              <div class="kpi-val">{svc_active}/{svc_total} services · {dk_count}/3 Docker</div>
              <div class="kpi-sub">Fixed 3072 MB RAM / 4 vCPU · RAM {vm.get('ram_used_mb', 0)}/{vm.get('ram_total_mb', 3072)} MB</div>
            </div>
            <div class="kpi">
              <div class="kpi-top"><span class="kpi-label">Telemetry &amp; Audit Posture</span>{_badge('12/12 M1-M12', 'ok')}</div>
              <div class="kpi-val">{len(telemetry_rows)} buffered samples</div>
              <div class="kpi-sub">Labs 1-7 PASS · All 5 Wave 3 alerts &lt;60s · SR-13 HW deferred</div>
            </div>
          </div>
        </section>
        """)

    # ---- Section 2: Telemetry Analytics & Inline SVG Charts ----
    if sections.get("telemetry_charts"):
        st1 = _sensor_stats(telemetry_rows, "sensor01")
        st2 = _sensor_stats(telemetry_rows, "sensor02b")
        temp_svg = _render_svg_chart(
            "Temperature Trend (°C)",
            "°",
            "temperature",
            telemetry_rows,
            {"sensor01": "#10b981", "sensor02b": "#0ea5e9"},
            theme,
            (18.0, 36.0),
        )
        hum_svg = _render_svg_chart(
            "Relative Humidity Trend (% RH)",
            "%",
            "hum",
            telemetry_rows,
            {"sensor01": "#8b5cf6", "sensor02b": "#f59e0b"},
            theme,
            (35.0, 95.0),
        )

        stat_rows_html = []
        for dev, zone, st in (("sensor01", "Zone A", st1), ("sensor02b", "Zone B", st2)):
            latest = st["latest"] or telemetry_live.get(dev) or {}
            running = bool((procs.get(dev) or {}).get("running"))
            st_badge = _badge("ESP32 HW", "warn") if (dev == "sensor01" and mode == "esp32") else (_badge("LIVE", "ok") if running else _badge("OFFLINE", "danger"))
            stat_rows_html.append(
                f"<tr>"
                f"<td><strong>{html.escape(dev)}</strong> <span class='muted'>({zone})</span></td>"
                f"<td>{st_badge}</td>"
                f"<td class='num'>{st['count']}</td>"
                f"<td class='num'>{_fmt_num(latest.get('temperature'), ' °C')}</td>"
                f"<td class='num'>{_fmt_num(st['temp_min'], '°')} / {_fmt_num(st['temp_avg'], '°')} / {_fmt_num(st['temp_max'], '°')}</td>"
                f"<td class='num'>{_fmt_num(latest.get('hum'), '%')}</td>"
                f"<td class='num'>{_fmt_num(st['hum_min'], '%')} / {_fmt_num(st['hum_avg'], '%')} / {_fmt_num(st['hum_max'], '%')}</td>"
                f"</tr>"
            )

        recent_readings = telemetry_rows[-20:][::-1]
        reading_rows_html = []
        for r in recent_readings:
            br_ok = bool(r.get("bridge_running"))
            reading_rows_html.append(
                f"<tr>"
                f"<td class='mono'>{html.escape(format_timestamp(r.get('ts'), 'iso_utc'))}</td>"
                f"<td class='mono'>{html.escape(str(r.get('device', '')))}</td>"
                f"<td>{html.escape(str(r.get('zone', '')))}</td>"
                f"<td class='num'>{_fmt_num(r.get('temperature'), ' °C')}</td>"
                f"<td class='num'>{_fmt_num(r.get('hum'), '% RH')}</td>"
                f"<td>{_badge('Forwarded' if br_ok else 'Local Only', 'ok' if br_ok else 'warn')}</td>"
                f"</tr>"
            )
        if not reading_rows_html:
            reading_rows_html.append("<tr><td colspan='6' class='muted center'>No telemetry readings buffered in this Control Panel session.</td></tr>")

        blocks.append(f"""
        <section class="section" id="sec-telemetry-charts">
          <div class="sec-head">
            <h2>2. Environmental Telemetry &amp; Trends</h2>
            <span class="sec-kicker">Zone A &amp; Zone B Rolling Buffer ({len(telemetry_rows)} samples)</span>
          </div>
          <div class="chart-grid">
            <div class="chart-card">{temp_svg}</div>
            <div class="chart-card">{hum_svg}</div>
          </div>
          <div class="card">
            <h3>Sensor Statistical Summary (Min / Avg / Max)</h3>
            <table>
              <thead>
                <tr>
                  <th>Sensor / Zone</th>
                  <th>State</th>
                  <th class="num">Samples</th>
                  <th class="num">Latest Temp</th>
                  <th class="num">Temp Min / Avg / Max</th>
                  <th class="num">Latest Hum</th>
                  <th class="num">Hum Min / Avg / Max</th>
                </tr>
              </thead>
              <tbody>{''.join(stat_rows_html)}</tbody>
            </table>
          </div>
          <div class="card">
            <h3>Recent Telemetry Readings (Latest {len(recent_readings)})</h3>
            <table>
              <thead>
                <tr>
                  <th>Timestamp (UTC)</th>
                  <th>Device</th>
                  <th>Zone</th>
                  <th class="num">Temperature</th>
                  <th class="num">Humidity</th>
                  <th>Uplink State</th>
                </tr>
              </thead>
              <tbody>{''.join(reading_rows_html)}</tbody>
            </table>
          </div>
        </section>
        """)

    # ---- Section 3: Security Posture ----
    if sections.get("security_posture"):
        mosq_up = bool((p_map.get("mosquitto_8883") or {}).get("up"))
        p1883_open = bool((p_map.get("mosquitto_1883") or {}).get("up"))
        nginx_up = bool((p_map.get("nginx_8443") or {}).get("up"))
        vm_svcs = vm.get("services") or {}
        ufw_ok = vm_svcs.get("ufw") == "active"
        f2b_ok = vm_svcs.get("fail2ban") == "active"

        sec_cards = [
            ("MQTT mTLS :8883", "ACTIVE" if mosq_up else "DOWN", "ok" if mosq_up else "danger", "TLS 1.2+ mutual auth, per-device topic ACL, 192.168.56.1"),
            ("Plaintext :1883", "OPEN (!)" if p1883_open else "CLOSED", "danger" if p1883_open else "ok", "Legacy Lab 1 plaintext port disabled in secure.conf"),
            ("Nginx mTLS :8443", "ACTIVE" if nginx_up else "DOWN", "ok" if nginx_up else "danger", "CN-to-X-M2M-Origin binding & client cert CRL verification"),
            ("UFW Firewall", str(vm_svcs.get("ufw", "unknown")).upper(), "ok" if ufw_ok else "warn", "Host-only 22/tcp & 8443/tcp from 192.168.56.1; :7579 denied"),
            ("fail2ban IPS", str(vm_svcs.get("fail2ban", "unknown")).upper(), "ok" if f2b_ok else "warn", "SSH brute-force protection (30m ban, live-verified on A7)"),
            ("90-Day PKI CRL", "ENFORCED", "ok", "EC P-256 Root CA + 9 leaf certs; sensor02 revoked -> sensor02b"),
            ("Multi-Layer RBAC", "ENFORCED", "ok", "VM secadmin/operator/auditor · Grafana Viewer/Admin · Node-RED auth"),
            ("oneM2M ACP Deny", "RSC 4103", "ok", "Explicit /admin-acp & /telemetry-acp; 30-day data retention"),
        ]

        sec_html = "".join(
            f"<div class='sec-pill'>"
            f"<div class='sec-pill-top'><strong>{html.escape(name)}</strong>{_badge(st, tone)}</div>"
            f"<div class='sec-pill-desc'>{html.escape(desc)}</div>"
            f"</div>"
            for name, st, tone, desc in sec_cards
        )

        probe_rows = []
        for p in probes:
            up = bool(p.get("up"))
            expect_closed = bool(p.get("expect_closed"))
            if expect_closed:
                expected = "CLOSED"
                observed = "OPEN (!)" if up else "CLOSED"
                tone = "danger" if up else "ok"
            else:
                expected = "UP"
                observed = "UP" if up else "DOWN"
                tone = "ok" if up else "danger"
            lat = f"{p.get('latency_ms')} ms" if p.get("latency_ms") is not None else "--"
            probe_rows.append(
                f"<tr>"
                f"<td><strong>{html.escape(str(p.get('label', '')))}</strong></td>"
                f"<td class='mono'>{html.escape(str(p.get('host', '')))}:{html.escape(str(p.get('port', '')))}</td>"
                f"<td>{expected}</td>"
                f"<td>{_badge(observed, tone)}</td>"
                f"<td class='num mono'>{html.escape(lat)}</td>"
                f"</tr>"
            )

        blocks.append(f"""
        <section class="section" id="sec-security-posture">
          <div class="sec-head">
            <h2>3. Security Posture &amp; Control Verification</h2>
            <span class="sec-kicker">Defense-in-Depth Controls</span>
          </div>
          <div class="sec-grid">{sec_html}</div>
          <div class="card">
            <h3>Live Network Endpoint Probes</h3>
            <table>
              <thead>
                <tr>
                  <th>Endpoint</th>
                  <th>Address</th>
                  <th>Expected</th>
                  <th>Observed</th>
                  <th class="num">Latency</th>
                </tr>
              </thead>
              <tbody>{''.join(probe_rows) or '<tr><td colspan="5" class="muted center">No probes available</td></tr>'}</tbody>
            </table>
          </div>
        </section>
        """)

    # ---- Section 4: Infrastructure & Docker ----
    if sections.get("infra_docker"):
        vm_online = bool(vm.get("online"))
        vm_ram_pct = float(vm.get("ram_pct") or 0.0)
        vm_cpu_pct = float(vm.get("cpu_pct") or 0.0)
        vm_disk_pct = float(vm.get("disk_pct") or 0.0)
        host_cpu = float(host.get("cpu_pct") or 0.0)
        host_ram = float(host.get("ram_pct") or 0.0)

        expected_svcs = ("nginx", "mobius", "mysql", "fail2ban", "ufw", "docker", "greenhouse-logshipper")
        vm_svcs = vm.get("services") or {}
        svc_rows = []
        for sname in expected_svcs:
            st = str(vm_svcs.get(sname, "unknown"))
            svc_rows.append(
                f"<tr><td class='mono'>{html.escape(sname)}</td>"
                f"<td>{_badge(st, 'ok' if st == 'active' else ('warn' if st == 'unknown' else 'danger'))}</td></tr>"
            )

        docker_list = list(vm.get("docker") or [])
        dk_rows = []
        for c in docker_list:
            if isinstance(c, dict):
                cname = str(c.get("name", "container"))
                cimg = str(c.get("image", ""))
                cst = str(c.get("status", "unknown"))
            else:
                parts = str(c).split("|")
                cname = parts[0] if parts else "container"
                cst = parts[1] if len(parts) > 1 else "unknown"
                cimg = parts[2] if len(parts) > 2 else ""
            dk_rows.append(
                f"<tr><td class='mono'>{html.escape(cname)}</td>"
                f"<td class='mono muted'>{html.escape(cimg)}</td>"
                f"<td>{_badge(cst, 'ok' if cst.lower().startswith('up') else 'warn')}</td></tr>"
            )
        if not dk_rows:
            dk_rows.append("<tr><td colspan='3' class='muted center'>No Docker containers reported (VM offline or Docker inactive).</td></tr>")

        blocks.append(f"""
        <section class="section" id="sec-infra-docker">
          <div class="sec-head">
            <h2>4. Host, Ubuntu VM &amp; Docker Monitoring Infrastructure</h2>
            <span class="sec-kicker">Fixed VM Spec: 3072 MB RAM / 4 vCPU (Hyper-V)</span>
          </div>
          <div class="two-col">
            <div class="card">
              <h3>Windows 11 Host (192.168.56.1)</h3>
              <div class="metric-row"><span>CPU Utilization ({host.get('cpu_cores', '--')} cores)</span><strong>{host_cpu:.1f}%</strong></div>
              {_progress_bar(host_cpu, 'warn' if host_cpu >= 85 else 'ok')}
              <div class="metric-row"><span>Memory ({host.get('ram_used_gb', 0)} / {host.get('ram_total_gb', 0)} GB)</span><strong>{host_ram:.0f}%</strong></div>
              {_progress_bar(host_ram, 'warn' if host_ram >= 88 else 'ok')}
              <div class="kv-list">
                <div><span>Mosquitto Service</span>{_badge(str(host.get('mosquitto_service', 'unknown')), 'ok' if host.get('mosquitto_service') == 'running' else 'danger')}</div>
                <div><span>Windows Logshipper</span>{_badge('running' if host.get('logshipper_running') else 'stopped', 'ok' if host.get('logshipper_running') else 'warn')}</div>
              </div>
            </div>
            <div class="card">
              <h3>Ubuntu 24.04.5 LTS VM (192.168.56.10)</h3>
              <div class="metric-row"><span>vCPU (4 cores · load {html.escape(str(vm.get('load_avg', '--')))})</span><strong>{vm_cpu_pct:.1f}%</strong></div>
              {_progress_bar(vm_cpu_pct, 'warn' if vm_cpu_pct >= 85 else 'ok')}
              <div class="metric-row"><span>RAM ({vm.get('ram_used_mb', 0)} / {vm.get('ram_total_mb', 3072)} MB · Fixed 3072 MB)</span><strong>{vm_ram_pct:.1f}%</strong></div>
              {_progress_bar(vm_ram_pct, 'warn' if vm_ram_pct >= 85 else 'ok')}
              <div class="metric-row"><span>Disk ({vm.get('disk_used_gb', 0)} / {vm.get('disk_total_gb', 0)} GB)</span><strong>{vm_disk_pct:.1f}%</strong></div>
              {_progress_bar(vm_disk_pct, 'warn' if vm_disk_pct >= 85 else 'ok')}
              <div class="kv-list">
                <div><span>VM State &amp; Uptime</span>{_badge(f"UP {vm.get('uptime', '')}".strip() if vm_online else 'OFFLINE', 'ok' if vm_online else 'danger')}</div>
              </div>
            </div>
          </div>
          <div class="two-col">
            <div class="card">
              <h3>Ubuntu VM Systemd Services (7)</h3>
              <table>
                <thead><tr><th>Service</th><th>Status</th></tr></thead>
                <tbody>{''.join(svc_rows)}</tbody>
              </table>
            </div>
            <div class="card">
              <h3>Docker Monitoring Stack ({len(docker_list)} Containers)</h3>
              <table>
                <thead><tr><th>Container</th><th>Image</th><th>Status</th></tr></thead>
                <tbody>{''.join(dk_rows)}</tbody>
              </table>
            </div>
          </div>
        </section>
        """)

    # ---- Section 5: Log Excerpts ----
    if sections.get("logs"):
        log_cards: list[str] = []
        for sname in log_streams:
            raw_entries = _slice_tail(_extract_stream_entries(context, sname), max_log_rows)
            formatted_lines: list[str] = []
            for item in raw_entries:
                text = sanitize_text(item.get("raw") if isinstance(item, dict) else item).strip()
                if not text:
                    continue
                lvl = _infer_log_level(text)
                cls = "ll-err" if lvl == "error" else ("ll-warn" if lvl == "warn" else ("ll-ok" if lvl == "ok" else "ll-info"))
                formatted_lines.append(f'<div class="ll {cls}">{html.escape(text)}</div>')
            body_html = "".join(formatted_lines) if formatted_lines else '<div class="ll ll-muted">(No log lines buffered for this stream)</div>'
            log_cards.append(
                f'<div class="card log-card">'
                f'<div class="log-head"><h3>{html.escape(sname)}</h3><span class="muted mono">{len(formatted_lines)} lines (cap {max_log_rows})</span></div>'
                f'<div class="log-box">{body_html}</div>'
                f'</div>'
            )
        blocks.append(f"""
        <section class="section" id="sec-logs">
          <div class="sec-head">
            <h2>5. Selected Security &amp; Telemetry Log Excerpts</h2>
            <span class="sec-kicker">Sanitized · Up to {max_log_rows} lines/stream</span>
          </div>
          {''.join(log_cards) or '<div class="card muted">No log streams selected.</div>'}
        </section>
        """)

    # ---- Section 6: Labs 1-7 Compliance Matrix ----
    if sections.get("lab_compliance"):
        lab_rows_html = []
        for lab_id, focus, summary, status in LAB_COMPLIANCE_ROWS:
            tone = "ok" if status == "PASS" else "warn"
            lab_rows_html.append(
                f"<tr>"
                f"<td><strong>{html.escape(lab_id)}</strong></td>"
                f"<td>{html.escape(focus)}</td>"
                f"<td>{html.escape(summary)}</td>"
                f"<td>{_badge(status, tone)}</td>"
                f"</tr>"
            )
        blocks.append(f"""
        <section class="section" id="sec-lab-compliance">
          <div class="sec-head">
            <h2>6. Labs 1–7 &amp; Rubric Compliance Matrix</h2>
            <span class="sec-kicker">M1–M12 Verified · SR-01..SR-12 Verified · SR-13 Deferred-HW</span>
          </div>
          <div class="card">
            <table>
              <thead>
                <tr>
                  <th style="width:11%">Scope</th>
                  <th style="width:24%">Security Domain</th>
                  <th>Verified Implementation &amp; Evidence</th>
                  <th style="width:13%">Status</th>
                </tr>
              </thead>
              <tbody>{''.join(lab_rows_html)}</tbody>
            </table>
          </div>
        </section>
        """)

    body_content = "\n".join(blocks) if blocks else '<div class="card muted">No report sections selected.</div>'

    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>{html.escape(title)}</title>
  <style>
    @page {{
      size: {paper};
      margin: 13mm 13mm 15mm 13mm;
      background-color: {'#0b111b' if theme == 'dark' else '#ffffff'};
    }}
    :root {{
      {css_vars}
      --sans: "Segoe UI", -apple-system, BlinkMacSystemFont, "Inter", Arial, sans-serif;
      --mono: "Cascadia Mono", "Consolas", "SFMono-Regular", monospace;
    }}
    * {{ box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }}
    html, body {{
      margin: 0;
      padding: 0;
      background: var(--bg);
      color: var(--text);
      font-family: var(--sans);
      font-size: 11.5px;
      line-height: 1.48;
    }}
    .page {{
      max-width: 1020px;
      margin: 0 auto;
      padding: 20px 22px 28px;
    }}
    @media print {{
      .page {{ max-width: none; padding: 0; }}
    }}
    .hero {{
      background: var(--surface);
      border: 1px solid var(--border);
      border-top: 4px solid var(--accent);
      border-radius: 12px;
      padding: 18px 20px;
      margin-bottom: 18px;
      break-inside: avoid;
    }}
    .hero-top {{
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 14px;
      margin-bottom: 10px;
    }}
    .eyebrow {{
      font-size: 9.5px;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: var(--accent);
      font-weight: 700;
      margin-bottom: 4px;
    }}
    h1 {{
      margin: 0;
      font-size: 20px;
      line-height: 1.2;
      font-weight: 700;
      color: var(--text);
    }}
    .hero-meta {{
      display: flex;
      flex-wrap: wrap;
      gap: 10px 18px;
      margin-top: 10px;
      padding-top: 10px;
      border-top: 1px solid var(--border);
      font-size: 10.5px;
      color: var(--muted);
    }}
    .hero-meta strong {{ color: var(--text); }}
    .section {{ margin-bottom: 18px; }}
    .sec-head {{
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      border-bottom: 1px solid var(--border);
      padding-bottom: 5px;
      margin-bottom: 10px;
      break-after: avoid;
    }}
    h2 {{ margin: 0; font-size: 14px; font-weight: 700; color: var(--text); }}
    h3 {{ margin: 0 0 8px 0; font-size: 11.5px; font-weight: 700; color: var(--text); }}
    .sec-kicker {{ font-size: 10px; color: var(--subtle); font-weight: 500; }}
    .kpi-grid {{
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 10px;
    }}
    .kpi {{
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 11px 12px;
      break-inside: avoid;
    }}
    .kpi-top {{
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 6px;
      margin-bottom: 6px;
    }}
    .kpi-label {{ font-size: 10px; font-weight: 600; color: var(--subtle); text-transform: uppercase; letter-spacing: 0.04em; }}
    .kpi-val {{ font-size: 14.5px; font-weight: 700; color: var(--text); margin-bottom: 3px; }}
    .kpi-sub {{ font-size: 9.8px; color: var(--muted); }}
    .chart-grid {{
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
      margin-bottom: 10px;
    }}
    .chart-card {{
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 8px;
      break-inside: avoid;
    }}
    .chart-svg {{ display: block; height: auto; }}
    .card {{
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 12px 13px;
      margin-bottom: 10px;
      break-inside: avoid;
    }}
    .two-col {{
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
    }}
    .sec-grid {{
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 8px;
      margin-bottom: 10px;
    }}
    .sec-pill {{
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 9px;
      padding: 9px 11px;
      break-inside: avoid;
    }}
    .sec-pill-top {{
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 4px;
    }}
    .sec-pill-desc {{ font-size: 10px; color: var(--muted); }}
    table {{
      width: 100%;
      border-collapse: collapse;
      font-size: 10.5px;
    }}
    th, td {{
      text-align: left;
      padding: 6px 7px;
      border-bottom: 1px solid var(--border);
      vertical-align: top;
    }}
    th {{
      font-size: 9.5px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--subtle);
      background: var(--surface-alt);
      font-weight: 700;
    }}
    tr:last-child td {{ border-bottom: none; }}
    .num {{ text-align: right; font-variant-numeric: tabular-nums; }}
    .mono {{ font-family: var(--mono); font-size: 10px; }}
    .muted {{ color: var(--muted); }}
    .center {{ text-align: center; }}
    .badge {{
      display: inline-block;
      padding: 2px 7px;
      border-radius: 999px;
      font-size: 9.2px;
      font-weight: 700;
      letter-spacing: 0.03em;
      white-space: nowrap;
    }}
    .badge-ok {{ background: var(--ok-bg); color: var(--ok-fg); }}
    .badge-warn {{ background: var(--warn-bg); color: var(--warn-fg); }}
    .badge-danger {{ background: var(--danger-bg); color: var(--danger-fg); }}
    .badge-neutral {{ background: var(--neutral-bg); color: var(--neutral-fg); }}
    .metric-row {{
      display: flex;
      justify-content: space-between;
      font-size: 10.5px;
      margin: 6px 0 3px;
      color: var(--muted);
    }}
    .metric-row strong {{ color: var(--text); }}
    .bar {{
      height: 7px;
      background: var(--surface-alt);
      border-radius: 999px;
      overflow: hidden;
      margin-bottom: 6px;
    }}
    .bar-fill {{ height: 100%; border-radius: 999px; }}
    .bar-ok {{ background: var(--accent); }}
    .bar-warn {{ background: #f59e0b; }}
    .kv-list {{
      margin-top: 8px;
      padding-top: 7px;
      border-top: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      gap: 5px;
    }}
    .kv-list > div {{
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 10.5px;
      color: var(--muted);
    }}
    .log-card {{ break-inside: auto; }}
    .log-head {{
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 6px;
    }}
    .log-head h3 {{ margin: 0; font-family: var(--mono); }}
    .log-box {{
      background: var(--log-bg);
      color: #e2e8f0;
      border-radius: 7px;
      padding: 8px 10px;
      font-family: var(--mono);
      font-size: 9.2px;
      line-height: 1.42;
      overflow-wrap: anywhere;
    }}
    .ll {{ padding: 1px 0; }}
    .ll-err {{ color: #fca5a5; }}
    .ll-warn {{ color: #fcd34d; }}
    .ll-ok {{ color: #6ee7b7; }}
    .ll-info {{ color: #cbd5e1; }}
    .ll-muted {{ color: #94a3b8; font-style: italic; }}
    .footer {{
      margin-top: 16px;
      padding-top: 10px;
      border-top: 1px solid var(--border);
      display: flex;
      justify-content: space-between;
      font-size: 9.5px;
      color: var(--subtle);
    }}
  </style>
</head>
<body>
  <div class="page">
    <header class="hero">
      <div class="hero-top">
        <div>
          <div class="eyebrow">Smart Greenhouse IoT · Security &amp; Telemetry Report</div>
          <h1>{html.escape(title)}</h1>
        </div>
        {_badge(pipeline_title, pipeline_tone)}
      </div>
      <div class="hero-meta">
        <span><strong>Author:</strong> {html.escape(author)}</span>
        <span><strong>Generated:</strong> {html.escape(gen_utc)} ({html.escape(gen_local)})</span>
        <span><strong>Mode:</strong> {html.escape('ESP32 Hardware' if mode == 'esp32' else 'Virtual Simulators')}</span>
        <span><strong>Revision:</strong> {html.escape(str(git.get('branch', 'main')))}@{html.escape(str(git.get('head', 'unknown')))}</span>
        <span><strong>Format:</strong> {html.escape(paper)} · {html.escape(theme.title())}</span>
      </div>
    </header>
    {body_content}
    <footer class="footer">
      <span>Smart Greenhouse Control Panel · Sanitized Operational Report (0 secrets included)</span>
      <span>VM Fixed Allocation: 3072 MB RAM / 4 vCPU · {html.escape(gen_utc)}</span>
    </footer>
  </div>
</body>
</html>
"""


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
            "--print-to-pdf-no-header",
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
