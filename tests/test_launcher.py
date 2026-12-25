import hashlib
import os
import re
import subprocess
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LAUNCHER = ROOT / "launcher"
EXE = ROOT / "Greenhouse.exe"
TEST_PROGRAM = """
using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;

namespace Greenhouse
{
    static class Test
    {
        const BindingFlags Any = BindingFlags.NonPublic | BindingFlags.Public | BindingFlags.Instance;
        static MainForm form;
        static FieldInfo Field(string name) { return typeof(MainForm).GetField(name, Any); }
        static void Call(string name, params object[] values) { typeof(MainForm).GetMethod(name, Any).Invoke(form, values); }

        [STAThread]
        static void Main(string[] args)
        {
            Program.Fake = "none.json";
            Program.NoUpdate = true;
            form = new MainForm(new EventWaitHandle(false, EventResetMode.AutoReset));
            CODE
        }
    }
}
"""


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

    def test_vm_row_names_what_is_down(self):
        code = ("$parse=$a.GetType('Greenhouse.Probe').GetMethod('Parse',$f);"
                "$down=$a.GetType('Greenhouse.Snapshot').GetMethod('VmDown',$f);"
                "function row($services,$docker){$s=$parse.Invoke($null,[object[]]@(\"{`\"s`\":{$services},`\"d`\":[$docker]}\".Replace(\"'\",'\"')));"
                "\"[$($down.Invoke($null,[object[]]@($s['s'],$s['d'])))]\"};"
                "$up='influxdb','nodered','grafana'|%{\"{'name':'monitoring-$_-1','status':'Up 2 hours'}\"};"
                "row \"'nginx':'active','mobius':'active'\" ($up -join ',');"
                "row \"'nginx':'active','mobius':'inactive'\" ($up -join ',');"
                "row \"'nginx':'failed','mobius':'activating'\" ($up[0,1] -join ',');"
                "row \"'nginx':'active'\" ($up[0,1] -join ',')")
        self.assertEqual(self.powershell(code), ["[]", "[mobius down]", "[nginx +2 down]", "[grafana down]"])

    def program(self, code, *args):
        """Compiles the launcher with a test program in place of its own Main and runs that. No window is shown."""
        with tempfile.TemporaryDirectory() as folder:
            test, exe = Path(folder) / "Test.cs", Path(folder) / "Test.exe"
            test.write_text(TEST_PROGRAM.replace("CODE", code))
            csc = Path(os.environ["SystemRoot"]) / "Microsoft.NET" / "Framework64" / "v4.0.30319" / "csc.exe"
            libraries = ("System.Windows.Forms", "System.Drawing", "System.ServiceProcess", "System.Management", "System.Web.Extensions")
            built = subprocess.run([str(csc), "/nologo", "/main:Greenhouse.Test", f"/out:{exe}", *(f"/r:{name}.dll" for name in libraries),
                                    *map(str, LAUNCHER.glob("*.cs")), str(test)], capture_output=True, text=True, timeout=120)
            self.assertEqual(built.returncode, 0, built.stdout)
            out = subprocess.run([str(exe), *args], cwd=folder, capture_output=True, text=True, timeout=60)
            self.assertEqual(out.returncode, 0, out.stderr)
            return out.stdout.split("\n")[:-1]

    def test_undelivered_readings_are_a_warning_of_their_own(self):
        code = """
            Action<string, string> add = (verdict, reason) => Call("LogEvent", new Dictionary<string, object> {
                { "verdict", verdict }, { "source", "sensor01" }, { "reason", reason }, { "detail", "HTTP 502" }, { "count", 1 } });
            add("failed", "Not delivered"); add("denied", "ACL"); add("failed", "Not delivered");
            var log = (LogView)Field("log").GetValue(form);
            foreach (string line in log.Text.Split('\\n')) Console.WriteLine(line.Substring(10));
            log.Select(log.Text.LastIndexOf("Not"), 1);
            Console.WriteLine(log.SelectionColor.ToArgb() == Theme.Amber.ToArgb());"""
        self.assertEqual(self.program(code)[-3:], ["Denied: sensor01, ACL, HTTP 502", "Not delivered: sensor01, HTTP 502  x2", "True"])

    def test_event_feed_passes_everything_but_accepted_readings(self):
        class Events(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.end_headers()
                for number, verdict in enumerate(("accepted", "denied", "failed", "alert")):
                    self.wfile.write(f'id: {number}\ndata: {{"verdict": "{verdict}"}}\n\n'.encode())

            def log_message(self, *args):
                pass

        server = ThreadingHTTPServer(("127.0.0.1", 0), Events)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        code = """
            var feed = new EventFeed(args[0], new ManualResetEvent(false));
            for (int i = 0; i < 50 && feed.Queue.Count < 3; i++) Thread.Sleep(50);
            foreach (var item in feed.Queue) Console.WriteLine(item["verdict"]);"""
        self.assertEqual(self.program(code, f"http://127.0.0.1:{server.server_port}/")[:3], ["denied", "failed", "alert"])

    def test_new_version_shows_after_a_failed_update(self):
        code = """
            string exe = Application.ExecutablePath;
            File.Move(exe, Program.OldName(exe));
            File.WriteAllText(exe, "new");
            Field("renamed").SetValue(form, true);
            Field("busy").SetValue(form, "update");
            Call("Tick");
            Console.WriteLine(Field("newVersion").GetValue(form));
            Field("busy").SetValue(form, null);
            Call("Tick");
            Console.WriteLine(Field("newVersion").GetValue(form) + " " + Field("needAction").GetValue(form));"""
        self.assertEqual(self.program(code), ["False", "True restart"])

    def test_the_longest_service_name_fits_the_smallest_window(self):
        code = """
            Func<string, int> width = text => TextRenderer.MeasureText(text, form.Font).Width;
            Console.WriteLine(width("VM services") + width("greenhouse-logshipper +9 down") < (380 - 2 * 16 - 46) * (float)Field("factor").GetValue(form));"""
        self.assertEqual(self.program(code), ["True"])

    def test_no_forbidden_calls(self):
        # A bare connection to 8883 shows up as a rejected client, and the VM settings are the user's
        for path in LAUNCHER.glob("*.cs"):
            text = path.read_text(encoding="utf-8-sig")
            for pattern in (r"modifyvm", r"TcpClient", r"\bSocket\b", r"\.Connect(Async)?\(", r"Test-NetConnection"):
                self.assertIsNone(re.search(pattern, text), f"{path.name}: {pattern}")


if __name__ == "__main__":
    unittest.main()
