import hashlib
import re
import subprocess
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

    def test_only_127_0_0_1_counts_as_running(self):
        # Calls the port reading of the built exe. No window opens.
        code = ("$ErrorActionPreference='Stop';"
                f"$a=[Reflection.Assembly]::Load([IO.File]::ReadAllBytes('{EXE}'));"
                "$f=[Reflection.BindingFlags]'NonPublic,Static';"
                "$read=$a.GetType('Greenhouse.Probe').GetMethod('ReadListeners',$f);"
                "foreach($ip in '127.0.0.1','0.0.0.0'){"
                "$s=[Activator]::CreateInstance($a.GetType('Greenhouse.Snapshot'),$true);"
                "$list=[Collections.Generic.List[string]]@(\"${ip}:3000\",\"${ip}:1880\",\"${ip}:8788\");"
                "$read.Invoke($null,[object[]]@($s,$list));"
                "\"$($s.Grafana) $($s.NodeRed) $($s.PanelPort) $($s.Exposed)\"}")
        out = subprocess.run(["powershell.exe", "-NoProfile", "-Command", code],
                             capture_output=True, text=True, timeout=120)
        self.assertEqual(out.stdout.split("\n")[:-1], ["True True True False", "False False False True"], out.stderr)

    def powershell(self, code):
        out = subprocess.run(["powershell.exe", "-NoProfile", "-STA", "-Command", "$ErrorActionPreference='Stop';"
                              f"$a=[Reflection.Assembly]::Load([IO.File]::ReadAllBytes('{EXE}'));"
                              "$f=[Reflection.BindingFlags]'Public,NonPublic,Static,Instance';" + code],
                             capture_output=True, text=True, timeout=120)
        self.assertEqual(out.returncode, 0, out.stderr)
        return out.stdout.split("\n")[:-1]

    def test_sees_an_action_that_runs_outside_the_window(self):
        # The lock comes from greenhouse.ps1 itself, so both sides must build the same name
        script = LAUNCHER / "greenhouse.ps1"
        code = (f"$ast=[Management.Automation.Language.Parser]::ParseFile('{script}',[ref]$null,[ref]$null);"
                "Invoke-Expression $ast.Find({$args[0].Name -eq 'ActionLock'},$false).Extent.Text;"
                "$running=$a.GetType('Greenhouse.Script').GetMethod('Running',$f);"
                "$Repo='C:\\No Such\\Lab';$seen={\"[$($running.Invoke($null,[object[]]@($Repo.ToUpper())))]\"};"
                "& $seen;$lock=ActionLock 'stop';& $seen;$lock.Dispose();& $seen")
        self.assertEqual(self.powershell(code), ["[]", "[stop]", "[]"])

    def test_log_keeps_500_lines_and_counts_repeats(self):
        code = ("$log=[Activator]::CreateInstance($a.GetType('Greenhouse.LogView'),$true);"
                "$null=$log.Handle;$add=$log.GetType().GetMethod('Add',$f,$null,"
                "[type[]]@([string],[string],[Drawing.Color],[string],[int]),$null);"
                "function add($t,$key,$n){$null=$add.Invoke($log,[object[]]@('12:00:00',$t,[Drawing.Color]::White,$key,$n))};"
                "foreach($i in 1..520){add \"line $i\" $null 1};"
                "add 'Denied: a' 'a' 4;add 'other' $null 1;add 'Denied: a' 'a' 1;"
                "$lines=$log.Text.Split([char]10);$lines.Count;$lines[0];$lines[-2];$lines[-1]")
        self.assertEqual(self.powershell("Add-Type -AssemblyName System.Drawing;" + code),
                         ["500", "12:00:00  line 23", "12:00:00  other", "12:00:00  Denied: a  x5"])

    def test_no_forbidden_calls(self):
        # A bare connection to 8883 shows up as a rejected client, and the VM settings are the user's
        for path in LAUNCHER.glob("*.cs"):
            text = path.read_text(encoding="utf-8-sig")
            for pattern in (r"modifyvm", r"TcpClient", r"\bSocket\b", r"\.Connect(Async)?\(", r"Test-NetConnection"):
                self.assertIsNone(re.search(pattern, text), f"{path.name}: {pattern}")


if __name__ == "__main__":
    unittest.main()
