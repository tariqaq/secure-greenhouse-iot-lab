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
            Action<string> mark = name => Console.WriteLine("== " + name);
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


def sections(text):
    """The lines that follow each "== name" line."""
    found, lines = {}, []
    for line in text.split("\n")[:-1]:
        if line.startswith("== "):
            lines = found[line[3:]] = []
        else:
            lines.append(line)
    return found


# Calls the built exe. No window opens.
def powershell():
    script = LAUNCHER / "greenhouse.ps1"
    parts = {
        "ports": (
            "$read=$a.GetType('Greenhouse.Probe').GetMethod('ReadListeners',$f);"
            "foreach($ip in '127.0.0.1','0.0.0.0'){"
            "$s=[Activator]::CreateInstance($a.GetType('Greenhouse.Snapshot'),$true);"
            "$list=[Collections.Generic.List[string]]@(\"${ip}:3000\",\"${ip}:1880\",\"${ip}:8788\");"
            "$read.Invoke($null,[object[]]@($s,$list));"
            "\"$($s.Grafana) $($s.NodeRed) $($s.PanelPort) $($s.Exposed)\"}"),
        # The lock comes from greenhouse.ps1 itself, so both sides must build the same name
        "action": (
            f"$ast=[Management.Automation.Language.Parser]::ParseFile('{script}',[ref]$null,[ref]$null);"
            "Invoke-Expression $ast.Find({$args[0].Name -eq 'ActionLock'},$false).Extent.Text;"
            "$running=$a.GetType('Greenhouse.Script').GetMethod('Running',$f);"
            "$Repo='C:\\No Such\\Lab';$seen={\"[$($running.Invoke($null,[object[]]@($Repo.ToUpper())))]\"};"
            "& $seen;$lock=ActionLock 'stop';& $seen;$lock.Dispose();& $seen"),
        "log": (
            "Add-Type -AssemblyName System.Drawing;"
            "$log=[Activator]::CreateInstance($a.GetType('Greenhouse.LogView'),$true);"
            "$null=$log.Handle;$add=$log.GetType().GetMethod('Add',$f,$null,"
            "[type[]]@([string],[string],[Drawing.Color],[string],[int]),$null);"
            "function add($t,$key,$n){$null=$add.Invoke($log,[object[]]@('12:00:00',$t,[Drawing.Color]::White,$key,$n))};"
            "foreach($i in 1..520){add \"line $i\" $null 1};"
            "add 'Denied: a' 'a' 4;add 'other' $null 1;add 'Denied: a' 'a' 1;"
            "$lines=$log.Text.Split([char]10);$lines.Count;$lines[0];$lines[-2];$lines[-1]"),
        "vm": (
            "$parse=$a.GetType('Greenhouse.Probe').GetMethod('Parse',$f);"
            "$down=$a.GetType('Greenhouse.Snapshot').GetMethod('VmDown',$f);"
            "function row($services,$docker){$s=$parse.Invoke($null,[object[]]@(\"{`\"s`\":{$services},`\"d`\":[$docker]}\".Replace(\"'\",'\"')));"
            "\"[$($down.Invoke($null,[object[]]@($s['s'],$s['d'])))]\"};"
            "$up='influxdb','nodered','grafana'|%{\"{'name':'monitoring-$_-1','status':'Up 2 hours'}\"};"
            "row \"'nginx':'active','mobius':'active'\" ($up -join ',');"
            "row \"'nginx':'active','mobius':'inactive'\" ($up -join ',');"
            "row \"'nginx':'failed','mobius':'activating'\" ($up[0,1] -join ',');"
            "row \"'nginx':'active'\" ($up[0,1] -join ',')"),
    }
    code = ("$ErrorActionPreference='Stop';"
            f"$a=[Reflection.Assembly]::Load([IO.File]::ReadAllBytes('{EXE}'));"
            "$f=[Reflection.BindingFlags]'Public,NonPublic,Static,Instance';"
            + "".join(f"'== {name}';& {{{part}}};" for name, part in parts.items()))
    return subprocess.Popen(["powershell.exe", "-NoProfile", "-STA", "-Command", code],
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)


# The launcher's sources with a test program in place of its own Main. The new-version part renames the exe, so it is last.
WINDOW = """
            mark("log");
            Action<string, string> add = (verdict, reason) => Call("LogEvent", new Dictionary<string, object> {
                { "verdict", verdict }, { "source", "sensor01" }, { "reason", reason }, { "detail", "HTTP 502" }, { "count", 1 } });
            add("failed", "Not delivered"); add("denied", "ACL"); add("failed", "Not delivered");
            var log = (LogView)Field("log").GetValue(form);
            foreach (string line in log.Text.Split('\\n')) Console.WriteLine(line.Substring(10));
            log.Select(log.Text.LastIndexOf("Not"), 1);
            Console.WriteLine(log.SelectionColor.ToArgb() == Theme.Amber.ToArgb());

            mark("feed");
            var feed = new EventFeed(args[0], new ManualResetEvent(false));
            for (int i = 0; i < 250 && feed.Queue.Count < 3; i++) Thread.Sleep(10);
            foreach (var item in feed.Queue) Console.WriteLine(item["verdict"]);

            mark("width");
            Func<string, int> width = text => TextRenderer.MeasureText(text, form.Font).Width;
            Console.WriteLine(width("VM services") + width("greenhouse-logshipper +9 down") < (380 - 2 * 16 - 46) * (float)Field("factor").GetValue(form));

            mark("version");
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


class Events(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.end_headers()
        for number, verdict in enumerate(("accepted", "denied", "failed", "alert")):
            self.wfile.write(f'id: {number}\ndata: {{"verdict": "{verdict}"}}\n\n'.encode())

    def log_message(self, *args):
        pass


def window():
    server = ThreadingHTTPServer(("127.0.0.1", 0), Events)
    threading.Thread(target=server.serve_forever, args=(0.05,), daemon=True).start()
    try:
        with tempfile.TemporaryDirectory() as folder:
            test, exe = Path(folder) / "Test.cs", Path(folder) / "Test.exe"
            test.write_text(TEST_PROGRAM.replace("CODE", WINDOW))
            csc = Path(os.environ["SystemRoot"]) / "Microsoft.NET" / "Framework64" / "v4.0.30319" / "csc.exe"
            libraries = ("System.Windows.Forms", "System.Drawing", "System.ServiceProcess", "System.Management", "System.Web.Extensions")
            built = subprocess.run([str(csc), "/nologo", "/main:Greenhouse.Test", f"/out:{exe}", *(f"/r:{name}.dll" for name in libraries),
                                    *map(str, LAUNCHER.glob("*.cs")), str(test)], capture_output=True, text=True, timeout=120)
            if built.returncode:
                return built
            return subprocess.run([str(exe), f"http://127.0.0.1:{server.server_port}/"], cwd=folder,
                                  capture_output=True, text=True, timeout=60)
    finally:
        server.shutdown()
        server.server_close()


class LauncherTest(unittest.TestCase):
    def test_exe_is_built_from_these_sources(self):
        self.assertTrue(EXE.is_file(), "run launcher/build.ps1")
        data = EXE.read_bytes()
        self.assertIn(source_hash().encode(), data, "Greenhouse.exe is stale: run launcher/build.ps1")
        self.assertLess(len(data), 300_000)
        self.assertIn(b'level="requireAdministrator"', data)
        self.assertIn(b"PerMonitorV2", data)

    def test_no_forbidden_calls(self):
        # A bare connection to 8883 shows up as a rejected client, and the VM settings are the user's
        for path in LAUNCHER.glob("*.cs"):
            text = path.read_text(encoding="utf-8-sig")
            for pattern in (r"modifyvm", r"TcpClient", r"\bSocket\b", r"\.Connect(Async)?\(", r"Test-NetConnection"):
                self.assertIsNone(re.search(pattern, text), f"{path.name}: {pattern}")


class BuiltLauncherTest(unittest.TestCase):
    """PowerShell and the compiled test program each run once, side by side, for all cases."""

    @classmethod
    def setUpClass(cls):
        shell = powershell()
        cls.window = window()
        out, errors = shell.communicate(timeout=120)
        cls.shell = subprocess.CompletedProcess(shell.args, shell.returncode, out, errors)

    def check(self, run, expected):
        found = sections(run.stdout)
        for name, lines in expected.items():
            with self.subTest(name):
                self.assertEqual(found.get(name), lines, run.stderr)
        self.assertEqual(run.returncode, 0, run.stdout + run.stderr)

    def test_ports_action_lock_log_and_vm_row(self):
        self.check(self.shell, {
            # only 127.0.0.1 counts as running
            "ports": ["True True True False", "False False False True"],
            "action": ["[]", "[stop]", "[]"],  # an action that runs outside the window
            "log": ["500", "12:00:00  line 23", "12:00:00  other", "12:00:00  Denied: a  x5"],
            "vm": ["[]", "[mobius down]", "[nginx +2 down]", "[grafana down]"],
        })

    def test_window(self):
        self.check(self.window, {
            # undelivered readings are a warning of their own
            "log": ["Denied: sensor01, ACL, HTTP 502", "Not delivered: sensor01, HTTP 502  x2", "True"],
            "feed": ["denied", "failed", "alert"],  # everything but accepted readings
            "width": ["True"],  # the longest service name fits the smallest window
            "version": ["False", "True restart"],  # a new version shows after a failed update
        })


if __name__ == "__main__":
    unittest.main()
