using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace Greenhouse
{
    class MainForm : Form
    {
        const int Restarts = 3;
        static readonly TimeSpan RestartWindow = TimeSpan.FromMinutes(10);

        readonly string exe = Application.ExecutablePath;
        readonly Script script;
        readonly Probe probe;
        readonly ManualResetEvent closing = new ManualResetEvent(false);

        readonly StatusList status = new StatusList("Mosquitto", "VM", "VM services", "Tunnel", "Log shipper", "Control Panel", "Sensors and bridge");
        readonly Label need = new Label();
        readonly FlatButton needButton = new FlatButton(""), start = new FlatButton("Start"), stop = new FlatButton("Stop"),
            update = new FlatButton("Update"), panel = new FlatButton("Control Panel"), grafana = new FlatButton("Grafana"),
            nodeRed = new FlatButton("Node-RED"), check = new FlatButton("Check");
        readonly LogView log = new LogView();
        readonly FileTail scriptLog;
        readonly string repo;
        readonly DateTime exeWritten;
        EventFeed events;
        readonly NotifyIcon tray = new NotifyIcon();
        ToolStripItem trayStart, trayStop;

        Snapshot last;
        string busy;                  // action of this window, or null
        string outside;               // action of a greenhouse.ps1 started elsewhere, or null
        string readError;
        bool newVersion, arranging;
        int logHeight = 220, top;
        int minHeight, maxHeight;     // window limits in pixels, 0 while the layout sets the size
        string needAction;
        bool wanted, startFailed, exiting, renamed;
        DateTime idleSince = DateTime.UtcNow;
        DateTime applied;             // when the last reading arrived
        int behind;
        string blocked;
        readonly Dictionary<string, int> downFor = new Dictionary<string, int>();
        readonly Dictionary<string, List<DateTime>> restarts = new Dictionary<string, List<DateTime>>();
        readonly HashSet<string> gaveUp = new HashSet<string>();
        float factor = 1, fontFactor;

        public MainForm(EventWaitHandle show)
        {
            repo = Path.GetDirectoryName(exe);
            exeWritten = File.GetLastWriteTimeUtc(exe);
            scriptLog = new FileTail(Path.Combine(repo, ".local", "launcher.log"));
            string baseDir = Path.GetDirectoryName(repo) ?? repo;
            probe = new Probe(repo, baseDir);
            script = new Script(this, Program.Script ?? Path.Combine(repo, "launcher", "greenhouse.ps1"), baseDir);

            Text = "Smart Greenhouse";
            BackColor = Theme.Back;
            ForeColor = Theme.Text;
            FormBorderStyle = FormBorderStyle.Sizable; // the height only, for the log
            MaximizeBox = false;
            AutoScaleMode = AutoScaleMode.None;
            StartPosition = FormStartPosition.CenterScreen;
            Icon = Icon.ExtractAssociatedIcon(exe);

            need.UseMnemonic = false;
            need.ForeColor = Theme.Text;
            need.BackColor = Theme.Panel;
            need.TextAlign = ContentAlignment.MiddleLeft;
            start.Primary = true;
            need.Visible = needButton.Visible = false;
            Controls.AddRange(new Control[] { status, need, needButton, start, stop, update, panel, grafana, nodeRed, check, log });
            status.Changed = (name, before, now, light) =>
                Log(name + ": " + before + " -> " + now, light == Light.Red ? Theme.Red : light == Light.Amber ? Theme.Amber : Theme.Muted);
            for (int row = 0; row < status.Rows; row++) status.Set(row, Light.Off, "unknown");

            start.Click += (s, e) => StartLab();
            stop.Click += (s, e) => StopLab(null);
            update.Click += (s, e) => UpdateNow();
            check.Click += (s, e) => Run("check", null, null);
            panel.Click += (s, e) => Open("http://127.0.0.1:8788");
            grafana.Click += (s, e) => Open("http://127.0.0.1:3000");
            nodeRed.Click += (s, e) => Open("http://127.0.0.1:1880");
            needButton.Click += (s, e) => FixMissing();
            BuildTray();

            IntPtr handle = Handle; // status results and script output are posted to it
            factor = Program.Scale > 0 ? Program.Scale : GetDpiForWindow(handle) / 96f;
            Arrange();
            CenterToScreen();
            Buttons();
            IntPtr logHandle = log.Handle; // lines arrive before the window is shown

            ThreadPool.RegisterWaitForSingleObject(show, (s, timedOut) => Post(ShowWindow), null, -1, false);
            var watcher = new Thread(Watch) { IsBackground = true };
            watcher.Start();

            var timer = new System.Windows.Forms.Timer { Interval = 30 * 60 * 1000 };
            timer.Tick += (s, e) => CheckUpdates();
            timer.Start();
            var second = new System.Windows.Forms.Timer { Interval = 500 };
            second.Tick += (s, e) => Tick();
            second.Start();
            CheckUpdates();
        }

        // --background: no activation, and behind every other window
        protected override bool ShowWithoutActivation { get { return Program.Background; } }

        [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int w, int h, int flags);

        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);
            tray.Visible = true;
            // HWND_BOTTOM; SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE
            if (Program.Background) SetWindowPos(Handle, (IntPtr)1, 0, 0, 0, 0, 0x13);
            // A test with a fake lab never asks the real panel
            string url = Program.Events ?? (Program.Fake == null ? "http://127.0.0.1:8788/api/events" : null);
            if (url != null) events = new EventFeed(url, closing);
        }

        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            if (arranging || top == 0 || WindowState != FormWindowState.Normal) return;
            log.Height = Math.Max(0, ClientSize.Height - S(top) - S(12));
            logHeight = (int)(log.Height / factor);
        }

        // ---- log ----

        void Log(string text, Color color, string key = null, int count = 1)
        {
            log.Add(DateTime.Now.ToString("HH:mm:ss"), text, color, key, count);
        }

        // A line of greenhouse.ps1, from its output or from the log file
        void LogScript(string time, string line)
        {
            string text = line.Trim();
            if (text.Length == 0) return;
            Color color = text.StartsWith("[STOP]") ? Theme.Red : text.StartsWith("[WARN]") ? Theme.Amber
                : text.StartsWith("==") ? Theme.Text : Theme.Muted;
            foreach (string mark in new[] { "==", "[OK]", "[..]", "[WARN]", "[STOP]" })
                if (text.StartsWith(mark)) { text = text.Substring(mark.Length).Trim(); break; }
            log.Add(time, text, color);
        }

        void LogEvent(Dictionary<string, object> item)
        {
            bool alert = "alert".Equals(Snapshot.Get(item, "verdict"));
            var parts = new List<string>();
            foreach (string name in alert ? new[] { "reason", "source", "detail" } : new[] { "source", "reason", "detail" })
            {
                string value = Convert.ToString(Snapshot.Get(item, name));
                if (value.Length > 0) parts.Add(value);
            }
            string text = (alert ? "Alert: " : "Denied: ") + string.Join(", ", parts);
            object count = Snapshot.Get(item, "count");
            Log(text, Theme.Red, text, count is int ? (int)count : 1);
        }

        // Everything that must not wait for the next status reading
        void Tick()
        {
            foreach (string line in scriptLog.Read())
            {
                var part = line.TrimEnd('\r').Split(new[] { '\t' }, 3);
                int pid;
                if (part.Length < 3 || !int.TryParse(part[1], out pid)) continue;
                lock (script.Started) if (script.Started.Contains(pid)) continue;
                LogScript(part[0], part[2]);
            }
            Dictionary<string, object> item;
            while (events != null && events.Queue.TryDequeue(out item)) LogEvent(item);
            CheckOutside();
            // A reading that does not come back leaves nothing that can be trusted
            if (last != null && DateTime.UtcNow - applied > TimeSpan.FromSeconds(15))
                for (int row = 0; row < status.Rows; row++) status.Set(row, Light.Off, "unknown");
            if (!newVersion && busy == null && !renamed && File.Exists(exe) && File.GetLastWriteTimeUtc(exe) != exeWritten)
            {
                newVersion = true;
                Log("New version installed", Theme.Amber);
                ShowMissing();
            }
        }

        void CheckOutside()
        {
            string now = busy == null ? Script.Running(repo) : null;
            if (now == outside) return;
            string ended = outside;
            outside = now;
            if (now != null)
            {
                Log("Running outside this window: " + now, Theme.Amber);
                startFailed = false;
            }
            else if (busy == null)
            {
                Log("Ended outside this window: " + ended, Theme.Muted);
                idleSince = DateTime.UtcNow; // supervision waits for a reading taken after this
                restarts.Clear();
                gaveUp.Clear();
                if (ended == "stop") wanted = startFailed = false;
                CheckUpdates();
            }
            Buttons();
            ShowStatus();
        }

        void Restart()
        {
            string args = "--wait " + Process.GetCurrentProcess().Id;
            if (ActiveForm != this) args += " --background";
            if (Program.Script != null) args += " --script \"" + Program.Script + "\"";
            if (Program.Fake != null) args += " --fake \"" + Program.Fake + "\"";
            if (Program.NoUpdate) args += " --no-update";
            try
            {
                Process.Start(new ProcessStartInfo(exe, args) { UseShellExecute = false });
                Quit();
            }
            catch (System.ComponentModel.Win32Exception e) { Log(e.Message, Theme.Red); }
        }

        [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr window);
        [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);
        [DllImport("uxtheme.dll", CharSet = CharSet.Unicode)] static extern int SetWindowTheme(IntPtr window, string app, string ids);

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            int dark = 1, caption = 0x0c0c0c;
            DwmSetWindowAttribute(Handle, 20, ref dark, 4);
            DwmSetWindowAttribute(Handle, 35, ref caption, 4);
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == 0x02E0 && Program.Scale <= 0) // WM_DPICHANGED
            {
                factor = ((int)(long)m.WParam & 0xffff) / 96f;
                Location = new Point(Marshal.ReadInt32(m.LParam, 0), Marshal.ReadInt32(m.LParam, 4));
                Arrange();
                return;
            }
            base.WndProc(ref m);
            if (m.Msg == 0x24 && maxHeight > 0) // WM_GETMINMAXINFO: the smallest and largest track size
            {
                Marshal.WriteInt32(m.LParam, 24, Width);
                Marshal.WriteInt32(m.LParam, 28, minHeight);
                Marshal.WriteInt32(m.LParam, 32, Width);
                Marshal.WriteInt32(m.LParam, 36, maxHeight);
            }
        }

        int S(int value) { return (int)Math.Round(value * factor); }

        // All sizes are in 96 dpi units and scaled here, so one method covers every display setting
        void Arrange()
        {
            arranging = true;
            SuspendLayout();
            // New fonts only for a new scale: the fonts in use must not be disposed
            if (fontFactor != factor)
            {
                fontFactor = factor;
                Font = new Font("Segoe UI", 13 * factor, GraphicsUnit.Pixel);
                log.Font = new Font("Consolas", 12 * factor, GraphicsUnit.Pixel);
            }
            status.Factor = factor;

            int width = 380, pad = 16, inner = width - 2 * pad, gap = 6, third = (inner - 2 * gap) / 3, y = 12;
            Action<Control, int, int, int, int> place = (c, x, at, w, h) => c.SetBounds(S(x), S(at), S(w), S(h));

            if (needAction != null)
            {
                need.Padding = new Padding(S(12), 0, 0, 0);
                place(need, pad, y, inner - 120, 40);
                place(needButton, pad + inner - 120, y, 120, 40);
                y += 40 + 8;
            }
            int list = status.Rows * StatusList.RowHeight + 2 * StatusList.Pad;
            place(status, pad, y, inner, list);
            status.Invalidate();
            y += list + 8;
            place(start, pad, y, third, 32);
            place(stop, pad + third + gap, y, third, 32);
            place(update, pad + 2 * (third + gap), y, inner - 2 * (third + gap), 32);
            y += 32 + gap;
            place(panel, pad, y, third, 28);
            place(grafana, pad + third + gap, y, third, 28);
            place(nodeRed, pad + 2 * (third + gap), y, inner - 2 * (third + gap), 28);
            y += 28 + gap;
            place(check, pad, y, inner, 28);
            top = y + 28 + 8;

            // The height that the screen can take, with the title bar and borders
            var frame = new Size(Width - ClientSize.Width, Height - ClientSize.Height);
            int room = Screen.FromControl(this).WorkingArea.Height - frame.Height;
            int height = Math.Min(room, S(top + Math.Max(60, logHeight) + 12));
            minHeight = maxHeight = 0;
            ClientSize = new Size(S(width), height);
            log.SetBounds(S(pad), S(top), S(inner), Math.Max(0, height - S(top) - S(12)));
            // Not MinimumSize and MaximumSize: setting those activates the window and takes the focus
            minHeight = Math.Min(room, S(top + 60 + 12)) + frame.Height;
            maxHeight = room + frame.Height;
            ResumeLayout();
            arranging = false;
        }

        void Post(Action action)
        {
            try { BeginInvoke(action); }
            catch (InvalidOperationException) { }
        }

        void Watch()
        {
            do
            {
                try
                {
                    Snapshot s = probe.Read();
                    Post(() => { readError = null; Apply(s); });
                }
                catch (Exception e)
                {
                    // The rows turn to unknown by themselves. The reason is written once.
                    Post(() => { if (readError != e.Message) Log("Status: " + (readError = e.Message), Theme.Red); });
                }
            } while (!closing.WaitOne(2000));
        }

        // ---- status ----

        void Apply(Snapshot s)
        {
            last = s;
            applied = DateTime.UtcNow;
            CheckOutside();
            // A lab seen running is wanted, whoever started it. An exposed port counts, so that
            // supervision restarts it on 127.0.0.1.
            if (!wanted && busy == null && outside == null && s.Taken > idleSince && (s.AllUp || s.Exposed)) wanted = true;
            if (s.AllUp) startFailed = false;
            ShowStatus();
            ShowMissing();
            Buttons();
            Supervise(s);
        }

        void Set(int row, bool up, bool partial, string upText, string downText)
        {
            string doing = busy ?? outside;
            bool starting = doing == "start" || doing == "setup" || doing == "services";
            if (up && doing == "stop") status.Set(row, Light.Amber, "stopping");
            else if (up) status.Set(row, Light.Green, upText);
            else if (partial) status.Set(row, Light.Amber, downText);
            else if (starting) status.Set(row, Light.Amber, "starting");
            else status.Set(row, wanted || startFailed ? Light.Red : Light.Off, downText);
        }

        void ShowStatus()
        {
            Snapshot s = last;
            if (s == null) return;
            Set(0, s.MosquittoUp, s.Mosquitto == "pending" || s.Mosquitto == "running", "running",
                s.Mosquitto == "missing" ? "not installed" : s.Mosquitto == "running" ? "not listening" : s.Mosquitto);

            bool moving = s.Vm == "starting" || s.Vm == "stopping" || s.Vm == "saving" || s.Vm == "restoring";
            Set(1, s.Vm == "running", moving, "running",
                s.Vm == "poweroff" ? "off" : s.Vm == "missing" ? "not added" : s.Vm == "novbox" ? "no VirtualBox" : s.Vm);

            var services = Snapshot.Get(s.State, "vm_stats", "services") as Dictionary<string, object>;
            var docker = Snapshot.Get(s.State, "vm_stats", "docker") as IEnumerable;
            if (s.Vm == "running" && true.Equals(Snapshot.Get(s.State, "vm_stats", "online")) && services != null)
            {
                int active = 0, containers = 0;
                foreach (object value in services.Values) if ("active".Equals(value)) active++;
                if (docker != null)
                    foreach (object item in docker)
                        if (Convert.ToString(Snapshot.Get(item, "status")).StartsWith("Up")) containers++;
                bool all = active == services.Count && containers >= 3;
                Set(2, all, !all, active + " of " + services.Count,
                    active + " of " + services.Count + (containers < 3 ? ", " + containers + " of 3 containers" : ""));
            }
            else if (s.Vm == "running") status.Set(2, (busy ?? outside) == null ? Light.Off : Light.Amber, "unknown");
            else Set(2, false, false, "", "off");

            Set(3, s.TunnelUp, s.Grafana || s.NodeRed, "running", s.Grafana || s.NodeRed ? "partly open" : "off");

            if (s.Shipper == null) status.Set(4, Light.Off, "unknown");
            else Set(4, s.Shipper == true, false, "running", "off");

            Set(5, s.PanelPort && s.State != null, s.PanelPort, "running", s.PanelPort ? "not answering" : "off");

            var processes = Snapshot.Get(s.State, "processes") as Dictionary<string, object>;
            if (processes == null && s.PanelPort) status.Set(6, Light.Off, "unknown");
            else if (processes == null) Set(6, false, false, "", "off");
            else
            {
                bool hardware = !"virtual".Equals(Snapshot.Get(s.State, "mode") ?? "virtual");
                int running = 0, expected = hardware ? 2 : processes.Count; // the bridge and sensor02b
                foreach (object value in processes.Values) if (true.Equals(Snapshot.Get(value, "running"))) running++;
                string text = running + " of " + expected;
                Set(6, running >= expected, running > 0 && running < expected, text, running == 0 ? "off" : text);
            }
        }

        void ShowMissing()
        {
            Snapshot s = last;
            string message = null, action = null, button = null;
            if (newVersion) { message = "New version installed"; action = "restart"; button = "Restart"; }
            else if (s != null)
            {
                if (s.Vm == "novbox") { message = "VirtualBox is not installed"; action = "virtualbox"; button = "Download"; }
                else if (!s.Keys || s.Vm == "missing" && !s.VmFiles) { message = "VM and keys are missing"; action = "choose"; button = "Choose file"; }
                else if (!s.Python || s.Vm == "missing" || s.Mosquitto == "missing") { message = "Setup is not finished"; action = "setup"; button = "Setup"; }
                else if (!s.Permission) { message = "Mosquitto permission is missing"; action = "grant"; button = "Allow"; }
            }
            if (action == needAction) return;
            needAction = action;
            need.Text = message;
            needButton.Text = button;
            need.Visible = needButton.Visible = action != null;
            Arrange();
        }

        void Buttons()
        {
            bool idle = busy == null && outside == null;
            start.Enabled = stop.Enabled = check.Enabled = needButton.Enabled = idle;
            start.Primary = last == null || !last.AllUp;
            start.Invalidate();
            update.Enabled = idle && (behind > 0 || blocked != null); // a click shows the reason
            update.Text = behind > 0 ? "Update (" + behind + ")" : "Update";
            update.Invalidate();
            if (trayStart != null) trayStart.Enabled = trayStop.Enabled = idle;
        }

        // ---- actions ----

        void Run(string action, string file, Action<ScriptResult> after)
        {
            if (busy != null || Script.Running(repo) != null) return;
            busy = action;
            outside = null;
            Buttons();
            ShowStatus();
            string stopped = null;
            script.Run(action, file, line =>
            {
                if (line.TrimStart().StartsWith("[STOP]")) stopped = line.Trim();
                LogScript(DateTime.Now.ToString("HH:mm:ss"), line);
            }, result =>
            {
                busy = null;
                idleSince = DateTime.UtcNow;
                if (!result.Ok)
                {
                    if (action == "start") startFailed = true;
                    if (stopped == null) Log(result.Error, Theme.Red);
                    if (!Visible) tray.ShowBalloonTip(5000, "Smart Greenhouse", result.Error, ToolTipIcon.Error);
                }
                else if (action != "services") Log("Done: " + action.Replace('-', ' '), Theme.Text);
                if (after != null) after(result);
                Buttons();
                ShowStatus();
            });
        }

        void StartLab()
        {
            if (busy != null) return;
            startFailed = false;
            wanted = false;
            restarts.Clear();
            gaveUp.Clear();
            downFor.Clear();
            Run("start", null, result => { wanted = result.Ok; });
        }

        void StopLab(Action<ScriptResult> after)
        {
            if (busy != null) return;
            string other = Script.Running(repo);
            if (other != null) { Log("Running outside this window: " + other, Theme.Amber); return; }
            wanted = startFailed = false;
            Run("stop", null, after);
        }

        void FixMissing()
        {
            string action = needAction;
            if (action == null) return;
            if (action == "restart") Restart();
            else if (action == "virtualbox") Open("https://www.virtualbox.org/wiki/Downloads");
            else if (action == "choose")
            {
                // The keys come from the same folder
                using (var dialog = new OpenFileDialog { Title = "iot_ubuntu_server.zip or iot_ubuntu_server.vbox", Filter = "Greenhouse VM|iot_ubuntu_server*.zip;iot_ubuntu_server.vbox", FileName = "" })
                {
                    if (dialog.ShowDialog(this) == DialogResult.OK) Run("setup", dialog.FileName, null);
                }
            }
            else Run(action, null, null);
        }

        void Open(string url)
        {
            // Through the desktop, so that the browser does not get administrator rights
            try { Process.Start("explorer.exe", "\"" + url + "\""); }
            catch (System.ComponentModel.Win32Exception e) { Log(e.Message, Theme.Red); }
        }

        // ---- supervision ----

        void Supervise(Snapshot s)
        {
            // A reading taken before the last action ended says nothing about its result
            if (busy != null || Script.Running(repo) != null || !wanted || s.Taken <= idleSince || s.Vm != "running" || !s.MosquittoUp) { downFor.Clear(); return; }
            var down = new Dictionary<string, bool>
            {
                { "Tunnel", !s.TunnelUp },
                { "Log shipper", s.Shipper == false },
                { "Control Panel", !s.PanelPort }
            };
            var retry = new List<string>();
            foreach (var item in down)
            {
                int count;
                downFor.TryGetValue(item.Key, out count);
                downFor[item.Key] = count = item.Value ? count + 1 : 0;
                if (count < 2) continue; // seen twice in a row
                List<DateTime> times;
                if (!restarts.TryGetValue(item.Key, out times)) restarts[item.Key] = times = new List<DateTime>();
                times.RemoveAll(t => DateTime.UtcNow - t > RestartWindow);
                if (times.Count < Restarts) retry.Add(item.Key);
                else if (gaveUp.Add(item.Key))
                {
                    string message = item.Key + " stopped again after " + Restarts + " restarts in 10 minutes";
                    Log(message, Theme.Red);
                    tray.ShowBalloonTip(5000, "Smart Greenhouse", message, ToolTipIcon.Error);
                }
            }
            if (retry.Count == 0) return;
            foreach (string name in retry) { restarts[name].Add(DateTime.UtcNow); gaveUp.Remove(name); }
            downFor.Clear();
            Log("Restarting: " + string.Join(", ", retry), Theme.Amber);
            Run("services", null, result =>
            {
                if (result.Ok) Log("Restarted: " + string.Join(", ", retry), Theme.Text);
            });
        }

        // ---- update ----

        void CheckUpdates()
        {
            if (Program.NoUpdate || busy != null) return;
            script.Run("update-check", null, null, result =>
            {
                if (!result.Ok) return; // no network: ask again later
                int count;
                int.TryParse(result.Value("[BEHIND]"), out count);
                behind = count;
                blocked = result.Value("[BLOCKED]");
                Buttons();
            });
        }

        void UpdateNow()
        {
            // Before the exe is renamed: Run would refuse, and it would stay renamed
            if (busy != null || Script.Running(repo) != null) return;
            if (blocked != null)
            {
                Log(blocked, Theme.Amber);
                CheckUpdates(); // the reason may be gone by the next click
                return;
            }
            string old = Program.OldName(exe);
            // After a failed update that already delivered a new launcher, this one stays renamed
            if (!renamed)
            {
                try
                {
                    File.Delete(old);
                    File.Move(exe, old); // Windows cannot overwrite a running program, but it can rename it
                    renamed = true;
                }
                catch (IOException e) { Log(e.Message, Theme.Red); return; }
                catch (UnauthorizedAccessException e) { Log(e.Message, Theme.Red); return; }
            }
            Run("update", null, result =>
            {
                if (!File.Exists(exe))
                {
                    try { File.Move(old, exe); renamed = false; }
                    catch (IOException e) { Log(e.Message, Theme.Red); }
                    if (result.Ok) { behind = 0; CheckUpdates(); }
                }
                else if (result.Ok) Restart();
                // A new launcher arrived but a later step failed: keep it, so the repository stays clean
            });
        }

        // ---- window and tray ----

        void BuildTray()
        {
            var menu = new ContextMenuStrip { ShowImageMargin = false, BackColor = Theme.Panel, ForeColor = Theme.Text, Renderer = new ToolStripProfessionalRenderer(new MenuColors()) };
            menu.Items.Add("Open window", null, (s, e) => ShowWindow());
            trayStart = menu.Items.Add("Start", null, (s, e) => StartLab());
            trayStop = menu.Items.Add("Stop", null, (s, e) => StopLab(null));
            menu.Items.Add("Control Panel", null, (s, e) => Open("http://127.0.0.1:8788"));
            menu.Items.Add("Exit", null, (s, e) => ExitAsked());
            tray.Icon = new Icon(Icon, SystemInformation.SmallIconSize);
            tray.Text = "Smart Greenhouse";
            tray.ContextMenuStrip = menu;
            tray.MouseClick += (s, e) => { if (e.Button == MouseButtons.Left) ShowWindow(); };
        }

        void ShowWindow()
        {
            Show();
            WindowState = FormWindowState.Normal;
            Activate();
        }

        void ExitAsked()
        {
            if (busy == "update") return; // the launcher is renamed until git finishes
            if (busy != null)
            {
                if (Ask("A task is still running. Exit anyway?", MessageBoxButtons.YesNo) == DialogResult.Yes) Quit();
                return;
            }
            Snapshot s = last;
            bool running = wanted || s != null && (s.Vm == "running" || s.TunnelUp || s.PanelPort);
            if (!running) { Quit(); return; }
            DialogResult answer = Ask("Stop the lab before exit?", MessageBoxButtons.YesNoCancel);
            if (answer == DialogResult.No) Quit();
            else if (answer == DialogResult.Yes)
            {
                ShowWindow();
                StopLab(result => { if (result.Ok) Quit(); });
            }
        }

        DialogResult Ask(string question, MessageBoxButtons buttons)
        {
            ShowWindow();
            return MessageBox.Show(this, question, "Smart Greenhouse", buttons, MessageBoxIcon.Question);
        }

        void Quit()
        {
            exiting = true;
            Close();
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (!exiting && e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
                Hide();
                return;
            }
            closing.Set();
            tray.Visible = false;
            base.OnFormClosing(e);
        }

        class MenuColors : ProfessionalColorTable
        {
            public override Color MenuItemSelected { get { return Theme.Hover; } }
            public override Color MenuItemBorder { get { return Theme.Line; } }
            public override Color MenuBorder { get { return Theme.Line; } }
            public override Color ToolStripDropDownBackground { get { return Theme.Panel; } }
        }
    }
}
