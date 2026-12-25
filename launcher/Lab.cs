using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Management;
using System.Net;
using System.Net.NetworkInformation;
using System.Runtime.InteropServices;
using System.ServiceProcess;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace Greenhouse
{
    // What the laptop looks like right now. Reading it changes nothing.
    class Snapshot
    {
        public DateTime Taken;
        public string Mosquitto = "missing"; // missing, running, pending, stopped
        public bool Listening, Permission = true, Keys = true, Python = true, VmFiles = true;
        public string Vm = "unknown";        // VirtualBox VMState, or missing, novbox, unknown
        public bool Grafana, NodeRed, PanelPort, Exposed; // Exposed: one of the three ports listens beyond 127.0.0.1
        public Dictionary<string, object> State; // /api/state, null when the panel does not answer
        public bool? Shipper;                    // from the process list

        public bool MosquittoUp { get { return Mosquitto == "running" && Listening; } }
        public bool TunnelUp { get { return Grafana && NodeRed; } }
        public bool AllUp
        {
            get { return MosquittoUp && Vm == "running" && TunnelUp && PanelPort && Shipper == true; }
        }

        // VM services that are not active and containers that are not up, for example "mobius +2 down", or null
        public static string VmDown(Dictionary<string, object> services, IEnumerable docker)
        {
            var down = new List<string>();
            foreach (var item in services) if (!"active".Equals(item.Value)) down.Add(item.Key);
            foreach (string name in new[] { "influxdb", "nodered", "grafana" })
            {
                bool up = false;
                if (docker != null)
                    foreach (object item in docker)
                        if (Convert.ToString(Get(item, "name")).Contains(name) && Convert.ToString(Get(item, "status")).StartsWith("Up")) up = true;
                if (!up) down.Add(name);
            }
            return down.Count == 0 ? null : down[0] + (down.Count > 1 ? " +" + (down.Count - 1) : "") + " down";
        }

        public static object Get(object node, params string[] path)
        {
            foreach (string key in path)
            {
                var map = node as Dictionary<string, object>;
                if (map == null || !map.TryGetValue(key, out node)) return null;
            }
            return node;
        }
    }

    class Probe
    {
        const string HostIp = "192.168.56.1";
        const int MqttPort = 8883;
        const string VmName = "iot_ubuntu_server";

        readonly string repo, baseDir;

        public Probe(string repo, string baseDir) { this.repo = repo; this.baseDir = baseDir; }

        public Snapshot Read()
        {
            var s = new Snapshot { Taken = DateTime.UtcNow };
            if (Program.Fake != null) { ReadFake(s); return s; }

            // The same files greenhouse.ps1 asks for
            s.Keys = Array.TrueForAll(new[] { "lab-admin", "known_hosts", @"pki\ca.crt", @"pki\bridge.key" },
                name => File.Exists(Path.Combine(repo, ".local", name)));
            s.Python = File.Exists(Path.Combine(repo, ".local", "Scripts", "python.exe"));
            s.VmFiles = File.Exists(Path.Combine(baseDir, VmName, VmName + ".vbox"));
            ReadService(s);
            var listeners = new List<string>();
            foreach (IPEndPoint end in IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners())
                listeners.Add(end.Address + ":" + end.Port);
            ReadListeners(s, listeners);
            s.Vm = VmState();
            if (s.PanelPort) s.State = PanelState();
            // The panel reads this only every few seconds, so the process list is asked
            s.Shipper = FindShipper();
            return s;
        }

        // The same match as in greenhouse.ps1: the log shipper of this repository
        bool? FindShipper()
        {
            try
            {
                using (var search = new ManagementObjectSearcher("SELECT CommandLine, ExecutablePath FROM Win32_Process WHERE Name LIKE 'python%'"))
                using (var found = search.Get())
                    foreach (ManagementBaseObject process in found)
                    {
                        string command = (process["CommandLine"] + "").Replace('/', '\\');
                        string all = process["ExecutablePath"] + " " + command;
                        if (command.IndexOf(@"src\logshipper.py", StringComparison.OrdinalIgnoreCase) >= 0
                            && all.IndexOf(repo.TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase) >= 0) return true;
                    }
                return false;
            }
            catch (ManagementException) { return null; }
            catch (System.Runtime.InteropServices.COMException) { return null; }
        }

        void ReadFake(Snapshot s)
        {
            Dictionary<string, object> f;
            try { f = Parse(File.ReadAllText(Program.Fake)); }
            catch (IOException) { return; }
            catch (ArgumentException) { return; }
            Func<string, bool, bool> flag = (key, other) => f.ContainsKey(key) ? (bool)f[key] : other;
            s.Keys = flag("keys", true);
            s.Python = flag("python", true);
            s.VmFiles = flag("vmFiles", true);
            s.Permission = flag("permission", true);
            s.Mosquitto = (string)f["mosquitto"];
            s.Vm = (string)f["vm"];
            var listeners = new List<string>();
            foreach (object item in (IEnumerable)f["listen"]) listeners.Add((string)item);
            ReadListeners(s, listeners);
            if (s.PanelPort) s.State = Snapshot.Get(f, "state") as Dictionary<string, object>;
            s.Shipper = Snapshot.Get(f, "state", "host_stats", "logshipper_running") as bool?;
        }

        static void ReadListeners(Snapshot s, List<string> listeners)
        {
            s.Listening = listeners.Contains(HostIp + ":" + MqttPort);
            Func<int, bool> local = port => listeners.Contains("127.0.0.1:" + port);
            s.Grafana = local(3000);
            s.NodeRed = local(1880);
            s.PanelPort = local(8788);
            s.Exposed = listeners.Exists(end => (end.EndsWith(":3000") || end.EndsWith(":1880") || end.EndsWith(":8788"))
                && !end.StartsWith("127.0.0.1:"));
        }

        static void ReadService(Snapshot s)
        {
            try
            {
                using (var service = new ServiceController("mosquitto"))
                {
                    ServiceControllerStatus status = service.Status;
                    s.Mosquitto = status == ServiceControllerStatus.Running ? "running"
                        : status == ServiceControllerStatus.Stopped ? "stopped" : "pending";
                }
                s.Permission = MayControl("mosquitto");
            }
            catch (InvalidOperationException) { s.Mosquitto = "missing"; }
        }

        [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        static extern IntPtr OpenSCManager(string machine, string database, int access);
        [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        static extern IntPtr OpenService(IntPtr manager, string name, int access);
        [DllImport("advapi32.dll")]
        static extern bool CloseServiceHandle(IntPtr handle);

        // Asks Windows for query, start and stop rights without using them
        static bool MayControl(string name)
        {
            IntPtr manager = OpenSCManager(null, null, 0x0001);
            if (manager == IntPtr.Zero) return false;
            IntPtr service = OpenService(manager, name, 0x0004 | 0x0010 | 0x0020);
            bool ok = service != IntPtr.Zero;
            if (ok) CloseServiceHandle(service);
            CloseServiceHandle(manager);
            return ok;
        }

        static string VmState()
        {
            string dir = Environment.GetEnvironmentVariable("VBOX_MSI_INSTALL_PATH") ?? @"C:\Program Files\Oracle\VirtualBox";
            string exe = Path.Combine(dir, "VBoxManage.exe");
            if (!File.Exists(exe)) return "novbox";
            var info = new ProcessStartInfo(exe, "showvminfo " + VmName + " --machinereadable")
            {
                UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true
            };
            try
            {
                using (var p = Process.Start(info))
                {
                    var output = p.StandardOutput.ReadToEndAsync();
                    var errors = p.StandardError.ReadToEndAsync();
                    if (!p.WaitForExit(5000)) { p.Kill(); return "unknown"; }
                    if (p.ExitCode != 0) return errors.Result.Contains("VBOX_E_OBJECT_NOT_FOUND") ? "missing" : "unknown";
                    foreach (string line in output.Result.Split('\n'))
                        if (line.StartsWith("VMState=")) return line.Substring(8).Trim().Trim('"');
                }
            }
            catch (System.ComponentModel.Win32Exception) { }
            return "unknown";
        }

        public static Dictionary<string, object> Parse(string json)
        {
            var reader = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
            return reader.Deserialize<Dictionary<string, object>>(json);
        }

        static Dictionary<string, object> PanelState()
        {
            try
            {
                var request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:8788/api/state");
                request.Proxy = null;
                request.Timeout = request.ReadWriteTimeout = 2000;
                using (var response = request.GetResponse())
                using (var text = new StreamReader(response.GetResponseStream(), Encoding.UTF8))
                    return Parse(text.ReadToEnd());
            }
            catch (WebException) { return null; }
            catch (IOException) { return null; }
            catch (ArgumentException) { return null; }
            catch (InvalidOperationException) { return null; }
        }
    }

    class ScriptResult
    {
        public bool Ok;
        public string Error;
        public readonly List<string> Lines = new List<string>();

        // Text after a marker such as [BEHIND], or null
        public string Value(string marker)
        {
            foreach (string line in Lines)
                if (line.TrimStart().StartsWith(marker)) return line.TrimStart().Substring(marker.Length).Trim();
            return null;
        }
    }

    // Runs greenhouse.ps1 hidden. Lines and the result arrive on the UI thread.
    class Script
    {
        readonly Control ui;
        readonly string path, baseDir;

        // Their lines in the log file are already shown, from their output
        public readonly HashSet<int> Started = new HashSet<int>();

        // The action of a greenhouse.ps1 that runs right now, or null. The names match ActionLock there.
        public static string Running(string repo)
        {
            foreach (string action in new[] { "stop", "start", "setup", "update", "services", "import-keys", "import-vm" })
            {
                Mutex held;
                try
                {
                    if (!Mutex.TryOpenExisting("Local\\GreenhouseLab." + action + "." + repo.ToLowerInvariant().Replace('\\', '/'), out held)) continue;
                    held.Dispose();
                }
                catch (UnauthorizedAccessException) { } // it exists
                return action;
            }
            return null;
        }

        public Script(Control ui, string path, string baseDir) { this.ui = ui; this.path = path; this.baseDir = baseDir; }

        static string Quote(string value)
        {
            return "\"" + value + (value.EndsWith("\\") ? "\\" : "") + "\"";
        }

        public void Run(string action, string file, Action<string> onLine, Action<ScriptResult> done)
        {
            string args = "-NoProfile -ExecutionPolicy Bypass -File " + Quote(path) + " -Action " + action + " -Base " + Quote(baseDir)
                + (file == null ? "" : " -File " + Quote(file));
            var thread = new Thread(() =>
            {
                ScriptResult result = Execute(args, line => Post(() => { if (onLine != null) onLine(line); }));
                Post(() => done(result));
            });
            thread.IsBackground = true;
            thread.Start();
        }

        void Post(Action action)
        {
            try { ui.BeginInvoke(action); }
            catch (InvalidOperationException) { } // the window is gone
        }

        ScriptResult Execute(string args, Action<string> onLine)
        {
            var result = new ScriptResult();
            string shell = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe");
            var info = new ProcessStartInfo(shell, args)
            {
                UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8
            };
            // Started from PowerShell 7, Windows PowerShell would inherit a module path it cannot use
            info.EnvironmentVariables.Remove("PSModulePath");
            var outEnd = new ManualResetEvent(false);
            var errEnd = new ManualResetEvent(false);
            string lastError = null;
            try
            {
                using (var p = new Process { StartInfo = info })
                {
                    p.OutputDataReceived += (s, e) =>
                    {
                        if (e.Data == null) { outEnd.Set(); return; }
                        lock (result.Lines) result.Lines.Add(e.Data);
                        onLine(e.Data);
                    };
                    p.ErrorDataReceived += (s, e) =>
                    {
                        if (e.Data == null) { errEnd.Set(); return; }
                        if (e.Data.Trim().Length > 0) lastError = e.Data.Trim();
                    };
                    p.Start();
                    lock (Started) Started.Add(p.Id);
                    p.BeginOutputReadLine();
                    p.BeginErrorReadLine();
                    // Programs the script leaves running can keep the pipes open, so do not wait for their end
                    while (!p.WaitForExit(500)) { }
                    WaitHandle.WaitAll(new WaitHandle[] { outEnd, errEnd }, 2000);
                    result.Ok = p.ExitCode == 0;
                    p.CancelOutputRead();
                    p.CancelErrorRead();
                    if (!result.Ok)
                    {
                        lock (result.Lines)
                        {
                            result.Error = result.Value("[STOP]") ?? lastError;
                            if (result.Error == null) result.Error = "Exit code " + p.ExitCode;
                        }
                    }
                }
            }
            catch (System.ComponentModel.Win32Exception e) { result.Ok = false; result.Error = e.Message; }
            return result;
        }
    }
}
