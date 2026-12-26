// LOOTFENCE.exe — single-file Windows shell.
// Hidden node server + WebView2 window + tray + in-game overlay.
// No consoles, no installs: .NET Framework 4.x + WebView2 Runtime (both
// preinstalled on Windows 10/11). Falls back to the default browser --app
// mode if WebView2 is unavailable.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.WinForms;

static class Program {
  [STAThread]
  static int Main(string[] args) {
    bool noHud = Array.IndexOf(args, "--nohud") >= 0;
    string appDir = AppDomain.CurrentDomain.BaseDirectory;
    string stateDir = Path.Combine(
      Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
      "LOOTFENCE");
    Directory.CreateDirectory(stateDir);

    // single instance: focus the running window instead of starting a second server
    bool created;
    using (var mutex = new Mutex(true, @"Local\LOOTFENCE.SingleInstance", out created)) {
      if (!created) { FocusExisting(); return 0; }

      Application.EnableVisualStyles();
      Application.SetCompatibleTextRenderingDefault(false);

      var lf = new LootFence(appDir, stateDir, noHud);
      Application.Run(lf);
      return 0;
    }
  }

  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] static extern void SwitchToThisWindow(IntPtr hWnd, bool fUnknown);
  [DllImport("user32.dll")] static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  static void FocusExisting() {
    try {
      string dir = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "LOOTFENCE");
      IntPtr h = IntPtr.Zero;
      // exact handle — survives the window being hidden to tray (MainWindowHandle is 0 then)
      string hwndFile = Path.Combine(dir, "app.hwnd");
      if (File.Exists(hwndFile)) {
        long v; if (long.TryParse(File.ReadAllText(hwndFile).Trim(), out v)) h = new IntPtr(v);
      }
      if (h == IntPtr.Zero) {
        string pidFile = Path.Combine(dir, "app.pid");
        if (!File.Exists(pidFile)) return;
        var p = Process.GetProcessById(int.Parse(File.ReadAllText(pidFile).Trim()));
        if (p != null) h = p.MainWindowHandle;
      }
      if (h == IntPtr.Zero) return;
      ShowWindow(h, 5 /*SW_SHOW*/);                 // un-hide if tucked to tray
      if (IsIconic(h)) ShowWindow(h, 9 /*SW_RESTORE*/);
      // a process spawned in the background has no right to steal foreground —
      // a benign F24 key event grants it (nothing binds F24)
      keybd_event(0x87, 0, 0, UIntPtr.Zero);
      keybd_event(0x87, 0, 2 /*KEYEVENTF_KEYUP*/, UIntPtr.Zero);
      SwitchToThisWindow(h, true);
      SetForegroundWindow(h);
    } catch { }
  }
}

class LootFence : Form {
  const string URL = "http://localhost:7474";
  readonly string appDir, stateDir;
  readonly bool noHud;
  Process nodeProc, overlayProc;
  WebView2 web;
  NotifyIcon tray;
  bool quitting, webReady;
  readonly System.Windows.Forms.Timer healthTimer = new System.Windows.Forms.Timer();

  public LootFence(string appDir, string stateDir, bool noHud) {
    this.appDir = appDir; this.stateDir = stateDir; this.noHud = noHud;

    Text = "LOOTFENCE — ROB RUN Companion";
    Width = 1360; Height = 860;
    MinimumSize = new Size(980, 640);
    StartPosition = FormStartPosition.CenterScreen;
    BackColor = Color.FromArgb(7, 9, 13);

    string ico = Path.Combine(appDir, "overlay", "icon.ico");
    if (File.Exists(ico)) Icon = new Icon(ico);

    // tray
    var trayIco = Path.Combine(appDir, "overlay", "icon.ico");
    tray = new NotifyIcon {
      Text = "LOOTFENCE — ROB RUN Companion",
      Icon = File.Exists(trayIco) ? new Icon(trayIco) : SystemIcons.Application,
      Visible = true
    };
    tray.ContextMenuStrip = new ContextMenuStrip();
    tray.ContextMenuStrip.Items.Add("Open LOOTFENCE", null, (s, e) => ShowMain());
    tray.ContextMenuStrip.Items.Add("In-game overlay", null, (s, e) => ToggleOverlay());
    tray.ContextMenuStrip.Items.Add(new ToolStripSeparator());
    tray.ContextMenuStrip.Items.Add("Quit", null, (s, e) => Quit());
    tray.DoubleClick += (s, e) => ShowMain();

    // record pid for single-instance focus
    try { File.WriteAllText(Path.Combine(stateDir, "app.pid"), Process.GetCurrentProcess().Id.ToString()); } catch { }
    // and the exact window handle — MainWindowHandle goes to 0 when hidden to tray
    Shown += (s, e) => {
      try { File.WriteAllText(Path.Combine(stateDir, "app.hwnd"), Handle.ToInt64().ToString()); } catch { }
    };

    Load += (s, e) => StartAll();
    FormClosing += (s, e) => {
      if (!quitting) { e.Cancel = true; Hide(); }   // X hides to tray like the old app
    };
    healthTimer.Interval = 500;
    healthTimer.Tick += (s, e) => TryOpenWeb();
  }

  void ShowMain() { Show(); WindowState = FormWindowState.Normal; Activate(); }

  void StartAll() {
    EnsureServer();
    if (!noHud) StartOverlay();
    healthTimer.Start();
  }

  void EnsureServer() {
    if (ServerHealthy()) return;                     // already running (e.g. .bat instance)
    string node = Path.Combine(appDir, "runtime", "node.exe");
    if (!File.Exists(node)) node = "node";           // PATH fallback
    var psi = new ProcessStartInfo(node, "server.js") {
      WorkingDirectory = appDir,
      UseShellExecute = false,
      CreateNoWindow = true,
      WindowStyle = ProcessWindowStyle.Hidden
    };
    psi.EnvironmentVariables["LOOTFENCE_STATE"] = stateDir;
    nodeProc = Process.Start(psi);
    nodeProc.EnableRaisingEvents = true;
    nodeProc.Exited += (s, e) => { if (!quitting) { nodeProc = null; ThreadPool.QueueUserWorkItem(_ => { Thread.Sleep(3000); if (!quitting) EnsureServer(); }); } };
  }

  static bool ServerHealthy() {
    try {
      var req = (HttpWebRequest)WebRequest.Create(URL + "/api/health");
      req.Timeout = 1200;
      using (var res = (HttpWebResponse)req.GetResponse()) return res.StatusCode == HttpStatusCode.OK;
    } catch { return false; }
  }

  void TryOpenWeb() {
    if (webReady || !ServerHealthy()) return;
    webReady = true;
    healthTimer.Stop();
    OpenWebView();
  }

  async void OpenWebView() {
    web = new WebView2 { Dock = DockStyle.Fill };
    Controls.Add(web);
    try {
      await web.EnsureCoreWebView2Async();
      web.CoreWebView2.Settings.AreDevToolsEnabled = false;
      web.CoreWebView2.NewWindowRequested += (s, e) => {
        try { Process.Start(new ProcessStartInfo(e.Uri) { UseShellExecute = true }); } catch { }
        e.Handled = true;
      };
      web.Source = new Uri(URL);
    } catch {
      // no WebView2 runtime — fall back to the browser's --app mode (still chromeless)
      try { OpenBrowserApp(); } catch { }
      BeginInvoke(new Action(Close));
    }
  }

  static void OpenBrowserApp() {
    string browser = null;
    foreach (var p in new[] {
      Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Microsoft\Edge\Application\msedge.exe"),
      Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Microsoft\Edge\Application\msedge.exe"),
      Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Microsoft\Edge\Application\msedge.exe"),
      Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Google\Chrome\Application\chrome.exe"),
      Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Google\Chrome\Application\chrome.exe"),
      Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Google\Chrome\Application\chrome.exe") })
      if (File.Exists(p)) { browser = p; break; }
    if (browser != null) Process.Start(browser, "--app=" + URL + " --window-size=1360,860");
    else Process.Start(URL);
  }

  void StartOverlay() {
    if (overlayProc != null && !overlayProc.HasExited) return;
    string exe = Path.Combine(appDir, "overlay", "lootfence-overlay.exe");
    if (!File.Exists(exe)) return;
    overlayProc = Process.Start(new ProcessStartInfo(exe) { UseShellExecute = true, WorkingDirectory = appDir });
    overlayProc.EnableRaisingEvents = true;
  }

  void ToggleOverlay() {
    if (overlayProc != null && !overlayProc.HasExited) {
      try { overlayProc.Kill(); } catch { }
      overlayProc = null;
    } else StartOverlay();
  }

  void Quit() {
    quitting = true;
    healthTimer.Stop();
    try { if (overlayProc != null && !overlayProc.HasExited) overlayProc.Kill(); } catch { }
    try { if (nodeProc != null && !nodeProc.HasExited) nodeProc.Kill(); } catch { }
    try { File.Delete(Path.Combine(stateDir, "app.pid")); } catch { }
    try { File.Delete(Path.Combine(stateDir, "app.hwnd")); } catch { }
    tray.Visible = false;
    Application.Exit();
  }

  protected override void Dispose(bool disposing) {
    if (disposing) { tray.Dispose(); }
    base.Dispose(disposing);
  }
}
