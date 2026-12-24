using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace Greenhouse
{
    static class Theme
    {
        public static readonly Color Back = Color.FromArgb(0x0c, 0x0c, 0x0c);
        public static readonly Color Panel = Color.FromArgb(0x15, 0x15, 0x15);
        public static readonly Color Line = Color.FromArgb(0x2b, 0x29, 0x26);
        public static readonly Color Hover = Color.FromArgb(0x23, 0x21, 0x1f);
        public static readonly Color Text = Color.FromArgb(0xf5, 0xf5, 0xf3);
        public static readonly Color Muted = Color.FromArgb(0xa6, 0x9f, 0x95);
        public static readonly Color Faint = Color.FromArgb(0x66, 0x61, 0x5a);
        public static readonly Color Green = Color.FromArgb(0x6f, 0x9a, 0x62);
        public static readonly Color Amber = Color.FromArgb(0xc9, 0x96, 0x3e);
        public static readonly Color Red = Color.FromArgb(0xc6, 0x55, 0x48);
    }

    class FlatButton : Button
    {
        public bool Primary;
        bool over;

        public FlatButton(string text)
        {
            Text = text;
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer, true);
        }

        protected override void OnMouseEnter(EventArgs e) { over = true; Invalidate(); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { over = false; Invalidate(); base.OnMouseLeave(e); }

        protected override void OnPaint(PaintEventArgs e)
        {
            Color back = Primary && Enabled ? (over ? Color.FromArgb(0xdd, 0xdc, 0xd7) : Theme.Text)
                : over && Enabled ? Theme.Hover : Theme.Panel;
            Color fore = !Enabled ? Theme.Faint : Primary ? Theme.Back : Theme.Text;
            e.Graphics.Clear(back);
            using (var pen = new Pen(Focused && ShowFocusCues ? Theme.Muted : Theme.Line))
                e.Graphics.DrawRectangle(pen, 0, 0, Width - 1, Height - 1);
            TextRenderer.DrawText(e.Graphics, Text, Font, ClientRectangle, fore,
                TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix);
        }
    }

    enum Light { Off, Green, Amber, Red }

    class StatusList : Control
    {
        public const int RowHeight = 26, Pad = 6;
        public float Factor = 1;
        readonly string[] names;
        readonly string[] values;
        readonly Light[] lights;

        public StatusList(params string[] names)
        {
            this.names = names;
            values = new string[names.Length];
            lights = new Light[names.Length];
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer, true);
        }

        public int Rows { get { return names.Length; } }

        // Called with the name, the old value and the new one when a value changes
        public Action<string, string, string, Light> Changed;

        public void Set(int row, Light light, string value)
        {
            if (lights[row] == light && values[row] == value) return;
            string before = values[row];
            lights[row] = light;
            values[row] = value;
            AccessibleDescription = string.Join(", ", Summary());
            Invalidate();
            if (Changed != null && before != null && before != value) Changed(names[row], before, value, light);
        }

        string[] Summary()
        {
            var text = new string[names.Length];
            for (int i = 0; i < names.Length; i++) text[i] = names[i] + " " + values[i];
            return text;
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.Clear(Theme.Panel);
            g.SmoothingMode = SmoothingMode.AntiAlias;
            for (int i = 0; i < names.Length; i++)
            {
                int top = (int)((Pad + i * RowHeight) * Factor), height = (int)(RowHeight * Factor);
                Color color = lights[i] == Light.Green ? Theme.Green : lights[i] == Light.Amber ? Theme.Amber
                    : lights[i] == Light.Red ? Theme.Red : Theme.Faint;
                float d = 9 * Factor;
                using (var brush = new SolidBrush(color)) g.FillEllipse(brush, 14 * Factor, top + (height - d) / 2, d, d);
                var area = new Rectangle((int)(32 * Factor), top, Width - (int)(46 * Factor), height);
                TextRenderer.DrawText(g, names[i], Font, area, Theme.Text, TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix);
                TextRenderer.DrawText(g, values[i], Font, area, Theme.Muted,
                    TextFormatFlags.VerticalCenter | TextFormatFlags.Right | TextFormatFlags.NoPrefix);
            }
        }
    }

    // Selectable text, newest line last. It follows the end unless the user has scrolled up.
    class LogView : RichTextBox
    {
        const int Limit = 500;

        class Line { public string Key; public int Count, Length; public DateTime Added; }
        readonly List<Line> lines = new List<Line>();

        [StructLayout(LayoutKind.Sequential)] struct Position { public int X, Y; }
        [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr window, int message, IntPtr w, IntPtr l);
        [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr window, int message, IntPtr w, ref Position l);
        [DllImport("uxtheme.dll", CharSet = CharSet.Unicode)] static extern int SetWindowTheme(IntPtr window, string app, string ids);

        public LogView()
        {
            ReadOnly = true;
            HideSelection = false;
            DetectUrls = false;
            BorderStyle = BorderStyle.None;
            ScrollBars = RichTextBoxScrollBars.Vertical;
            BackColor = Theme.Panel;
            ForeColor = Theme.Muted;
            var menu = new ContextMenuStrip { ShowImageMargin = false };
            menu.Items.Add("Copy", null, (s, e) => Copy());
            menu.Items.Add("Select all", null, (s, e) => SelectAll());
            ContextMenuStrip = menu;
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            SetWindowTheme(Handle, "DarkMode_Explorer", null);
        }

        public bool AtEnd { get { return TextLength == 0 || GetPositionFromCharIndex(TextLength - 1).Y < ClientSize.Height; } }

        public void ToEnd() { SendMessage(Handle, 0x115, (IntPtr)7, IntPtr.Zero); } // WM_VSCROLL, to the bottom

        // A line with the same key as one of the last few, seen within 10 s, moves to the end with a count
        public void Add(string time, string text, Color color, string key = null, int count = 1)
        {
            bool follow = AtEnd;
            int from = SelectionStart, length = SelectionLength;
            var scroll = new Position();
            SendMessage(Handle, 0x4DD, IntPtr.Zero, ref scroll); // EM_GETSCROLLPOS
            SendMessage(Handle, 0xB, IntPtr.Zero, IntPtr.Zero);  // WM_SETREDRAW off
            ReadOnly = false;
            for (int i = lines.Count - 1; key != null && i >= 0 && i >= lines.Count - 5; i--)
            {
                if (lines[i].Key != key || DateTime.UtcNow - lines[i].Added > TimeSpan.FromSeconds(10)) continue;
                count += lines[i].Count;
                Remove(i, ref from, ref scroll);
                break;
            }
            string line = time + "  " + text + (count > 1 ? "  x" + count : "");
            Select(TextLength, 0);
            SelectionColor = color;
            SelectedText = (lines.Count > 0 ? "\n" : "") + line;
            lines.Add(new Line { Key = key, Count = count, Length = line.Length, Added = DateTime.UtcNow });
            while (lines.Count > Limit) Remove(0, ref from, ref scroll);
            ReadOnly = true;
            BackColor = Theme.Panel;
            if (follow && length == 0) Select(TextLength, 0);
            else Select(Math.Max(0, from), length);
            SendMessage(Handle, 0xB, (IntPtr)1, IntPtr.Zero);
            if (follow) ToEnd();
            else SendMessage(Handle, 0x4DE, IntPtr.Zero, ref scroll);
            Invalidate();
        }

        void Remove(int index, ref int from, ref Position scroll)
        {
            int start = 0;
            for (int i = 0; i < index; i++) start += lines[i].Length + 1;
            // With its line break: the one before it, or after it for the first line
            if (index > 0) start--;
            int size = Math.Min(lines[index].Length + 1, TextLength - start);
            int height = GetPositionFromCharIndex(start + size).Y - GetPositionFromCharIndex(start).Y;
            if (from > start) from -= size;
            if (GetPositionFromCharIndex(start).Y < 0) scroll.Y = Math.Max(0, scroll.Y - height);
            Select(start, size);
            SelectedText = "";
            lines.RemoveAt(index);
        }
    }
}
