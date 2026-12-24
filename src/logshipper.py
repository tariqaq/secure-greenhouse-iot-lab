"""Tail Mosquitto or Ubuntu journal/fail2ban logs and publish classified events. Requires paho-mqtt 2.x."""
import argparse
import json
import re
import shutil
import ssl
import subprocess
import sys
import threading
import time
from pathlib import Path


SUDO = re.compile(r"\s*(\S+) : (?:.*? ; )?PWD=.*? ; USER=(\S+) ; (?:.*? ; )?COMMAND=(.*)")
# The Control Panel and the setup script run these as labadmin all the time.
LAB_COMMANDS = {
    "/usr/bin/docker ps --format {{.Names}}|{{.Status}}|{{.Image}}",
    "/usr/bin/docker logs -f --since 0s monitoring-nodered-1",
    "/usr/bin/docker logs --tail 500 monitoring-nodered-1",
    "/usr/bin/true",
}


def classify(line):
    sudo = SUDO.match(line)
    if sudo:  # first: the command text may contain the words of other events
        user, run_as, command = sudo.groups()
        if (user, run_as) == ("labadmin", "root") and command.rstrip() in LAB_COMMANDS:
            return None
        return "admin_command"
    text = line.lower()
    if re.search(r"denied (?:publish|subscribe)|not authorised|not authorized|acl.*denied", text):
        return "acl_denied"
    if re.search(r"tls error|ssl error|certificate verify failed|bad certificate|unknown ca|tls alert|certificate revoked", text):
        return "tls_failure"
    if re.search(r"new client connected.*", text):
        return "tls_connect"
    if re.search(r"\[ufw block\]", text):
        return "fw_block"
    if re.search(r"fail2ban\.actions.*\bban\b|\[sshd\]\s+ban\b", text):
        return "fail2ban_ban"
    if re.search(r"fail2ban\.actions.*\bunban\b|\[sshd\]\s+unban\b", text):
        return "fail2ban_unban"
    if re.search(r"failed password|invalid user|authentication failure|connection closed by authenticating user", text):
        return "ssh_auth_failure"
    if re.search(r"accepted (?:publickey|password) for ", text):
        return "ssh_login"
    return None


def parse_event(line, layer=None):
    kind = classify(line)
    if not kind:
        return None
    resolved_layer = layer or ("broker" if kind in ("acl_denied", "tls_failure", "tls_connect") else "host")
    source_patterns = [
        r"\bSRC=([0-9a-fA-F:.]+)",
        r"\b(?:un)?ban\s+([0-9a-fA-F:.]+)",
        r"from ([^ :]+)",
        r"Client ([^ :]+)",
        r"Client ([^ ]+) disconnected",
    ]
    id_patterns = [
        r"for (?:invalid user )?([^\s:]+) from ",
        r"invalid user ([^\s:]+) from ",
        r"as ([^\s(]+)",
        r"Client ([^ :]+)",
    ]
    source = next((m.group(1) for p in source_patterns if (m := re.search(p, line, re.I))), "unknown")
    identity = next((m.group(1) for p in id_patterns if (m := re.search(p, line, re.I))), source)
    raw = line.rstrip()
    if kind == "admin_command":
        sudo = SUDO.match(line)
        source = identity = sudo.group(1)
        raw = raw[:sudo.start(3) + 300]
    # Bounded so that the MQTT packet stays below max_packet_size of the broker.
    source, identity = source[:100], identity[:100]
    return {
        "type": kind,
        "source": source,
        "identity": identity,
        "detail": raw[:300],
        "layer": resolved_layer,
        "observed_at": time.time(),
        "message": raw[:1000],
    }


def disk_event(percent, host):
    detail = f"/ {percent}% used"
    return {
        "type": "disk_usage",
        "source": host,
        "identity": host,
        "detail": detail,
        "severity": "critical" if percent >= 90 else "warning",
        "percent": percent,
        "layer": "host",
        "observed_at": time.time(),
        "message": detail,
    }


class DiskMonitor:
    """Reports from 80 % on: when a level (80, 90) is crossed, then once an hour."""

    def __init__(self):
        self.level = 0
        self.sent = 0.0

    def due(self, percent, now):
        level = 2 if percent >= 90 else 1 if percent >= 80 else 0
        due = level > 0 and (level > self.level or now - self.sent >= 3600)
        self.level = level
        if due:
            self.sent = now
        return due


def disk_percent(path="/"):
    usage = shutil.disk_usage(path)
    return round(100 * usage.used / (usage.used + usage.free))  # as df shows it


def _iter_lines(log_path, from_start=False):
    if str(log_path) == "-":
        for line in sys.stdin:
            yield line
        return
    with log_path.open("r", encoding="utf-8", errors="replace") as stream:
        if not from_start:
            stream.seek(0, 2)
        while True:
            pos = stream.tell()
            line = stream.readline()
            if not line:
                try:
                    if log_path.stat().st_size < pos:
                        stream.seek(0)
                except OSError:
                    pass
                time.sleep(0.5)
                continue
            yield line


def _iter_journal():
    proc = subprocess.Popen(
        ["journalctl", "-f", "-n0", "-o", "cat"],
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    assert proc.stdout is not None
    for line in proc.stdout:
        yield line


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--log", action="append", dest="logs", help="Log file path, or '-' for stdin (repeatable)")
    parser.add_argument("--journal", action="store_true", help="Also follow systemd journalctl (sshd + kernel UFW)")
    parser.add_argument("--host", default="192.168.56.1")
    parser.add_argument("--port", type=int, default=8883)
    parser.add_argument("--topic-host", default="windows", help="Host segment in secmon/<host>/events")
    parser.add_argument("--layer", choices=["broker", "host"], default=None)
    parser.add_argument("--disk", action="store_true", help="Check the usage of / every 60 s")
    parser.add_argument("--from-start", action="store_true", help="Read from start of log file instead of tailing")
    parser.add_argument("--ca", required=True)
    parser.add_argument("--cert", required=True)
    parser.add_argument("--key", required=True)
    args = parser.parse_args()
    log_list = args.logs or ([] if args.journal else ["C:/ProgramData/greenhouse-lab/mosquitto.log"])
    import paho.mqtt.client as mqtt
    connected = threading.Event()
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=f"logshipper-{args.topic_host}")
    password = None
    if sys.platform == "win32":  # the VM gets this file alone and an unencrypted key
        import keystore
        password = keystore.password_for(args.key) or ""  # an error instead of a prompt
    client.tls_set(ca_certs=args.ca, certfile=args.cert, keyfile=args.key, tls_version=ssl.PROTOCOL_TLS_CLIENT, keyfile_password=password)
    client.on_connect = lambda c, u, f, r, p: connected.set() if str(r) == "Success" else None
    client.connect(args.host, args.port, 60)
    client.loop_start()
    if not connected.wait(timeout=10):
        client.loop_stop()
        client.disconnect()
        raise RuntimeError("MQTT connection timed out")
    topic = f"secmon/{args.topic_host}/events"
    pub_lock = threading.Lock()

    def publish(event):
        with pub_lock:
            try:
                client.publish(topic, json.dumps(event), qos=1).wait_for_publish(timeout=5)
            except (RuntimeError, ValueError) as exc:  # disconnected; paho keeps the event and reconnects
                print("publish delayed:", exc, flush=True)

    def ship_stream(iterator):
        for line in iterator:
            event = parse_event(line, layer=args.layer)
            if event:
                publish(event)

    def watch_disk():
        monitor = DiskMonitor()
        while True:
            percent = disk_percent()
            if monitor.due(percent, time.monotonic()):
                publish(disk_event(percent, args.topic_host))
            time.sleep(60)

    threads = []
    for item in log_list:
        target = "-" if item == "-" else Path(item)
        t = threading.Thread(target=ship_stream, args=(_iter_lines(target, from_start=args.from_start),), daemon=True)
        t.start()
        threads.append(t)
    if args.journal:
        t = threading.Thread(target=ship_stream, args=(_iter_journal(),), daemon=True)
        t.start()
        threads.append(t)
    if args.disk:
        threading.Thread(target=watch_disk, daemon=True).start()
    try:
        for t in threads:
            t.join()
    finally:
        client.loop_stop()
        client.disconnect()


if __name__ == "__main__":
    main()
