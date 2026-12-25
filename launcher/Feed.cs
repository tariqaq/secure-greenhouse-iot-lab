using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Text;
using System.Threading;

namespace Greenhouse
{
    // New lines of the file that greenhouse.ps1 appends to
    class FileTail
    {
        readonly string path;
        long offset = -1;

        public FileTail(string path) { this.path = path; }

        public string[] Read()
        {
            try
            {
                using (var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
                {
                    // At first the last few lines; from the beginning after the script started a new file
                    bool cut = offset < 0 && file.Length > 4096;
                    if (offset < 0) offset = Math.Max(0, file.Length - 4096);
                    else if (file.Length < offset) offset = 0;
                    if (file.Length == offset) return new string[0];
                    file.Position = offset;
                    var bytes = new byte[Math.Min(file.Length - offset, 65536)];
                    int count = file.Read(bytes, 0, bytes.Length);
                    int end = Array.LastIndexOf(bytes, (byte)'\n', count - 1);
                    if (end < 0) return new string[0]; // a line that is still being written
                    offset += end + 1;
                    var lines = Encoding.UTF8.GetString(bytes, 0, end).Split('\n');
                    if (cut) lines[0] = "";
                    return lines;
                }
            }
            catch (IOException) { if (offset < 0) offset = 0; return new string[0]; } // not there yet
            catch (UnauthorizedAccessException) { return new string[0]; }
        }
    }

    // Denied and undelivered messages and alerts from the Control Panel (Server-Sent Events)
    class EventFeed
    {
        public readonly ConcurrentQueue<Dictionary<string, object>> Queue = new ConcurrentQueue<Dictionary<string, object>>();

        public EventFeed(string url, WaitHandle closing)
        {
            new Thread(() => Follow(url, closing)) { IsBackground = true }.Start();
        }

        void Follow(string url, WaitHandle closing)
        {
            string last = null;
            do
            {
                try
                {
                    var request = (HttpWebRequest)WebRequest.Create(url);
                    request.Proxy = null;
                    request.Timeout = 5000;
                    request.ReadWriteTimeout = 30000; // the panel sends a keep-alive every 10 s
                    if (last != null) request.Headers["Last-Event-ID"] = last;
                    using (var response = request.GetResponse())
                    using (var text = new StreamReader(response.GetResponseStream(), Encoding.UTF8))
                    {
                        string line;
                        while ((line = text.ReadLine()) != null)
                        {
                            if (line.StartsWith("id: ")) last = line.Substring(4);
                            if (!line.StartsWith("data: ")) continue;
                            var item = Probe.Parse(line.Substring(6));
                            object verdict = Snapshot.Get(item, "verdict");
                            if ("denied".Equals(verdict) || "failed".Equals(verdict) || "alert".Equals(verdict)) Queue.Enqueue(item);
                        }
                    }
                }
                // The panel is off or restarting: try again without a message
                catch (WebException) { }
                catch (IOException) { }
                catch (ArgumentException) { }
                catch (InvalidOperationException) { }
            } while (!closing.WaitOne(3000));
        }
    }
}
