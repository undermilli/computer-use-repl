using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace WinCuaGuardian
{
    internal static class Native
    {
        public const int WS_EX_TOPMOST = 0x00000008;
        public const int WS_EX_TRANSPARENT = 0x00000020;
        public const int WS_EX_TOOLWINDOW = 0x00000080;
        public const int WS_EX_LAYERED = 0x00080000;
        public const int WS_EX_NOACTIVATE = 0x08000000;

        public const int SW_SHOWNOACTIVATE = 4;
        public const int SW_HIDE = 0;

        public const int WH_KEYBOARD_LL = 13;
        public const int WM_KEYDOWN = 0x0100;
        public const int WM_SYSKEYDOWN = 0x0104;
        public const int VK_ESCAPE = 0x1B;
        public const uint LLKHF_INJECTED = 0x00000010;

        public const byte AC_SRC_OVER = 0x00;
        public const byte AC_SRC_ALPHA = 0x01;
        public const int ULW_ALPHA = 0x00000002;

        public static readonly IntPtr HWND_TOP = IntPtr.Zero;
        public static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
        public const uint GW_HWNDPREV = 3;
        public const uint SWP_NOACTIVATE = 0x0010;
        public const uint SWP_NOSIZE = 0x0001;
        public const uint SWP_NOMOVE = 0x0002;
        public const uint SWP_NOZORDER = 0x0004;
        public const uint SWP_SHOWWINDOW = 0x0040;

        public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [StructLayout(LayoutKind.Sequential)]
        public struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        public delegate IntPtr LowLevelKeyboardProc(int nCode, IntPtr wParam, IntPtr lParam);

        [StructLayout(LayoutKind.Sequential)]
        public struct POINT
        {
            public int x;
            public int y;
            public POINT(int x, int y) { this.x = x; this.y = y; }
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct SIZE
        {
            public int cx;
            public int cy;
            public SIZE(int cx, int cy) { this.cx = cx; this.cy = cy; }
        }

        [StructLayout(LayoutKind.Sequential, Pack = 1)]
        public struct BLENDFUNCTION
        {
            public byte BlendOp;
            public byte BlendFlags;
            public byte SourceConstantAlpha;
            public byte AlphaFormat;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct KBDLLHOOKSTRUCT
        {
            public uint vkCode;
            public uint scanCode;
            public uint flags;
            public uint time;
            public UIntPtr dwExtraInfo;
        }

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);

        [DllImport("shcore.dll")]
        public static extern int SetProcessDpiAwareness(int value);

        [DllImport("user32.dll")]
        public static extern bool SetProcessDPIAware();

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool UpdateLayeredWindow(IntPtr hwnd, IntPtr hdcDst, ref POINT pptDst, ref SIZE psize, IntPtr hdcSrc, ref POINT pptSrc, int crKey, ref BLENDFUNCTION pblend, int dwFlags);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern IntPtr GetDC(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);

        [DllImport("gdi32.dll", SetLastError = true)]
        public static extern IntPtr CreateCompatibleDC(IntPtr hDC);

        [DllImport("gdi32.dll", SetLastError = true)]
        public static extern bool DeleteDC(IntPtr hdc);

        [DllImport("gdi32.dll")]
        public static extern IntPtr SelectObject(IntPtr hDC, IntPtr hObject);

        [DllImport("gdi32.dll", SetLastError = true)]
        public static extern bool DeleteObject(IntPtr hObject);

        [DllImport("user32.dll")]
        public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

        [DllImport("user32.dll")]
        public static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);

        [DllImport("user32.dll")]
        public static extern bool IsWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll")]
        public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern IntPtr SetWindowsHookEx(int idHook, LowLevelKeyboardProc lpfn, IntPtr hMod, uint dwThreadId);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool UnhookWindowsHookEx(IntPtr hhk);

        [DllImport("user32.dll")]
        public static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern IntPtr GetModuleHandle(string lpModuleName);

        public static void ApplyPerPixelBitmap(Form form, Bitmap bitmap, int left, int top)
        {
            if (!form.IsHandleCreated) form.CreateControl();
            IntPtr screenDc = GetDC(IntPtr.Zero);
            IntPtr memDc = CreateCompatibleDC(screenDc);
            IntPtr hBitmap = IntPtr.Zero;
            IntPtr oldBitmap = IntPtr.Zero;
            try
            {
                hBitmap = bitmap.GetHbitmap(Color.FromArgb(0));
                oldBitmap = SelectObject(memDc, hBitmap);

                var size = new SIZE(bitmap.Width, bitmap.Height);
                var pointSource = new POINT(0, 0);
                var topPos = new POINT(left, top);
                var blend = new BLENDFUNCTION
                {
                    BlendOp = AC_SRC_OVER,
                    BlendFlags = 0,
                    SourceConstantAlpha = 255,
                    AlphaFormat = AC_SRC_ALPHA
                };

                UpdateLayeredWindow(form.Handle, screenDc, ref topPos, ref size, memDc, ref pointSource, 0, ref blend, ULW_ALPHA);
            }
            finally
            {
                ReleaseDC(IntPtr.Zero, screenDc);
                if (hBitmap != IntPtr.Zero)
                {
                    SelectObject(memDc, oldBitmap);
                    DeleteObject(hBitmap);
                }
                DeleteDC(memDc);
            }
        }
    }

    internal class LayeredOverlayForm : Form
    {
        private readonly bool _topmost;

        public LayeredOverlayForm(int width, int height, bool topmost)
        {
            _topmost = topmost;
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            ShowInTaskbar = false;
            TopMost = topmost;
            Size = new Size(width, height);
        }

        protected override bool ShowWithoutActivation
        {
            get { return true; }
        }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= Native.WS_EX_LAYERED | Native.WS_EX_TRANSPARENT | Native.WS_EX_NOACTIVATE | Native.WS_EX_TOOLWINDOW;
                if (_topmost)
                {
                    cp.ExStyle |= Native.WS_EX_TOPMOST;
                }
                return cp;
            }
        }

        public void ShowTopmostNoActivate(int x, int y)
        {
            Native.SetWindowPos(Handle, Native.HWND_TOPMOST, x, y, Width, Height, Native.SWP_NOACTIVATE | Native.SWP_SHOWWINDOW);
            Native.ShowWindow(Handle, Native.SW_SHOWNOACTIVATE);
        }

        public void ShowAboveTargetNoActivate(int x, int y, IntPtr targetHwnd)
        {
            if (targetHwnd == IntPtr.Zero || !Native.IsWindow(targetHwnd) || !Native.IsWindowVisible(targetHwnd) || Native.IsIconic(targetHwnd))
            {
                HideOverlay();
                return;
            }
            // Place cursor directly above targetHwnd (behind any window in front of it, including the user's active window)
            IntPtr aboveTarget = Native.GetWindow(targetHwnd, Native.GW_HWNDPREV);
            if (aboveTarget == Handle)
            {
                Native.SetWindowPos(Handle, IntPtr.Zero, x, y, Width, Height, Native.SWP_NOZORDER | Native.SWP_NOACTIVATE | Native.SWP_SHOWWINDOW);
            }
            else
            {
                IntPtr insertAfter = aboveTarget != IntPtr.Zero ? aboveTarget : Native.HWND_TOP;
                Native.SetWindowPos(Handle, insertAfter, x, y, Width, Height, Native.SWP_NOACTIVATE | Native.SWP_SHOWWINDOW);
            }
            Native.ShowWindow(Handle, Native.SW_SHOWNOACTIVATE);
        }

        public void HideOverlay()
        {
            if (IsHandleCreated)
            {
                Native.ShowWindow(Handle, Native.SW_HIDE);
            }
        }
    }

    internal sealed class BannerOverlay : LayeredOverlayForm
    {
        private const int BannerW = 460;
        private const int BannerH = 38;
        private int _left;
        private int _top;

        public BannerOverlay() : base(BannerW, BannerH, true)
        {
            PositionTopCenter();
        }

        public void PositionTopCenter()
        {
            Rectangle wa = Screen.PrimaryScreen != null ? Screen.PrimaryScreen.WorkingArea : new Rectangle(0, 0, 1440, 900);
            _left = wa.Left + (wa.Width - BannerW) / 2;
            _top = wa.Top + 14;
            Location = new Point(_left, _top);
        }

        public void RenderAndShow(string text, Color accentDot)
        {
            PositionTopCenter();
            using (var bmp = new Bitmap(BannerW, BannerH, PixelFormat.Format32bppPArgb))
            {
                using (Graphics g = Graphics.FromImage(bmp))
                {
                    g.SmoothingMode = SmoothingMode.AntiAlias;
                    g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
                    g.Clear(Color.Transparent);

                    float radius = (BannerH - 2) / 2.0f;
                    var rect = new RectangleF(1, 1, BannerW - 3, BannerH - 3);
                    using (GraphicsPath path = CreateRoundedRect(rect, radius))
                    using (var bgBrush = new SolidBrush(Color.FromArgb(232, 23, 26, 36)))
                    using (var borderPen = new Pen(Color.FromArgb(145, 107, 143, 250), 1.2f))
                    {
                        g.FillPath(bgBrush, path);
                        g.DrawPath(borderPen, path);
                    }

                    using (var dotBrush = new SolidBrush(accentDot))
                    {
                        g.FillEllipse(dotBrush, 16, (BannerH - 10) / 2.0f, 10, 10);
                    }

                    using (var font = new Font("Segoe UI", 9.5f, FontStyle.Regular, GraphicsUnit.Point))
                    using (var textBrush = new SolidBrush(Color.White))
                    using (var sf = new StringFormat { Alignment = StringAlignment.Near, LineAlignment = StringAlignment.Center, Trimming = StringTrimming.EllipsisCharacter, FormatFlags = StringFormatFlags.NoWrap })
                    {
                        var textRect = new RectangleF(34, 0, BannerW - 48, BannerH);
                        g.DrawString(text, font, textBrush, textRect, sf);
                    }
                }
                Native.ApplyPerPixelBitmap(this, bmp, _left, _top);
            }
            ShowTopmostNoActivate(_left, _top);
        }

        private static GraphicsPath CreateRoundedRect(RectangleF r, float radius)
        {
            float d = radius * 2.0f;
            var path = new GraphicsPath();
            path.AddArc(r.X, r.Y, d, d, 180, 90);
            path.AddArc(r.Right - d, r.Y, d, d, 270, 90);
            path.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
            path.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }
    }

    internal sealed class CursorOverlay : LayeredOverlayForm
    {
        private const int PanelSize = 68;
        private const long AutoHideMs = 2500;
        private readonly System.Windows.Forms.Timer _animTimer;
        private readonly System.Windows.Forms.Timer _autoHideTimer;
        private float _curX = 200f;
        private float _curY = 200f;
        private float _startX = 200f;
        private float _startY = 200f;
        private float _targetX = 200f;
        private float _targetY = 200f;
        private IntPtr _targetHwnd = IntPtr.Zero;
        private long _glideStartMs = 0;
        private long _pulseStartMs = 0;
        private bool _visible = false;
        private readonly Stopwatch _clock = Stopwatch.StartNew();

        public CursorOverlay() : base(PanelSize, PanelSize, false)
        {
            _animTimer = new System.Windows.Forms.Timer { Interval = 16 };
            _animTimer.Tick += OnAnimTick;
            _autoHideTimer = new System.Windows.Forms.Timer { Interval = (int)AutoHideMs };
            _autoHideTimer.Tick += delegate
            {
                _autoHideTimer.Stop();
                HideCursor();
            };
        }

        public void GlideTo(float x, float y, bool pulse, IntPtr targetHwnd)
        {
            if (targetHwnd == IntPtr.Zero || !Native.IsWindow(targetHwnd) || !Native.IsWindowVisible(targetHwnd) || Native.IsIconic(targetHwnd))
            {
                HideCursor();
                return;
            }
            _targetHwnd = targetHwnd;
            long now = _clock.ElapsedMilliseconds;
            if (!_visible)
            {
                _curX = _startX = _targetX = x;
                _curY = _startY = _targetY = y;
                _glideStartMs = 0;
                _visible = true;
            }
            else
            {
                _startX = _curX;
                _startY = _curY;
                _targetX = x;
                _targetY = y;
                _glideStartMs = now;
            }
            if (pulse)
            {
                _pulseStartMs = now;
            }
            RenderFrame(now);
            if (!_animTimer.Enabled) _animTimer.Start();
            _autoHideTimer.Stop();
            _autoHideTimer.Start();
        }

        public void HideCursor()
        {
            _visible = false;
            _targetHwnd = IntPtr.Zero;
            _animTimer.Stop();
            _autoHideTimer.Stop();
            HideOverlay();
        }

        private void OnAnimTick(object sender, EventArgs e)
        {
            if (!_visible)
            {
                _animTimer.Stop();
                return;
            }
            long now = _clock.ElapsedMilliseconds;
            bool gliding = _glideStartMs > 0 && (now - _glideStartMs) < 170;
            bool pulsing = _pulseStartMs > 0 && (now - _pulseStartMs) < 280;

            if (gliding)
            {
                float t = Math.Min(1.0f, (now - _glideStartMs) / 160.0f);
                // Smooth cubic ease-in-out
                float eased = t < 0.5f ? 4f * t * t * t : 1f - (float)Math.Pow(-2f * t + 2f, 3) / 2f;
                _curX = _startX + (_targetX - _startX) * eased;
                _curY = _startY + (_targetY - _startY) * eased;
            }
            else
            {
                _curX = _targetX;
                _curY = _targetY;
                _glideStartMs = 0;
            }

            RenderFrame(now);
            if (!gliding && !pulsing)
            {
                _pulseStartMs = 0;
                _animTimer.Stop();
            }
        }

        private void RenderFrame(long now)
        {
            float pulseScale = 1.0f;
            float rippleAlpha = 0.0f;
            float rippleRadius = 14.0f;

            if (_pulseStartMs > 0)
            {
                float pt = Math.Min(1.0f, (now - _pulseStartMs) / 260.0f);
                pulseScale = 0.85f + 0.55f * (float)Math.Sin(pt * Math.PI);
                rippleRadius = 14.0f + 16.0f * pt;
                rippleAlpha = (1.0f - pt) * 0.65f;
            }

            int left = (int)Math.Round(_curX - PanelSize / 2.0f);
            int top = (int)Math.Round(_curY - PanelSize / 2.0f);

            using (var bmp = new Bitmap(PanelSize, PanelSize, PixelFormat.Format32bppPArgb))
            {
                using (Graphics g = Graphics.FromImage(bmp))
                {
                    g.SmoothingMode = SmoothingMode.AntiAlias;
                    g.Clear(Color.Transparent);

                    float cx = PanelSize / 2.0f;
                    float cy = PanelSize / 2.0f;

                    if (rippleAlpha > 0.02f)
                    {
                        int a = Math.Max(0, Math.Min(255, (int)(rippleAlpha * 255)));
                        using (var ripplePen = new Pen(Color.FromArgb(a, 89, 158, 255), 2.0f))
                        {
                            g.DrawEllipse(ripplePen, cx - rippleRadius, cy - rippleRadius, rippleRadius * 2, rippleRadius * 2);
                        }
                    }

                    float ringR = 14.0f * pulseScale;
                    using (var fillBrush = new SolidBrush(Color.FromArgb(46, 89, 158, 255)))
                    using (var ringPen = new Pen(Color.FromArgb(242, 89, 158, 255), 2.0f))
                    {
                        g.FillEllipse(fillBrush, cx - ringR, cy - ringR, ringR * 2, ringR * 2);
                        g.DrawEllipse(ringPen, cx - ringR, cy - ringR, ringR * 2, ringR * 2);
                    }

                    using (var dotBrush = new SolidBrush(Color.FromArgb(255, 64, 138, 255)))
                    {
                        g.FillEllipse(dotBrush, cx - 4.0f, cy - 4.0f, 8.0f, 8.0f);
                    }
                }
                Native.ApplyPerPixelBitmap(this, bmp, left, top);
            }
            ShowAboveTargetNoActivate(left, top, _targetHwnd);
        }
    }

    internal sealed class GuardianContext : ApplicationContext
    {
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
        private readonly string _stateDir;
        private readonly string _bannerPrefix;
        private readonly string _endpointPath;
        private readonly string _cancelFlagPath;
        private readonly string _pidFilePath;
        private readonly string _authToken;

        private readonly Control _invoker;
        private readonly BannerOverlay _banner;
        private readonly CursorOverlay _cursor;
        private readonly System.Windows.Forms.Timer _idleTimer;
        private readonly System.Windows.Forms.Timer _cancelHideTimer;

        private bool _isActive = false;
        private IntPtr _escHookHandle = IntPtr.Zero;
        private Native.LowLevelKeyboardProc _escHookDelegate;
        private TcpListener _listener;
        private volatile bool _running = true;

        public GuardianContext()
        {
            _stateDir = ResolveStateDir();
            Directory.CreateDirectory(_stateDir);

            string label = Environment.GetEnvironmentVariable("CUA_REPL_BANNER_LABEL");
            if (string.IsNullOrEmpty(label)) label = Environment.GetEnvironmentVariable("MAC_CUA_BANNER_LABEL");
            _bannerPrefix = string.IsNullOrEmpty(label) ? "Computer Use" : label;

            _endpointPath = Path.Combine(_stateDir, "guardian.json");
            _cancelFlagPath = Path.Combine(_stateDir, "cancel.flag");
            _pidFilePath = Path.Combine(_stateDir, "guardian.pid");
            _authToken = GenerateToken();

            // Invisible invoker control guarantees HandleCreated on UI thread
            _invoker = new Control();
            IntPtr dummy = _invoker.Handle;

            _banner = new BannerOverlay();
            _cursor = new CursorOverlay();

            _idleTimer = new System.Windows.Forms.Timer { Interval = 60000 };
            _idleTimer.Tick += delegate { DeactivateSession(); };

            _cancelHideTimer = new System.Windows.Forms.Timer { Interval = 650 };
            _cancelHideTimer.Tick += delegate
            {
                _cancelHideTimer.Stop();
                DeactivateSession();
            };

            _escHookDelegate = EscHookCallback;

            File.WriteAllText(_pidFilePath, Process.GetCurrentProcess().Id + "\n", new UTF8Encoding(false));
            StartTcpServer();
        }

        private static string ResolveStateDir()
        {
            string[] vars = new[] { "CUA_REPL_STATE_DIR", "MAC_CUA_STATE_DIR", "PLUGIN_DATA" };
            foreach (string v in vars)
            {
                string val = Environment.GetEnvironmentVariable(v);
                if (!string.IsNullOrWhiteSpace(val)) return val;
            }
            string home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            return Path.Combine(home, ".computer-use-repl");
        }

        private static string GenerateToken()
        {
            byte[] buf = new byte[16];
            using (var rng = RandomNumberGenerator.Create())
            {
                rng.GetBytes(buf);
            }
            var sb = new StringBuilder(32);
            foreach (byte b in buf) sb.Append(b.ToString("x2"));
            return sb.ToString();
        }

        private void ResetIdleTimer()
        {
            _idleTimer.Stop();
            _idleTimer.Start();
        }

        private void InstallEscHook()
        {
            if (_escHookHandle != IntPtr.Zero) return;
            using (Process curProcess = Process.GetCurrentProcess())
            using (ProcessModule curModule = curProcess.MainModule)
            {
                IntPtr mod = Native.GetModuleHandle(curModule != null ? curModule.ModuleName : null);
                _escHookHandle = Native.SetWindowsHookEx(Native.WH_KEYBOARD_LL, _escHookDelegate, mod, 0);
            }
        }

        private void UninstallEscHook()
        {
            if (_escHookHandle != IntPtr.Zero)
            {
                Native.UnhookWindowsHookEx(_escHookHandle);
                _escHookHandle = IntPtr.Zero;
            }
        }

        private IntPtr EscHookCallback(int nCode, IntPtr wParam, IntPtr lParam)
        {
            if (nCode >= 0 && _isActive)
            {
                int msg = wParam.ToInt32();
                if (msg == Native.WM_KEYDOWN || msg == Native.WM_SYSKEYDOWN)
                {
                    var info = (Native.KBDLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(Native.KBDLLHOOKSTRUCT));
                    // Only physical user Esc presses cancel (ignore agent's own SendInput keys)
                    if (info.vkCode == Native.VK_ESCAPE && (info.flags & Native.LLKHF_INJECTED) == 0)
                    {
                        try
                        {
                            _invoker.BeginInvoke(new Action(TriggerCancel));
                        }
                        catch { }
                    }
                }
            }
            return Native.CallNextHookEx(_escHookHandle, nCode, wParam, lParam);
        }

        private void ActivateSession(string title)
        {
            _cancelHideTimer.Stop();
            try
            {
                if (File.Exists(_cancelFlagPath)) File.Delete(_cancelFlagPath);
            }
            catch { }

            string msg = !string.IsNullOrWhiteSpace(title)
                ? (_bannerPrefix + " · " + title + " · Esc to cancel")
                : (_bannerPrefix + " active · Esc to cancel");

            _banner.RenderAndShow(msg, Color.FromArgb(255, 89, 158, 255));
            if (!_isActive)
            {
                _isActive = true;
                InstallEscHook();
            }
            ResetIdleTimer();
        }

        private void TriggerCancel()
        {
            if (!_isActive) return;
            try
            {
                double unixTs = (DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalSeconds;
                string payload = "{\"canceled\":true,\"timestamp\":" + unixTs.ToString("F3", CultureInfo.InvariantCulture) + "}\n";
                File.WriteAllText(_cancelFlagPath, payload, new UTF8Encoding(false));
            }
            catch { }

            _banner.RenderAndShow(_bannerPrefix + " canceled (Esc)", Color.FromArgb(255, 255, 149, 0));
            _cancelHideTimer.Stop();
            _cancelHideTimer.Start();
        }

        private void DeactivateSession()
        {
            _isActive = false;
            _idleTimer.Stop();
            _cancelHideTimer.Stop();
            UninstallEscHook();
            _banner.HideOverlay();
            _cursor.HideCursor();
        }

        private Dictionary<string, object> HandleCommand(Dictionary<string, object> req)
        {
            string reqToken = GetString(req, "token", "");
            if (!string.Equals(reqToken, _authToken, StringComparison.Ordinal))
            {
                return new Dictionary<string, object> { { "ok", false }, { "error", "unauthorized" } };
            }

            string cmd = GetString(req, "cmd", "");
            switch (cmd)
            {
                case "ping":
                    if (_isActive) ResetIdleTimer();
                    return new Dictionary<string, object>
                    {
                        { "ok", true },
                        { "pid", Process.GetCurrentProcess().Id },
                        { "active", _isActive }
                    };

                case "session_start":
                case "status":
                    ActivateSession(GetString(req, "title", ""));
                    return new Dictionary<string, object> { { "ok", true }, { "active", true } };

                case "cursor_move":
                {
                    float x = (float)GetDouble(req, "x", 200);
                    float y = (float)GetDouble(req, "y", 200);
                    long wid = TryGetLong(req, "windowId");
                    int pid = (int)TryGetLong(req, "pid");
                    if (!_isActive) ActivateSession(GetString(req, "title", ""));
                    IntPtr targetHwnd = ResolveTargetHwnd(wid, pid, (int)Math.Round(x), (int)Math.Round(y));
                    _cursor.GlideTo(x, y, false, targetHwnd);
                    ResetIdleTimer();
                    return new Dictionary<string, object> { { "ok", true } };
                }

                case "cursor_click":
                {
                    float x = (float)GetDouble(req, "x", 200);
                    float y = (float)GetDouble(req, "y", 200);
                    long wid = TryGetLong(req, "windowId");
                    int pid = (int)TryGetLong(req, "pid");
                    if (!_isActive) ActivateSession(GetString(req, "title", ""));
                    IntPtr targetHwnd = ResolveTargetHwnd(wid, pid, (int)Math.Round(x), (int)Math.Round(y));
                    _cursor.GlideTo(x, y, true, targetHwnd);
                    ResetIdleTimer();
                    return new Dictionary<string, object> { { "ok", true } };
                }

                case "turn_ended":
                case "hide":
                    DeactivateSession();
                    return new Dictionary<string, object> { { "ok", true }, { "active", false } };

                case "shutdown":
                    DeactivateSession();
                    var exitTimer = new System.Windows.Forms.Timer { Interval = 50 };
                    exitTimer.Tick += delegate
                    {
                        exitTimer.Stop();
                        ShutdownCleanup();
                        ExitThread();
                    };
                    exitTimer.Start();
                    return new Dictionary<string, object> { { "ok", true }, { "shuttingDown", true } };

                default:
                    return new Dictionary<string, object> { { "ok", false }, { "error", "Unknown guardian cmd: " + cmd } };
            }
        }

        private static long TryGetLong(Dictionary<string, object> req, string key)
        {
            object val;
            if (req == null || !req.TryGetValue(key, out val) || val == null) return 0;
            try { return Convert.ToInt64(val, CultureInfo.InvariantCulture); } catch { return 0; }
        }

        private IntPtr ResolveTargetHwnd(long windowId, int pid, int x, int y)
        {
            if (windowId != 0)
            {
                IntPtr explicitHwnd = new IntPtr(windowId);
                if (Native.IsWindow(explicitHwnd) && Native.IsWindowVisible(explicitHwnd) && !Native.IsIconic(explicitHwnd))
                {
                    return explicitHwnd;
                }
            }
            if (pid > 0)
            {
                IntPtr selfCursor = _cursor.IsHandleCreated ? _cursor.Handle : IntPtr.Zero;
                IntPtr selfBanner = _banner.IsHandleCreated ? _banner.Handle : IntPtr.Zero;
                IntPtr hitAtPoint = IntPtr.Zero;
                IntPtr firstMatch = IntPtr.Zero;
                Native.EnumWindows(delegate(IntPtr hwnd, IntPtr lp)
                {
                    if (hwnd == selfCursor || hwnd == selfBanner) return true;
                    if (!Native.IsWindowVisible(hwnd) || Native.IsIconic(hwnd)) return true;
                    uint wpid;
                    Native.GetWindowThreadProcessId(hwnd, out wpid);
                    if ((int)wpid != pid) return true;
                    Native.RECT r;
                    if (!Native.GetWindowRect(hwnd, out r)) return true;
                    if ((r.Right - r.Left) < 16 || (r.Bottom - r.Top) < 16) return true;
                    if (firstMatch == IntPtr.Zero) firstMatch = hwnd;
                    if (x >= r.Left && x <= r.Right && y >= r.Top && y <= r.Bottom)
                    {
                        hitAtPoint = hwnd;
                        return false;
                    }
                    return true;
                }, IntPtr.Zero);
                if (hitAtPoint != IntPtr.Zero) return hitAtPoint;
                if (firstMatch != IntPtr.Zero) return firstMatch;
            }
            return IntPtr.Zero;
        }

        private void StartTcpServer()
        {
            _listener = new TcpListener(IPAddress.Loopback, 0);
            _listener.Start(16);
            int port = ((IPEndPoint)_listener.LocalEndpoint).Port;

            var meta = new Dictionary<string, object>
            {
                { "transport", "tcp" },
                { "host", "127.0.0.1" },
                { "port", port },
                { "pid", Process.GetCurrentProcess().Id },
                { "token", _authToken }
            };
            string tmpPath = _endpointPath + ".tmp";
            File.WriteAllText(tmpPath, Json.Serialize(meta) + "\n", new UTF8Encoding(false));
            if (File.Exists(_endpointPath)) File.Delete(_endpointPath);
            File.Move(tmpPath, _endpointPath);

            var thread = new Thread(AcceptLoop) { IsBackground = true };
            thread.Start();
        }

        private void AcceptLoop()
        {
            while (_running)
            {
                TcpClient client = null;
                try
                {
                    client = _listener.AcceptTcpClient();
                    client.ReceiveTimeout = 2000;
                    client.SendTimeout = 2000;
                    HandleClient(client);
                }
                catch
                {
                    if (!_running) break;
                }
                finally
                {
                    if (client != null)
                    {
                        try { client.Close(); } catch { }
                    }
                }
            }
        }

        private void HandleClient(TcpClient client)
        {
            using (NetworkStream ns = client.GetStream())
            using (var reader = new StreamReader(ns, new UTF8Encoding(false), false, 4096, true))
            using (var writer = new StreamWriter(ns, new UTF8Encoding(false), 4096, true))
            {
                string line = reader.ReadLine();
                Dictionary<string, object> response = new Dictionary<string, object> { { "ok", false }, { "error", "Invalid JSON" } };
                if (!string.IsNullOrWhiteSpace(line))
                {
                    try
                    {
                        var dict = Json.DeserializeObject(line) as Dictionary<string, object>;
                        if (dict != null)
                        {
                            response = (Dictionary<string, object>)_invoker.Invoke(new Func<Dictionary<string, object>>(() => HandleCommand(dict)));
                        }
                    }
                    catch (Exception ex)
                    {
                        response = new Dictionary<string, object> { { "ok", false }, { "error", ex.Message } };
                    }
                }
                writer.WriteLine(Json.Serialize(response));
                writer.Flush();
            }
        }

        private void ShutdownCleanup()
        {
            _running = false;
            DeactivateSession();
            try { if (_listener != null) _listener.Stop(); } catch { }
            try { if (File.Exists(_endpointPath)) File.Delete(_endpointPath); } catch { }
            try { if (File.Exists(_pidFilePath)) File.Delete(_pidFilePath); } catch { }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                ShutdownCleanup();
                _banner.Dispose();
                _cursor.Dispose();
                _invoker.Dispose();
                _idleTimer.Dispose();
                _cancelHideTimer.Dispose();
            }
            base.Dispose(disposing);
        }

        private static string GetString(Dictionary<string, object> d, string key, string def)
        {
            object v;
            if (d != null && d.TryGetValue(key, out v) && v != null) return Convert.ToString(v, CultureInfo.InvariantCulture);
            return def;
        }

        private static double GetDouble(Dictionary<string, object> d, string key, double def)
        {
            object v;
            if (d != null && d.TryGetValue(key, out v) && v != null)
            {
                try { return Convert.ToDouble(v, CultureInfo.InvariantCulture); } catch { }
            }
            return def;
        }
    }

    internal static class Program
    {
        [STAThread]
        public static void Main()
        {
            try { Native.SetProcessDpiAwarenessContext(new IntPtr(-4)); }
            catch
            {
                try { Native.SetProcessDpiAwareness(2); }
                catch
                {
                    try { Native.SetProcessDPIAware(); } catch { }
                }
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using (var ctx = new GuardianContext())
            {
                Application.Run(ctx);
            }
        }
    }
}
