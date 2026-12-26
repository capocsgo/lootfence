// LOOTFENCE HUD — native always-on-top, click-through, per-pixel-alpha overlay.
// Zero deps: polls http://localhost:7474/api/hud, draws with GDI+, no Electron, no WebView2.
//   lootfence-overlay.exe [--mode=timers] [--timer=<id>]
// F8 — toggle click-through (HUD vs draggable)   F9 — hide/show
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Net;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using System.IO;

static class Program {
  public static void Log(string m) {
    try {
      System.IO.File.AppendAllText(
        System.IO.Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "hud.log"),
        DateTime.Now.ToString("HH:mm:ss.fff ") + m + "\r\n");
    } catch { }
  }

  [STAThread]
  static int Main(string[] args) {
    AppDomain.CurrentDomain.UnhandledException += (s2,e2) => { Program.Log("CRASH: "+e2.ExceptionObject); };
    ServicePointManager.DefaultConnectionLimit = 8;
    string mode = "full", timerId = null;
    foreach (var a in args) {
      if (a.StartsWith("--mode=")) mode = a.Substring(7);
      else if (a.StartsWith("--timer=")) timerId = a.Substring(8);
    }
    Log("main enter");
    try { Application.Run(new Hud(mode, timerId)); } catch (Exception e) { Program.Log("FATAL: " + e); }
    Log("run returned");
    return 0;
  }

  class Hud : Form {
    const int GWL_EXSTYLE = -20;
    const int WS_EX_LAYERED = 0x80000, WS_EX_TRANSPARENT = 0x20, WS_EX_TOOLWINDOW = 0x80, WS_EX_NOACTIVATE = 0x8000000;
    const uint WM_HOTKEY = 0x312, ULW_ALPHA = 2;
    const byte AC_SRC_OVER = 0, AC_SRC_ALPHA = 1;

    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
    [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr h, int i, int v);
    [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr h, int id, uint mod, uint key);
    [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr h, int id);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern void SwitchToThisWindow(IntPtr h, bool f);
    [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
    [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
    [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr h, IntPtr dc);
    [DllImport("user32.dll")] static extern bool UpdateLayeredWindow(IntPtr h, IntPtr dstdc, ref POINT pos, ref SIZE size, IntPtr srcdc, ref POINT src, int key, ref BLENDFUNCTION bf, uint flags);
    [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
    [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
    [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr obj);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr obj);
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] struct SIZE { public int cx, cy; }
    [StructLayout(LayoutKind.Sequential)] struct BLENDFUNCTION { public byte BlendOp, BlendFlags, SourceConstantAlpha, AlphaFormat; }

    // ── data ──────────────────────────────────────────────────────────────
    const string API = "http://localhost:7474/api/hud";
    readonly JavaScriptSerializer js = new JavaScriptSerializer();
    readonly string mode, timerId;
    Dictionary<string, object> data; long lastFetch; bool fetching;
    bool clickThrough = true, manualPos = false;
    readonly NotifyIcon tray;
    readonly Timer pump = new Timer();
    Bitmap frame;

    // Bahnschrift ships with Win10+ — condensed, engineered for exactly this.
    static readonly string FACE = Array.Exists(FontFamily.Families, f => f.Name == "Bahnschrift SemiBold") ? "Bahnschrift SemiBold"
      : Array.Exists(FontFamily.Families, f => f.Name == "Bahnschrift") ? "Bahnschrift" : "Segoe UI";
    static Font F(float sz, FontStyle st) {
      try { return new Font(FACE, sz, st); } catch { }
      try { return new Font("Segoe UI", sz, st); } catch { }
      return new Font(FontFamily.GenericSansSerif, sz, st);
    }
    readonly Font fTiny = F(8.5f, FontStyle.Bold),
                fTag = F(8.5f, FontStyle.Bold),
                fBody = F(10.5f, FontStyle.Regular),
                fBodyB = F(10.5f, FontStyle.Bold),
                fClock = F(15f, FontStyle.Bold),
                fPill = F(10f, FontStyle.Bold),
                fPillT = F(13f, FontStyle.Bold),
                fBig = F(26f, FontStyle.Bold),
                fMid = F(15f, FontStyle.Bold);

    static readonly Dictionary<string, Color> KIND = new Dictionary<string, Color> {
      { "harvest", Color.FromArgb(93, 211, 158) }, { "cargo", Color.FromArgb(255, 196, 77) },
      { "cook", Color.FromArgb(176, 125, 255) }, { "custom", Color.FromArgb(77, 215, 232) },
      { "conflict", Color.FromArgb(77, 215, 232) },
      { "role", Color.FromArgb(232, 163, 61) } };
    static readonly Dictionary<string, Color> TAGC = new Dictionary<string, Color> {
      { "role", Color.FromArgb(77, 215, 232) }, { "state", Color.FromArgb(148, 158, 178) },
      { "item", Color.FromArgb(255, 196, 77) }, { "target", Color.FromArgb(120, 140, 200) },
      { "party", Color.FromArgb(176, 125, 255) }, { "run", Color.FromArgb(255, 59, 71) },
      { "shard", Color.FromArgb(96, 160, 255) }, { "net", Color.FromArgb(96, 160, 255) },
      { "status", Color.FromArgb(255, 152, 80) }, { "scan_hint", Color.FromArgb(93, 211, 158) } };

    static readonly Color CardTop = Color.FromArgb(214, 22, 25, 33),
                            CardBot = Color.FromArgb(214, 10, 12, 17),
                            Edge = Color.FromArgb(30, 255, 255, 255),
                            EdgeHi = Color.FromArgb(46, 255, 255, 255),
                            Txt = Color.FromArgb(240, 236, 243),
                            Dim = Color.FromArgb(140, 148, 158),
                            Faint = Color.FromArgb(84, 96, 108),
                            Sub = Color.FromArgb(195, 222, 227, 236),
                            Red = Color.FromArgb(255, 59, 71),
                            Green = Color.FromArgb(93, 211, 158),
                            Gold = Color.FromArgb(255, 196, 77);

    public Hud(string mode, string timerId) {
      this.mode = mode; this.timerId = timerId;
      FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; TopMost = true;
      StartPosition = FormStartPosition.Manual; Location = new Point(60, 60);
      SetStyle(ControlStyles.SupportsTransparentBackColor, true);
      BackColor = Color.Black;

      Icon trayIco = SystemIcons.Application;
      try { string p = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "icon.ico"); if (File.Exists(p)) trayIco = new Icon(p); } catch {}
      tray = new NotifyIcon {
        Icon = trayIco, Text = "LOOTFENCE HUD", Visible = true,
        ContextMenuStrip = new ContextMenuStrip()
      };
      tray.ContextMenuStrip.Items.Add("Click-through  (F8)", null, (s, e) => ToggleClick());
      tray.ContextMenuStrip.Items.Add("Hide / show  (F9)", null, (s, e) => { Visible = !Visible; });
      tray.ContextMenuStrip.Items.Add("App window  (F10)", null, (s, e) => ToggleApp());
      tray.ContextMenuStrip.Items.Add(new ToolStripSeparator());
      tray.ContextMenuStrip.Items.Add("Exit", null, (s, e) => Close());
      tray.DoubleClick += (s, e) => ToggleClick();

      Load += (s, e) => {
        int ex = GetWindowLong(Handle, GWL_EXSTYLE);
        SetWindowLong(Handle, GWL_EXSTYLE, ex | WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE);
        if (!RegisterHotKey(Handle, 1, 0, (uint)Keys.F8)) Program.Log("hotkey F8 failed — taken by another app");
        if (!RegisterHotKey(Handle, 2, 0, (uint)Keys.F9)) Program.Log("hotkey F9 failed — taken by another app");
        if (!RegisterHotKey(Handle, 3, 0, (uint)Keys.F10)) Program.Log("hotkey F10 failed — taken by another app");
        pump.Interval = 200; pump.Tick += Tick; pump.Start();
        Fetch(); Redraw();
      };
    }

    string hudNote; long noteUntil;
    void Note(string s) { hudNote = s; noteUntil = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + 2600; }
    // F10 — toggle the already-running app window: visible → hide, hidden → show.
    // Never launches anything — if the app isn't up, there is nothing to show.
    static IntPtr AppHwnd() {
      try {
        string f = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "LOOTFENCE", "app.hwnd");
        if (File.Exists(f)) { long v; if (long.TryParse(File.ReadAllText(f).Trim(), out v)) return new IntPtr(v); }
      } catch { }
      return IntPtr.Zero;
    }
    IntPtr prevFg = IntPtr.Zero; // window that had focus before we showed the app
    static void GrantForeground() { // benign F24 grants a background app foreground rights
      keybd_event(0x87, 0, 0, UIntPtr.Zero);
      keybd_event(0x87, 0, 2 /*KEYEVENTF_KEYUP*/, UIntPtr.Zero);
    }
    void ToggleApp() {
      IntPtr h = AppHwnd();
      if (h != IntPtr.Zero && !IsWindow(h)) h = IntPtr.Zero; // stale — app quit, hwnd file outlives it
      if (h == IntPtr.Zero) { Note("APP NOT RUNNING"); return; }
      if (IsWindowVisible(h)) {
        ShowWindow(h, 0 /*SW_HIDE*/);
        if (prevFg != IntPtr.Zero && IsWindow(prevFg)) { // hand focus straight back to the game
          GrantForeground();
          SetForegroundWindow(prevFg);
        }
        prevFg = IntPtr.Zero;
        Note("LOOTFENCE HIDDEN");
        return;
      }
      prevFg = GetForegroundWindow(); // remember the game so hiding can refocus it
      if (prevFg == h) prevFg = IntPtr.Zero;
      ShowWindow(h, 5 /*SW_SHOW*/);
      if (IsIconic(h)) ShowWindow(h, 9 /*SW_RESTORE*/);
      GrantForeground();
      SwitchToThisWindow(h, true);
      SetForegroundWindow(h);
      Note("LOOTFENCE SHOWN");
    }
    void ToggleClick() {
      clickThrough = !clickThrough;
      if (clickThrough) manualPos = false; // re-anchoring to the right edge resumes
      int ex = GetWindowLong(Handle, GWL_EXSTYLE);
      SetWindowLong(Handle, GWL_EXSTYLE, clickThrough ? (ex | WS_EX_TRANSPARENT) : (ex & ~WS_EX_TRANSPARENT));
      Note(clickThrough ? "CLICK-THROUGH ON — clicks pass to the game"
                        : "CLICK-THROUGH OFF — drag the card anywhere, F8 to lock back");
    }

    async void Tick(object s, EventArgs e) {
      try {
        if (DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - lastFetch > 900) await Fetch();
        Redraw();
      } catch (Exception ex) { Program.Log("TICK: " + ex); }
    }
    async Task Fetch() {
      if (fetching) return;
      fetching = true; lastFetch = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
      try {
        var req = (HttpWebRequest)WebRequest.Create(API);
        req.Timeout = 1500;
        using (var resp = await req.GetResponseAsync())
        using (var sr = new System.IO.StreamReader(resp.GetResponseStream()))
          data = js.Deserialize<Dictionary<string, object>>(sr.ReadToEnd());
      } catch { }
      fetching = false;
    }

    // ── helpers ───────────────────────────────────────────────────────────
    static string Clock(long ms) {
      if (ms <= 0) return "0:00";
      var t = TimeSpan.FromMilliseconds(ms);
      return t.TotalHours >= 1
        ? string.Format("{0}:{1:00}:{2:00}", (int)t.TotalHours, t.Minutes, t.Seconds)
        : string.Format("{0}:{1:00}", t.Minutes, t.Seconds);
    }
    static string Ts(long t) { return new DateTime(1970, 1, 1).AddMilliseconds(t).ToLocalTime().ToString("HH:mm"); }
    static string Str(object o) { return o == null ? "" : o.ToString(); }
    static string Trunc(string s, int n) { return s.Length <= n ? s : s.Substring(0, n - 1) + "…"; }
    static long Num(object o) {
      if (o is double) return (long)(double)o;
      if (o is decimal) return (long)(decimal)o;
      if (o is int) return (int)o;
      long v; return o != null && long.TryParse(o.ToString(), out v) ? v : 0;
    }
    static object[] Arr(object o) {
      if (o is object[]) return (object[])o;
      var l = o as System.Collections.ArrayList;
      return l == null ? new object[0] : l.ToArray();
    }
    static string TagOf(string type) {
      switch (type) {
        case "role": return "ROLE"; case "state": return "STATE"; case "item": return "LOOT";
        case "target": return "USE"; case "party": return "CREW"; case "run": return "RUN";
        case "shard": return "NODE"; case "net": return "NET"; case "status": return "SVR";
        case "scan_hint": return "SCAN"; default: return "·";
      }
    }
    static Color TagColor(string type) {
      Color c; return TAGC.TryGetValue(type ?? "", out c) ? c : Dim;
    }
    static GraphicsPath Round(float x, float y, float w, float h, float r) {
      var p = new GraphicsPath();
      p.AddArc(x, y, r * 2, r * 2, 180, 90); p.AddArc(x + w - r * 2, y, r * 2, r * 2, 270, 90);
      p.AddArc(x + w - r * 2, y + h - r * 2, r * 2, r * 2, 0, 90); p.AddArc(x, y + h - r * 2, r * 2, r * 2, 90, 90);
      p.CloseFigure(); return p;
    }
    static void Glass(Graphics g, float x, float y, float w, float h, float r, Color accent) {
      using (var path = Round(x, y, w, h, r)) {
        using (var b = new LinearGradientBrush(new RectangleF(x, y, w, h), CardTop, CardBot, 90f)) g.FillPath(b, path);
        using (var p = new Pen(Edge)) g.DrawPath(p, path);
      }
      // bright top hairline — glass edge
      using (var p = new Pen(EdgeHi, 1)) g.DrawLine(p, x + r, y + 0.5f, x + w - r, y + 0.5f);
      // left accent
      using (var path = Round(x, y, w, h, r)) {
        g.SetClip(path);
        using (var b = new SolidBrush(accent)) g.FillRectangle(b, x, y + r * 0.6f, 3, h - r * 1.2f);
        g.ResetClip();
      }
    }
    static void Pill(Graphics g, float x, float y, string text, Font f, Color c, StringFormat sf) {
      var sz = g.MeasureString(text, f, 999, sf);
      using (var path = Round(x, y, sz.Width + 12, 15, 7.5f)) {
        using (var b = new SolidBrush(Color.FromArgb(38, c))) g.FillPath(b, path);
        using (var p = new Pen(Color.FromArgb(90, c))) g.DrawPath(p, path);
      }
      using (var b = new SolidBrush(c)) g.DrawString(text, f, b, x + 6, y + 2, sf);
    }
    // rank pill — double chevron insignia + name so it never reads as a role
    static void RankPill(Graphics g, float x, float y, string text, Font f, Color c, StringFormat sf) {
      var sz = g.MeasureString(text, f, 999, sf);
      using (var path = Round(x, y, sz.Width + 30, 15, 7.5f)) {
        using (var b = new SolidBrush(Color.FromArgb(46, c))) g.FillPath(b, path);
        using (var p = new Pen(Color.FromArgb(150, c))) g.DrawPath(p, path);
      }
      using (var p = new Pen(c, 1.5f) { StartCap = LineCap.Round, EndCap = LineCap.Round }) {
        float cx = x + 11;
        g.DrawLines(p, new[] { new PointF(cx - 3.5f, y + 8.5f), new PointF(cx, y + 5), new PointF(cx + 3.5f, y + 8.5f) });
        g.DrawLines(p, new[] { new PointF(cx - 3.5f, y + 11.5f), new PointF(cx, y + 8), new PointF(cx + 3.5f, y + 11.5f) });
      }
      using (var b = new SolidBrush(c)) g.DrawString(text, f, b, x + 21, y + 2, sf);
    }

    // ── layout + paint ────────────────────────────────────────────────────
    void Redraw() {
      try { RedrawInner(); } catch (Exception ex) { Program.Log("DRAW: " + ex); }
    }
    void RedrawInner() {
      if (!IsHandleCreated || !Visible) return;
      var lines = data == null ? new object[0] : Arr(data.ContainsKey("lines") ? data["lines"] : null);
      var tmrs = data == null ? new object[0] : Arr(data.ContainsKey("timers") ? data["timers"] : null);
      if (timerId != null) tmrs = Array.FindAll(tmrs, t => Str(((Dictionary<string, object>)t)["id"]) == timerId);
      bool timersOnly = mode == "timers" || timerId != null;
      bool single = timerId != null && tmrs.Length == 1;
      bool proLock = data != null && data.ContainsKey("upgrade") && data["upgrade"] is bool && (bool)data["upgrade"];
      var lastRun = data != null && data.ContainsKey("lastRun") ? data["lastRun"] as Dictionary<string, object> : null;
      var xpDat = data != null && data.ContainsKey("xp") ? data["xp"] as Dictionary<string, object> : null;
      var st = data != null && data.ContainsKey("stats") ? data["stats"] as Dictionary<string, object> : null;
      var rmD = data != null && data.ContainsKey("roleMs") ? data["roleMs"] as Dictionary<string, object> : null;
      bool actRun = data != null && data["active"] is bool && (bool)data["active"];
      long roleSnc = data != null && data.ContainsKey("roleSince") ? Num(data["roleSince"]) : 0;
      long hotMs = rmD != null && rmD.ContainsKey("robber") ? Num(rmD["robber"]) : 0;
      if (actRun && Str(data["role"]) == "robber" && roleSnc > 0)
        hotMs += DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - roleSnc;
      bool showHot = actRun && hotMs > 15000;
      var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
      var sf = new StringFormat { FormatFlags = StringFormatFlags.MeasureTrailingSpaces | StringFormatFlags.NoWrap };
      var sfr = new StringFormat { FormatFlags = StringFormatFlags.MeasureTrailingSpaces | StringFormatFlags.NoWrap, Alignment = StringAlignment.Far };
      const int PH = 40, PGAP = 7; // timer pill height / gap

      // ── measure ─────────────────────────────────────────────────────────
      int w = 340, h = 4, ch = 0;
      var pillW = new List<int>(); int rows = tmrs.Length > 0 ? 1 : 0;
      using (var m = new Bitmap(8, 8)) using (var g = Graphics.FromImage(m)) {
        if (!timersOnly) {
          foreach (var o in lines) {
            var t = (Dictionary<string, object>)o;
            w = Math.Max(w, 116 + (int)g.MeasureString(Trunc(Str(t["text"]), 58), fBody, 999, sf).Width + 46);
          }
          w = Math.Min(w, 620); // hard cap — one garbage log line must never stretch the card across the screen
          // does the intel line have anything to say?
          var shX = data != null && data.ContainsKey("shard") ? data["shard"] as Dictionary<string, object> : null;
          var tdX = st != null && st.ContainsKey("today") ? st["today"] as Dictionary<string, object> : null;
          bool ctxAny = shX != null || (data != null && Num(data["players"]) > 0) || (tdX != null && Num(tdX["runs"]) > 0);
          // card height = head zone (68) + footer (20) + whatever sections are on
          ch = proLock ? 116
             : 88 + (xpDat != null ? 24 : 0) + (showHot ? 20 : 0) + (ctxAny ? 18 : 0)
             + (lastRun != null ? 18 : 0) + (lines.Length > 0 ? 16 + lines.Length * 21 : 0);
          h += ch + (tmrs.Length > 0 ? 8 : 0);
        }
        if (single) { w = Math.Max(w, 420); h += 118; }
        else {
          int px = 0;
          foreach (var o in tmrs) {
            var t = (Dictionary<string, object>)o;
            int pw = 38 + (int)g.MeasureString(Str(t["label"]).ToUpper(), fPill, 999, sf).Width
                        + (int)g.MeasureString("0:00:00", fPillT, 999, sf).Width;
            pillW.Add(pw);
            if (px > 0 && px + pw > w - 8) { rows++; px = 0; }
            px += pw + PGAP;
          }
          if (tmrs.Length > 0) h += rows * PH + (rows - 1) * PGAP;
        }
      }
      h += 8;

      // right-edge anchor, ~100px below the top of the work area — unless the user dragged it
      if (!manualPos) {
        var wa = Screen.PrimaryScreen.WorkingArea;
        int nl = wa.Right - w - 24, nt = wa.Top + 100;
        if (Left != nl || Top != nt) { Left = nl; Top = nt; }
      }

      // ── paint ───────────────────────────────────────────────────────────
      frame = new Bitmap(w, h, System.Drawing.Imaging.PixelFormat.Format32bppArgb);
      using (var g = Graphics.FromImage(frame)) {
        g.SmoothingMode = SmoothingMode.AntiAlias;
        // AntiAlias, NOT ClearType — ClearType fringes rainbow atop transparent surfaces
        g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAlias;
        int y = 4;

        if (!timersOnly) {
          bool live = data != null && data["live"] is bool && (bool)data["live"];
          bool act = data != null && data["active"] is bool && (bool)data["active"];
          string roleNow = data == null ? "" : Str(data.ContainsKey("role") ? data["role"] : null);
          Color roleC = roleNow == "robber" ? Red : roleNow == "cop" ? Color.FromArgb(96, 160, 255)
                      : roleNow == "citizen" ? Green : Color.FromArgb(96, 160, 255);
          Glass(g, 4, y, w - 8, ch, 12, live ? Color.FromArgb(120, roleC) : Color.FromArgb(90, Faint));

          if (proLock) {
            using (var b = new SolidBrush(Sub)) g.DrawString("L O O T F E N C E", fTiny, b, 18, y + 10, sf);
            Pill(g, w - 62, y + 8, "PRO", fTag, Gold, sf);
            using (var b = new SolidBrush(Gold)) g.DrawString("In-game HUD is a PRO feature", fMid, b, 18, y + 34, sf);
            using (var b = new SolidBrush(Dim)) g.DrawString("Activate a key or start the trial —", fBody, b, 18, y + 64, sf);
            using (var b = new SolidBrush(Dim)) g.DrawString("app → sidebar → GET PRO", fBody, b, 18, y + 84, sf);
          } else {
            // header
            using (var b = new SolidBrush(Sub)) g.DrawString("L O O T F E N C E", fTiny, b, 18, y + 9, sf);
            using (var b = new SolidBrush(live ? Green : Dim)) { g.FillEllipse(b, w - 24, y + 10, 8, 8);
              if (live) { using (var p = new Pen(Color.FromArgb(60, Green))) g.DrawEllipse(p, w - 27, y + 7, 14, 14); } }
            // survival donut — owns the top-right corner beside the live dot
            if (st != null && st["rate"] != null) {
              long rt = Num(st["rate"]);
              Color rc = rt >= 50 ? Green : Red;
              float dx = w - 62, dy = y + 8;
              using (var b = new SolidBrush(Color.FromArgb(42, 255, 255, 255))) g.FillEllipse(b, dx, dy, 18, 18);
              if (rt > 0) using (var b = new SolidBrush(rc)) g.FillPie(b, dx, dy, 18, 18, -90, rt * 3.6f);
              using (var b = new SolidBrush(Color.FromArgb(238, 18, 20, 27))) g.FillEllipse(b, dx + 4, dy + 4, 10, 10);
              string rtTxt = rt + "%";
              using (var b = new SolidBrush(rc)) g.DrawString(rtTxt, fTag, b, dx - 6 - g.MeasureString(rtTxt, fTag, 999, sf).Width, y + 11, sf);
            }

            // clock + role
            string clock = act ? Clock(now - Num(data["startedAt"])) : "--:--";
            string role = roleNow;
            role = role.Length == 0 ? "" : char.ToUpper(role[0]) + role.Substring(1);
            using (var b = new SolidBrush(Txt)) g.DrawString(clock, fClock, b, 17, y + 24, sf);
            float px = 17 + g.MeasureString(clock, fClock, 999, sf).Width + 10;
            if (role.Length > 0) {
              // "COP 0:14" — role + time in role, the tag the user asked for
              string roleLbl = role.ToUpper();
              long rSince = data == null || !data.ContainsKey("roleSince") ? 0 : Num(data["roleSince"]);
              if (rSince > 0 && live) roleLbl += " " + Clock(now - rSince);
              Pill(g, px, y + 27, roleLbl, fTag, act ? roleC : Green, sf);
              px += g.MeasureString(roleLbl, fTag, 999, sf).Width + 18;
            }
            // rank — lifetime street cred, straight from xp.json
            var xpD = xpDat;
            if (xpD != null && Str(xpD["rank"]).Length > 0) {
              RankPill(g, px, y + 27, Str(xpD["rank"]).ToUpper(), fTag, Gold, sf);
              px += g.MeasureString(Str(xpD["rank"]).ToUpper(), fTag, 999, sf).Width + 36; // RankPill is text+30 wide + gap
            }
            // survival record — runs, rate, streak (more useful than loot/item counts)
            string statTxt = "";
            if (st != null && Num(st["runs"]) > 0) {
              statTxt = Num(st["runs"]) + " runs · " + (st["rate"] == null ? "—" : Num(st["rate"]) + "%") + " survived";
              if (Num(st["streak"]) > 1) statTxt += " · " + Num(st["streak"]) + " streak";
            }
            string sub = act
              ? (statTxt.Length > 0 ? statTxt : "fresh record — no runs yet")
              : (data == null ? "connecting…" : ("roaming" + (Str(data["held"]).Length > 0 ? " · holding " + Str(data["held"]) : "")
                  + (statTxt.Length > 0 ? "  ·  " + statTxt : "")));
            using (var b = new SolidBrush(Sub)) g.DrawString(Trunc(sub, 58), fBody, b, 17, y + 48, sf);
            int cy = y + 68;

            // hot/clean split — red fill = time carrying heat, rest is clean
            if (showHot) {
              long totMs = Math.Max(1, now - Num(data["startedAt"]));
              float hf = Math.Min(1f, (float)hotMs / totMs);
              string hotT = "HOT " + Clock(hotMs), clT = "CLEAN " + Clock(Math.Max(0, totMs - hotMs));
              using (var b = new SolidBrush(Color.FromArgb(210, Red))) g.DrawString(hotT, fTag, b, 17, cy - 4, sf);
              using (var b = new SolidBrush(Color.FromArgb(160, Dim)))
                g.DrawString(clT, fTag, b, w - 17 - g.MeasureString(clT, fTag, 999, sf).Width, cy - 4, sf);
              using (var path = Round(17, cy + 9, w - 34, 5, 2.5f))
                using (var b = new SolidBrush(Color.FromArgb(40, 255, 255, 255))) g.FillPath(b, path);
              using (var path = Round(17, cy + 9, Math.Max(4, (w - 34) * hf), 5, 2.5f))
                using (var b = new SolidBrush(Color.FromArgb(220, Red))) g.FillPath(b, path);
              cy += 20;
            }

            // rank progress — XP bar + count toward next rank
            if (xpD != null) {
              long xpV = Num(xpD["xp"]), xpBase = Num(xpD["base"]), xpNext = Num(xpD["nextAt"]);
              float frac = xpNext > xpBase ? Math.Max(0f, Math.Min(1f, (float)(xpV - xpBase) / (xpNext - xpBase))) : 1f;
              using (var b = new SolidBrush(Color.FromArgb(200, Gold)))
                g.DrawString(xpNext > 0 ? xpV + "/" + xpNext + " XP" : xpV + " XP · MAX", fTag, b, 17, cy - 4, sf);
              using (var path = Round(17, cy + 9, w - 34, 5, 2.5f))
                using (var b = new SolidBrush(Color.FromArgb(40, 255, 255, 255))) g.FillPath(b, path);
              if (frac > 0) using (var path = Round(17, cy + 9, Math.Max(4, (w - 34) * frac), 5, 2.5f))
                using (var b = new SolidBrush(Color.FromArgb(230, Gold))) g.FillPath(b, path);
              cy += 24;
            }

            // street intel — shard · players online
            var ctx = new List<string>();
            var sh = data == null || !data.ContainsKey("shard") ? null : data["shard"] as Dictionary<string, object>;
            if (sh != null) ctx.Add(Str(sh["region"]) + " " + Str(sh["kind"]) + "-" + Str(sh["index"]));
            long pl = data == null || !data.ContainsKey("players") ? 0 : Num(data["players"]);
            if (pl > 0) ctx.Add(pl.ToString("n0") + " in city");
            var td = st != null && st.ContainsKey("today") ? st["today"] as Dictionary<string, object> : null;
            if (td != null && Num(td["runs"]) > 0)
              ctx.Add(Num(td["runs"]) + " run" + (Num(td["runs"]) == 1 ? "" : "s") + " today · " + Clock(Num(td["sec"]) * 1000));
            if (ctx.Count > 0) {
              using (var b = new SolidBrush(Sub)) g.DrawString(Trunc(string.Join("   ·   ", ctx), 72), fTag, b, 17, cy + 2, sf);
              cy += 18;
            }

            // last run strip — outcome-colored debrief line
            if (lastRun != null) {
              string oc = Str(lastRun["outcome"]);
              string ocName; Color ocC;
              switch (oc) {
                case "escaped": ocName = "ESCAPED"; ocC = Green; break;
                case "arrested": ocName = "BUSTED"; ocC = Red; break;
                case "wiped": ocName = "WIPED"; ocC = Red; break;
                case "downed": ocName = "DOWNED"; ocC = Red; break;
                case "left the bay": ocName = "LEFT THE BAY"; ocC = Color.FromArgb(56, 225, 255); break;
                default: ocName = oc.ToUpper(); ocC = Dim; break;
              }
              string lr = "LAST " + ocName + " · " + Clock(Num(lastRun["duration"]) * 1000)
                        + " · " + Num(lastRun["loot"]) + " LOOT · +" + Num(lastRun["xpGain"]) + "XP";
              if (Num(lastRun["streak"]) > 1) lr += " ×" + Num(lastRun["streak"]);
              using (var b = new SolidBrush(ocC)) g.DrawString(lr, fTag, b, 17, cy + 2, sf);
              cy += 18;
            }

            // notifications — the few events that matter, latest on top
            int ly = cy + 8;
            if (lines.Length > 0) {
              using (var p = new Pen(Color.FromArgb(18, 255, 255, 255))) g.DrawLine(p, 16, ly, w - 20, ly);
              ly += 8;
              foreach (var o in lines) {
                var t = (Dictionary<string, object>)o;
                string ty = Str(t["type"]);
                bool fresh = now - Num(t["t"]) < 4000; // just happened — glow for a few seconds
                if (fresh) using (var path = Round(12, ly - 2, w - 28, 20, 6))
                  using (var b = new SolidBrush(Color.FromArgb(26, TagColor(ty)))) g.FillPath(b, path);
                using (var b = new SolidBrush(TagColor(ty))) g.DrawString(TagOf(ty), fTag, b, 17, ly + 3, sf);
                using (var b = new SolidBrush(fresh ? Txt : Color.FromArgb(225, Txt))) g.DrawString(Trunc(Str(t["text"]), 58), fBody, b, 58, ly, sf);
                using (var b = new SolidBrush(Sub)) g.DrawString(Ts(Num(t["t"])), fTag, b, w - 22, ly + 3, sfr);
                ly += 21;
              }
            }
            // footer — transient action note, else the hotkey legend
            if (hudNote != null && now < noteUntil)
              using (var b = new SolidBrush(Gold)) g.DrawString(hudNote, fTag, b, 17, y + ch - 16, sf);
            else
              using (var b = new SolidBrush(Sub))
                g.DrawString("F8 click-through   ·   F9 hide   ·   F10 open app", fTag, b, 17, y + ch - 16, sf);
          }
          y += ch + 8;
        }

        // ── timers: one pill per process, kind-colored, row-wrapped ────────
        int pxi = 0, px2 = 4;
        foreach (var o in tmrs) {
          var t = (Dictionary<string, object>)o;
          string kind = Str(t["kind"]), label = Str(t["label"]);
          long left = Num(t["endsAt"]) - now, total = Math.Max(1, Num(t["endsAt"]) - Num(t["createdAt"]));
          double frac = Math.Max(0, Math.Min(1, 1.0 - (double)left / total));
          Color kc = KIND.ContainsKey(kind) ? KIND[kind] : Color.FromArgb(120, 140, 180);
          bool urgent = left < 60000 && left > 0;
          int pulse = urgent ? (int)(140 + 90 * Math.Sin(now / 180.0)) : 200;

          if (single) {
            Glass(g, 4, y, w - 8, 118, 12, urgent ? Color.FromArgb(pulse, Red) : Color.FromArgb(120, kc));
            using (var b = new SolidBrush(Color.FromArgb(200, kc))) g.DrawString(label.ToUpper(), fTag, b, 18, y + 12, sf);
            using (var b = new SolidBrush(left <= 0 ? Dim : (urgent ? Red : Txt)))
              g.DrawString(left <= 0 ? "DONE" : Clock(left), fBig, b, 16, y + 36, sf);
            int bx = 18, bw = w - 36, by = y + 96;
            using (var path = Round(bx, by, bw, 4, 2)) using (var b = new SolidBrush(Color.FromArgb(40, 255, 255, 255))) g.FillPath(b, path);
            if (frac > 0) using (var path = Round(bx, by, Math.Max(4, bw * (float)frac), 4, 2))
              using (var b = new SolidBrush(Color.FromArgb(200, kc))) g.FillPath(b, path);
            y += 118;
            continue;
          }

          int pw = pillW[pxi++];
          if (px2 > 4 && px2 + pw > w - 8) { px2 = 4; y += PH + PGAP; }
          bool up = t.ContainsKey("up") && t["up"] is bool && (bool)t["up"];
          if (up) left = now - Num(t["createdAt"]); // status clock counts up
          bool done = !up && left <= 0;
          Color pc = done ? Gold : (urgent ? Red : kc);
          // same glass card as the main panel — gradient body, hairline,
          // 3px left accent in the kind color — so pills read as one system
          Color accent = Color.FromArgb(done ? 200 : (urgent ? pulse : 150), pc);
          Glass(g, px2, y, pw, PH - 2, 9, accent);
          using (var b = new SolidBrush(pc)) g.FillEllipse(b, px2 + 11, y + 12, 8, 8);
          using (var b = new SolidBrush(Color.FromArgb(235, pc))) g.DrawString(label.ToUpper(), fPill, b, px2 + 24, y + 8, sf);
          using (var b = new SolidBrush(done ? Gold : Txt))
            g.DrawString(done ? "DONE" : Clock(Math.Max(0, left)), fPillT, b, px2 + pw - 9, y + 5, sfr);
          // slim progress strip along the pill's bottom edge — fills as time
          // runs out, stopwatches stay full
          using (var path = Round(px2, y, pw, PH - 2, 9)) {
            g.SetClip(path);
            float bx = px2 + 5, bw = pw - 10, by = y + PH - 8;
            using (var b = new SolidBrush(Color.FromArgb(36, 255, 255, 255))) g.FillRectangle(b, bx, by, bw, 3);
            double fill = up ? 1.0 : frac;
            if (fill > 0) using (var b = new SolidBrush(Color.FromArgb(200, pc))) g.FillRectangle(b, bx, by, Math.Max(3, bw * (float)fill), 3);
            g.ResetClip();
          }
          px2 += pw + PGAP;
        }
      }
      Push();
    }

    // premultiply alpha, then UpdateLayeredWindow — true per-pixel transparency
    void Push() {
      try { PushInner(); } catch (Exception ex) { Program.Log("PUSH: " + ex); }
    }
    void PushInner() {
      var bmp = frame; if (bmp == null) return;
      var rect = new Rectangle(0, 0, bmp.Width, bmp.Height);
      var bd = bmp.LockBits(rect, System.Drawing.Imaging.ImageLockMode.ReadWrite, bmp.PixelFormat);
      int bytes = Math.Abs(bd.Stride) * bmp.Height;
      var px = new byte[bytes];
      Marshal.Copy(bd.Scan0, px, 0, bytes);
      for (int i = 0; i < bytes; i += 4) {
        int a = px[i + 3];
        px[i] = (byte)(px[i] * a / 255); px[i + 1] = (byte)(px[i + 1] * a / 255); px[i + 2] = (byte)(px[i + 2] * a / 255);
      }
      Marshal.Copy(px, 0, bd.Scan0, bytes);
      bmp.UnlockBits(bd);

      IntPtr screen = GetDC(IntPtr.Zero), mem = CreateCompatibleDC(screen);
      IntPtr hbmp = bmp.GetHbitmap(Color.FromArgb(0)), old = SelectObject(mem, hbmp);
      POINT pos = new POINT { X = Left, Y = Top }, src = new POINT();
      SIZE sz = new SIZE { cx = bmp.Width, cy = bmp.Height };
      BLENDFUNCTION bf = new BLENDFUNCTION { BlendOp = AC_SRC_OVER, SourceConstantAlpha = 255, AlphaFormat = AC_SRC_ALPHA };
      bool ok = UpdateLayeredWindow(Handle, screen, ref pos, ref sz, mem, ref src, 0, ref bf, ULW_ALPHA);
      if (!ok) Program.Log("ULW failed");
      SelectObject(mem, old); DeleteObject(hbmp); DeleteDC(mem); ReleaseDC(IntPtr.Zero, screen);
      frame = null; bmp.Dispose();
    }

    protected override void WndProc(ref Message m) {
      if (m.Msg == WM_HOTKEY) {
        if (m.WParam.ToInt32() == 1) ToggleClick();
        if (m.WParam.ToInt32() == 2) Visible = !Visible;
        if (m.WParam.ToInt32() == 3) ToggleApp();
      } else if (m.Msg == 0x84 && !clickThrough) { // WM_NCHITTEST — whole surface drags
        base.WndProc(ref m);
        if (m.Result.ToInt32() == 1) m.Result = new IntPtr(2);
        return;
      } else if (m.Msg == 0x3 && !clickThrough) { // WM_MOVE — user dragged it, keep their spot
        manualPos = true;
      }
      base.WndProc(ref m);
    }
    protected override void OnFormClosed(FormClosedEventArgs e) {
      UnregisterHotKey(Handle, 1); UnregisterHotKey(Handle, 2); UnregisterHotKey(Handle, 3);
      pump.Stop(); tray.Visible = false; tray.Dispose();
      base.OnFormClosed(e);
    }
  }
}
