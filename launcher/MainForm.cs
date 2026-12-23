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
        readonly Label need = new Label(), progress = new Label(), error = new Label(), note = new Label();
        readonly FlatButton needButton = new FlatButton(""), start = new FlatButton("Start"), stop = new FlatButton("Stop"),
            update = new FlatButton("Update"), panel = new FlatButton("Control Panel"), grafana = new FlatButton("Grafana"),
            nodeRed = new FlatButton("Node-RED"), check = new FlatButton("Check");
        readonly Switch lan = new Switch("LAN");
        readonly TextBox details = new TextBox();
        readonly NotifyIcon tray = new NotifyIcon();
        ToolStripItem trayStart, trayStop;

        Snapshot last;
        string busy;                  // action in progress, or null
        string needAction;
        bool wanted, stoppedByUser, startFailed, activeLan, exiting, renamed;
        DateTime idleSince = DateTime.UtcNow;
        int behind;
        string blocked;
        readonly Dictionary<string, int> downFor = new Dictionary<string, int>();
        readonly Dictionary<string, List<DateTime>> restarts = new Dictionary<string, List<DateTime>>();
        readonly HashSet<string> gaveUp = new HashSet<string>();
        float factor = 1;

        public MainForm(EventWaitHandle show)
        {
            string repo = Path.GetDirectoryName(exe);
            string baseDir = Path.GetDirectoryName(repo) ?? repo;
            probe = new Probe(repo, baseDir);
            script = new Script(this, Program.Script ?? Path.Combine(repo, "launcher", "greenhouse.ps1"), baseDir);

            Text = "Smart Greenhouse";
            BackColor = Theme.Back;
            ForeColor = Theme.Text;
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            AutoScaleMode = AutoScaleMode.None;
            StartPosition = FormStartPosition.CenterScreen;
            Icon = Icon.ExtractAssociatedIcon(exe);

            foreach (Label label in new[] { need, progress, error, note })
            {
                label.UseMnemonic = false;
                label.ForeColor = label == error ? Theme.Red : label == need ? Theme.Text : Theme.Muted;
            }
            need.BackColor = Theme.Panel;
            need.TextAlign = ContentAlignment.MiddleLeft;
            start.Primary = true;
            details.Multiline = true;
            details.ReadOnly = true;
            details.ScrollBars = ScrollBars.Vertical;
            details.BorderStyle = BorderStyle.None;
            details.BackColor = Theme.Panel;
            details.ForeColor = Theme.Muted;
            details.HandleCreated += (s, e) => SetWindowTheme(details.Handle, "DarkMode_Explorer", null);
            need.Visible = needButton.Visible = error.Visible = note.Visible = details.Visible = false;
            Controls.AddRange(new Control[] { status, need, needButton, start, stop, update, panel, grafana, nodeRed, lan, check, note, progress, error, details });

            lan.Checked = Settings.Lan;
            lan.CheckedChanged += (s, e) => LanChanged();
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

            ThreadPool.RegisterWaitForSingleObject(show, (s, timedOut) => Post(ShowWindow), null, -1, false);
            var watcher = new Thread(Watch) { IsBackground = true };
            watcher.Start();

            var timer = new System.Windows.Forms.Timer { Interval = 30 * 60 * 1000 };
            timer.Tick += (s, e) => CheckUpdates();
            timer.Start();
            CheckUpdates();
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
        }

        int S(int value) { return (int)Math.Round(value * factor); }

        // All sizes are in 96 dpi units and scaled here, so one method covers every display setting
        void Arrange()
        {
            SuspendLayout();
            Font old = Font;
            Font = new Font("Segoe UI", 13 * factor, GraphicsUnit.Pixel);
            details.Font = new Font("Consolas", 12 * factor, GraphicsUnit.Pixel);
            status.Factor = lan.Factor = factor;

            int width = 380, pad = 16, inner = width - 2 * pad, gap = 8, third = (inner - 2 * gap) / 3, y = pad;
            Action<Control, int, int, int, int> place = (c, x, top, w, h) => c.SetBounds(S(x), S(top), S(w), S(h));

            if (needAction != null)
            {
                need.Padding = new Padding(S(12), 0, 0, 0);
                place(need, pad, y, inner - 120, 44);
                place(needButton, pad + inner - 120, y, 120, 44);
                y += 44 + 12;
            }
            int list = status.Rows * StatusList.RowHeight + 2 * StatusList.Pad;
            place(status, pad, y, inner, list);
            status.Invalidate();
            y += list + 12;
            place(start, pad, y, third, 36);
            place(stop, pad + third + gap, y, third, 36);
            place(update, pad + 2 * (third + gap), y, inner - 2 * (third + gap), 36);
            y += 36 + gap;
            place(panel, pad, y, third, 32);
            place(grafana, pad + third + gap, y, third, 32);
            place(nodeRed, pad + 2 * (third + gap), y, inner - 2 * (third + gap), 32);
            y += 32 + 12;
            place(lan, pad, y, 90, 30);
            place(check, pad + inner - third, y, third, 30);
            place(note, pad + 92, y + 6, inner - 100 - third, 20);
            y += 30 + 10;

            foreach (Label label in new[] { progress, error })
            {
                if (label.Text.Length == 0) continue;
                Size size = TextRenderer.MeasureText(label.Text.Length == 0 ? " " : label.Text, Font,
                    new Size(S(inner), int.MaxValue), TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix);
                label.SetBounds(S(pad), S(y), S(inner), size.Height + S(2));
                y += (int)Math.Ceiling((size.Height + S(2)) / factor) + 4;
            }
            if (details.Text.Length > 0)
            {
                place(details, pad, y, inner, 150);
                y += 150 + 4;
            }
            ClientSize = new Size(S(width), S(y + pad - 6));
            ResumeLayout();
            if (old != null && old != DefaultFont) old.Dispose();
        }

        void SetMessages(string step, string problem)
        {
            if (step != null) progress.Text = step;
            if (problem != null) { error.Text = problem; error.Visible = problem.Length > 0; }
            Arrange();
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
                Snapshot s;
                try { s = probe.Read(); }
                catch (Exception e)
                {
                    Post(() => SetMessages(null, "Status: " + e.Message));
                    continue;
                }
                Post(() => Apply(s));
            } while (!closing.WaitOne(3000));
        }

        // ---- status ----

        void Apply(Snapshot s)
        {
            last = s;
            if (!wanted && !stoppedByUser && busy == null && s.AllUp) { wanted = true; activeLan = s.Lan; }
            if (s.AllUp) startFailed = false;
            ShowStatus();
            ShowMissing();
            Buttons();
            Supervise(s);
        }

        void Set(int row, bool up, bool partial, string upText, string downText)
        {
            bool starting = busy == "start" || busy == "setup" || busy == "services";
            if (up && busy == "stop") status.Set(row, Light.Amber, "stopping");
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
            else if (s.Vm == "running") status.Set(2, busy == null ? Light.Off : Light.Amber, "unknown");
            else Set(2, false, false, "", "off");

            Set(3, s.TunnelUp, s.Grafana || s.NodeRed, "running", s.Grafana || s.NodeRed ? "partly open" : "off");

            if (s.Shipper == null) status.Set(4, Light.Off, "unknown");
            else Set(4, s.Shipper == true, false, "running", "off");

            Set(5, s.PanelPort && s.State != null, s.PanelPort, "running", s.PanelPort ? "not answering" : "off");

            var processes = Snapshot.Get(s.State, "processes") as Dictionary<string, object>;
            if (processes == null) Set(6, false, false, "", "off");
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
            if (s != null)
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
            bool idle = busy == null;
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
            if (busy != null) return;
            busy = action;
            bool quiet = action == "services";
            string title = "";
            var lines = new List<string>();
            bool warned = false;
            if (!quiet)
            {
                details.Text = "";
                details.Visible = false;
                SetMessages(char.ToUpper(action[0]) + action.Substring(1).Replace('-', ' '), "");
            }
            Buttons();
            ShowStatus();
            bool useLan = action == "services" ? activeLan : lan.Checked && (action == "start" || action == "setup");
            script.Run(action, useLan, file, line =>
            {
                string text = line.Trim();
                if (text.Length == 0 || quiet) return;
                lines.Add(line);
                if (text.StartsWith("==")) SetMessages(title = text.TrimStart('=', ' '), null);
                else if (text.StartsWith("[OK]") || text.StartsWith("[..]"))
                    SetMessages((title.Length > 0 ? title + ": " : "") + text.Substring(4).Trim(), null);
                if (text.StartsWith("[WARN]")) warned = true;
                if (action == "check" || warned)
                {
                    bool first = details.Text.Length == 0;
                    details.Visible = true;
                    details.Text = string.Join("\r\n", lines);
                    details.SelectionStart = details.TextLength;
                    details.ScrollToCaret();
                    if (first) Arrange();
                }
            }, result =>
            {
                busy = null;
                idleSince = DateTime.UtcNow;
                if (!result.Ok)
                {
                    if (action == "start") startFailed = true;
                    if (!quiet && lines.Count > 0)
                    {
                        details.Visible = true;
                        details.Text = string.Join("\r\n", lines);
                    }
                    SetMessages(null, result.Error);
                    if (!Visible) tray.ShowBalloonTip(5000, "Smart Greenhouse", result.Error, ToolTipIcon.Error);
                }
                else if (!quiet) SetMessages("Done: " + action.Replace('-', ' '), null);
                if (after != null) after(result);
                Buttons();
                ShowStatus();
            });
        }

        void StartLab()
        {
            if (busy != null) return;
            stoppedByUser = false;
            startFailed = false;
            wanted = false;
            restarts.Clear();
            gaveUp.Clear();
            downFor.Clear();
            activeLan = lan.Checked;
            note.Visible = false;
            Run("start", null, result => { wanted = result.Ok; });
        }

        void StopLab(Action<ScriptResult> after)
        {
            if (busy != null) return;
            stoppedByUser = true;
            wanted = startFailed = false;
            note.Visible = false;
            Run("stop", null, after);
        }

        void FixMissing()
        {
            string action = needAction;
            if (action == null) return;
            if (action == "virtualbox") Open("https://www.virtualbox.org/wiki/Downloads");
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

        void LanChanged()
        {
            try { Settings.Lan = lan.Checked; }
            catch (IOException e) { SetMessages(null, e.Message); }
            catch (UnauthorizedAccessException e) { SetMessages(null, e.Message); }
            bool running = wanted || busy == "start" || busy == "setup";
            note.Text = "Applies at next start";
            note.Visible = running && lan.Checked != activeLan;
        }

        void Open(string url)
        {
            // Through the desktop, so that the browser does not get administrator rights
            try { Process.Start("explorer.exe", "\"" + url + "\""); }
            catch (System.ComponentModel.Win32Exception e) { SetMessages(null, e.Message); }
        }

        // ---- supervision ----

        void Supervise(Snapshot s)
        {
            // A reading taken before the last action ended says nothing about its result
            if (busy != null || !wanted || s.Taken <= idleSince || s.Vm != "running" || !s.MosquittoUp) { downFor.Clear(); return; }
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
                    SetMessages(null, message);
                    tray.ShowBalloonTip(5000, "Smart Greenhouse", message, ToolTipIcon.Error);
                }
            }
            if (retry.Count == 0) return;
            foreach (string name in retry) { restarts[name].Add(DateTime.UtcNow); gaveUp.Remove(name); }
            downFor.Clear();
            SetMessages("Restarting: " + string.Join(", ", retry), null);
            Run("services", null, result =>
            {
                if (result.Ok) SetMessages("Restarted: " + string.Join(", ", retry), null);
            });
        }

        // ---- update ----

        void CheckUpdates()
        {
            if (Program.NoUpdate || busy != null) return;
            script.Run("update-check", false, null, null, result =>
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
            if (busy != null) return;
            if (blocked != null)
            {
                SetMessages(null, blocked);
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
                catch (IOException e) { SetMessages(null, e.Message); return; }
                catch (UnauthorizedAccessException e) { SetMessages(null, e.Message); return; }
            }
            Run("update", null, result =>
            {
                if (!File.Exists(exe))
                {
                    try { File.Move(old, exe); renamed = false; }
                    catch (IOException e) { SetMessages(null, e.Message); }
                    if (result.Ok) { behind = 0; CheckUpdates(); }
                }
                else if (result.Ok)
                {
                    string args = "--wait " + Process.GetCurrentProcess().Id;
                    if (Program.Script != null) args += " --script \"" + Program.Script + "\"";
                    if (Program.Fake != null) args += " --fake \"" + Program.Fake + "\"";
                    if (Program.NoUpdate) args += " --no-update";
                    try
                    {
                        Process.Start(new ProcessStartInfo(exe, args) { UseShellExecute = false });
                        Quit();
                    }
                    catch (System.ComponentModel.Win32Exception e) { SetMessages(null, e.Message); }
                }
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
            tray.Visible = true;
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
