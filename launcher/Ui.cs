using System;
using System.Drawing;
using System.Drawing.Drawing2D;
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

    class Switch : CheckBox
    {
        public float Factor = 1;

        public Switch(string text)
        {
            Text = text;
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer, true);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.Clear(Theme.Back);
            g.SmoothingMode = SmoothingMode.AntiAlias;
            float h = 18 * Factor, w = 34 * Factor, y = (Height - h) / 2, knob = h - 6 * Factor;
            using (var path = new GraphicsPath())
            {
                path.AddArc(1, y, h, h, 90, 180);
                path.AddArc(w - h, y, h, h, 270, 180);
                path.CloseFigure();
                using (var fill = new SolidBrush(Checked ? Theme.Text : Theme.Line)) g.FillPath(fill, path);
                if (Focused && ShowFocusCues) using (var pen = new Pen(Theme.Muted)) g.DrawPath(pen, path);
            }
            using (var dot = new SolidBrush(Checked ? Theme.Back : Theme.Muted))
                g.FillEllipse(dot, Checked ? w - knob - 3 * Factor : 1 + 3 * Factor, y + 3 * Factor, knob, knob);
            int left = (int)(w + 8 * Factor);
            TextRenderer.DrawText(g, Text, Font, new Rectangle(left, 0, Width - left, Height), Theme.Text,
                TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix);
        }
    }

    enum Light { Off, Green, Amber, Red }

    class StatusList : Control
    {
        public const int RowHeight = 30, Pad = 6;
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

        public void Set(int row, Light light, string value)
        {
            if (lights[row] == light && values[row] == value) return;
            lights[row] = light;
            values[row] = value;
            AccessibleDescription = string.Join(", ", Summary());
            Invalidate();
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
}
