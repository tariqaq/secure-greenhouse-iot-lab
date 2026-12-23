import hashlib
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LAUNCHER = ROOT / "launcher"
EXE = ROOT / "Greenhouse.exe"


def sources():
    return sorted((p for p in LAUNCHER.iterdir() if p.suffix == ".cs" or p.name in ("app.ico", "build.ps1")),
                  key=lambda p: p.name)


def source_hash():
    digest = hashlib.sha256()
    for path in sources():
        data = path.read_bytes()
        if path.suffix != ".ico":
            data = data.replace(b"\r\n", b"\n")
        digest.update(f"{path.name}\n{len(data)}\n".encode() + data)
    return digest.hexdigest()


class LauncherTest(unittest.TestCase):
    def test_exe_is_built_from_these_sources(self):
        self.assertTrue(EXE.is_file(), "run launcher/build.ps1")
        self.assertIn(source_hash().encode(), EXE.read_bytes(), "Greenhouse.exe is stale: run launcher/build.ps1")

    def test_exe_is_small_and_runs_as_administrator(self):
        data = EXE.read_bytes()
        self.assertLess(len(data), 300_000)
        self.assertIn(b'level="requireAdministrator"', data)
        self.assertIn(b"PerMonitorV2", data)

    def test_no_forbidden_calls(self):
        # A bare connection to 8883 shows up as a rejected client, and the VM settings are the user's
        for path in LAUNCHER.glob("*.cs"):
            text = path.read_text(encoding="utf-8-sig")
            for pattern in (r"modifyvm", r"TcpClient", r"\bSocket\b", r"\.Connect(Async)?\(", r"Test-NetConnection"):
                self.assertIsNone(re.search(pattern, text), f"{path.name}: {pattern}")


if __name__ == "__main__":
    unittest.main()
