#!/usr/bin/env python3
"""Archive of the security events on this computer, one JSON line for each event, in a hash chain.
The lines hold the MQTT messages of secmon/# and the events of the panel that are not sent over MQTT.

python src/control_panel/archive.py verify

The VM publishes the events but has no access to the archive. Each line holds the SHA-256 of the line before,
and a day continues from the last line of the day before. verify therefore finds a line that was changed, added
or removed inside the archive. It does not find lines cut from the end, or whole days removed from the start
(as the retention does). A person with full access to this computer can write the whole chain again.
"""

from datetime import date, datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path
import re
import sys
import threading

FOLDER = Path(__file__).resolve().parents[2] / ".local" / "log-archive"
KEEP_DAYS = 30  # as long as InfluxDB keeps the events
MAX_DAY_BYTES = 50 * 1024 * 1024
FIRST = "0" * 64  # "prev" of the very first line
DAY_FILE = re.compile(r"\d{4}-\d{2}-\d{2}\.jsonl")
LINE_CUT = "line cut off"
DAY_FULL = "daily limit reached"
PANEL_FULL = "daily limit for panel events reached"


def digest(line: bytes) -> str:
    return hashlib.sha256(line).hexdigest()


def parse(line: bytes):
    """The record of one line, or None if the line is not complete."""
    try:
        record = json.loads(line)
        return record if isinstance(record, dict) and "prev" in record else None
    except (ValueError, RecursionError):
        return None


def day_files(folder: Path) -> list:
    return sorted(p for p in folder.glob("*.jsonl") if DAY_FILE.fullmatch(p.name))


class Archive:
    def __init__(self, folder=FOLDER, clock=lambda: datetime.now(timezone.utc)):
        self.folder = Path(folder)
        self.clock = clock
        self.day = None  # None: read the end of the newest file before the next line
        self.prev = FIRST
        self.size = 0
        self.full = False
        self.panel_full = False
        self.failed = False
        self.lock = threading.Lock()

    def add_event(self, item: dict):
        """Keeps the panel's alerts and the refusals and failures of the platform and the bridge.
        The other stages report through secmon/#."""
        stage = item["stage"]
        if stage == "alert" or (stage in ("platform", "bridge") and item["verdict"] != "accepted"):
            self.add(f"panel/{stage}", json.dumps(item).encode("utf-8"))

    def add(self, topic: str, payload: bytes):
        """Writes one message. A write error loses the message but never stops the caller."""
        with self.lock:
            self._add(topic, payload)

    def _add(self, topic: str, payload: bytes):
        try:
            now = self.clock()
            today = now.date().isoformat()
            if self.day is None or today > self.day:
                self._open(today)
            panel = topic.startswith("panel/")
            if self.full or (panel and self.panel_full):
                return
            record = {"time": now.isoformat(timespec="milliseconds"), "topic": topic,
                      "payload": payload.decode("utf-8", "backslashreplace")}
            line = self._line(record)
            if self.size + len(line) >= MAX_DAY_BYTES:
                self.full = True
                line = self._line({"time": record["time"], "gap": DAY_FULL})
            elif panel and self.size + len(line) >= MAX_DAY_BYTES // 2:
                # A client without a certificate can cause these without limit: leave room for secmon/#
                self.panel_full = True
                line = self._line({"time": record["time"], "gap": PANEL_FULL})
            self._write(line)
            self.failed = False
        except OSError as exc:
            self.day = None
            if not self.failed:
                print(f"Warning: log archive not written: {type(exc).__name__}", flush=True)
            self.failed = True

    def _line(self, record: dict) -> bytes:
        # "prev" comes first, so that verify can still compare it in a line that was cut off
        return json.dumps({"prev": self.prev, **record}).encode("ascii") + b"\n"

    def _write(self, line: bytes):
        with open(self.folder / f"{self.day}.jsonl", "ab") as fh:
            fh.write(line)
        self.prev = digest(line[:-1])
        self.size += len(line)

    def _open(self, today: str):
        """Continues the chain from the newest file, then deletes the files that are too old."""
        self.folder.mkdir(parents=True, exist_ok=True)
        files = day_files(self.folder)
        self.prev, self.size, self.full, self.panel_full = FIRST, 0, False, False
        # A clock that was set back must not write into an older file: the chain follows the file names
        self.day = max([today] + [p.stem for p in files[-1:]])
        for path in reversed(files):
            data = path.read_bytes()
            if not data:
                continue
            lines = data.split(b"\n")
            cut = lines[-1] != b""  # the power failed while this line was written
            last = lines[-1] if cut else lines[-2]
            self.prev = digest(last)
            record = parse(last)
            if path.stem == self.day:
                self.size = len(data) + cut
                self.full = bool(record) and record.get("gap") == DAY_FULL
            if cut:
                with open(path, "ab") as fh:
                    fh.write(b"\n")
                if record is None:  # mark the gap in the file that holds it
                    day, self.day = self.day, path.stem
                    self._write(self._line({"time": self.clock().isoformat(timespec="milliseconds"), "gap": LINE_CUT}))
                    self.day = day
                    if path.stem != day:
                        self.size = 0
            break
        oldest = (date.fromisoformat(today) - timedelta(days=KEEP_DAYS)).isoformat()
        for path in files:
            if path.stem < oldest:
                path.unlink(missing_ok=True)


def verify(folder=FOLDER):
    """(True, summary) if every chain is intact, else (False, file and line of the first break)."""
    files = day_files(Path(folder))
    lines = []
    for path in files:
        parts = path.read_bytes().split(b"\n")
        ended = parts[-1] == b""
        if ended:
            parts.pop()
        lines += [(path.name, number, line, ended or number < len(parts)) for number, line in enumerate(parts, 1)]
    prev = None  # the oldest line may follow a line that the retention deleted
    note = ""
    for index, (name, number, line, ended) in enumerate(lines):
        record = parse(line)
        if record is not None:
            intact = prev is None or record["prev"] == prev
        elif index == len(lines) - 1 and not ended:
            intact, note = True, ", last line incomplete"
        else:
            # A cut line counts as a gap only if the next line marks it and what is left still fits the chain
            following = parse(lines[index + 1][2]) if index + 1 < len(lines) else None
            start = json.dumps({"prev": prev}).encode("ascii")[:-1]
            left = line.rstrip(b"\0")
            intact = (bool(following) and following.get("gap") == LINE_CUT and following["prev"] == digest(line)
                      and (prev is None or left.startswith(start) or start.startswith(left)))
        if not intact:
            return False, f"BROKEN: {name} line {number} does not continue the chain"
        prev = digest(line)
    return True, f"OK: {len(lines)} lines in {len(files)} files{note}"


def main():
    if sys.argv[1:] != ["verify"]:
        sys.exit("usage: archive.py verify")
    try:
        ok, message = verify()
    except OSError as exc:
        ok, message = False, f"BROKEN: the archive cannot be read ({type(exc).__name__})"
    print(message)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
