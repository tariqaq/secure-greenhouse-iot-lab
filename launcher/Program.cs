using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.Versioning;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("Smart Greenhouse")]
[assembly: AssemblyProduct("Smart Greenhouse")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: TargetFramework(".NETFramework,Version=v4.8")]

namespace Greenhouse
{
    static class Program
    {
        // Hidden test switches: --script <ps1>, --fake <status.json>, --scale <factor>, --no-update
        public static string Script, Fake;
        public static float Scale;
        public static bool NoUpdate;

        [STAThread]
        static void Main(string[] args)
        {
            int wait = 0;
            for (int i = 0; i < args.Length; i++)
            {
                string next = i + 1 < args.Length ? args[i + 1] : null;
                if (args[i] == "--script") Script = next;
                else if (args[i] == "--fake") Fake = next;
                else if (args[i] == "--scale") float.TryParse(next, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out Scale);
                else if (args[i] == "--no-update") NoUpdate = true;
                else if (args[i] == "--wait") int.TryParse(next, out wait);
            }
            // After an update the old launcher is still closing and holds the mutex
            if (wait > 0)
            {
                try { Process.GetProcessById(wait).WaitForExit(20000); }
                catch (ArgumentException) { }
            }

            // A test run must not take over the real window
            string name = "Local\\GreenhouseLab" + (Fake == null ? "" : ".Test");
            bool first;
            using (var show = new EventWaitHandle(false, EventResetMode.AutoReset, name + ".Show"))
            using (var mutex = new Mutex(true, name, out first))
            {
                if (!first) { show.Set(); return; }
                string exe = Application.ExecutablePath;
                try { File.Delete(OldName(exe)); }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.Run(new MainForm(show));
                GC.KeepAlive(mutex);
            }
        }

        public static string OldName(string exe)
        {
            return Path.Combine(Path.GetDirectoryName(exe), Path.GetFileNameWithoutExtension(exe) + ".old.exe");
        }
    }

    static class Settings
    {
        static string FilePath
        {
            get { return Path.Combine(Environment.GetEnvironmentVariable("LOCALAPPDATA"), "GreenhouseLab", "settings"); }
        }

        public static bool Lan
        {
            get
            {
                try { return File.Exists(FilePath) && Array.IndexOf(File.ReadAllLines(FilePath), "lan=1") >= 0; }
                catch (IOException) { return false; }
                catch (UnauthorizedAccessException) { return false; }
            }
            set
            {
                Directory.CreateDirectory(Path.GetDirectoryName(FilePath));
                File.WriteAllText(FilePath, "lan=" + (value ? "1" : "0") + "\r\n");
            }
        }
    }
}
