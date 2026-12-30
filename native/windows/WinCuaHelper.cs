using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Automation;
using Microsoft.Win32;
#if HAS_WINRT_OCR
using Windows.Foundation;
using Windows.Globalization;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using Windows.Storage;
using Windows.Storage.Streams;
#endif

namespace WinCuaHelper
{
    internal static class NativeMethods
    {
        // DPI Awareness
        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);

        [DllImport("shcore.dll")]
        public static extern int SetProcessDpiAwareness(int value);

        [DllImport("user32.dll")]
        public static extern bool SetProcessDPIAware();

        [DllImport("shcore.dll")]
        public static extern int GetDpiForMonitor(IntPtr hmonitor, int dpiType, out uint dpiX, out uint dpiY);

        // Window Enumeration & Info
        public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll")]
        public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        public static extern bool EnumChildWindows(IntPtr hWndParent, EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        public static extern bool IsWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool IsZoomed(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll")]
        public static extern int GetWindowTextLength(IntPtr hWnd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

        [DllImport("user32.dll")]
        public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll")]
        public static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);

        [DllImport("user32.dll")]
        public static extern bool IsWindowEnabled(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern IntPtr GetAncestor(IntPtr hWnd, uint gaFlags);

        [DllImport("user32.dll")]
        public static extern IntPtr GetParent(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern IntPtr WindowFromPoint(POINT point);

        [DllImport("user32.dll")]
        public static extern int GetDlgCtrlID(IntPtr hwndCtl);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, IntPtr wParam, string lParam, uint fuFlags, uint uTimeout, out IntPtr lpdwResult);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, IntPtr wParam, StringBuilder lParam, uint fuFlags, uint uTimeout, out IntPtr lpdwResult);

        public const uint GA_ROOT = 2;
        public const uint WM_SETTEXT = 0x000C;
        public const uint WM_GETTEXT = 0x000D;
        public const uint WM_GETTEXTLENGTH = 0x000E;
        public const uint BM_CLICK = 0x00F5;
        public const int GWL_STYLE = -16;

        [DllImport("user32.dll", EntryPoint = "GetWindowLong")]
        private static extern int GetWindowLong32(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll", EntryPoint = "GetWindowLongPtr")]
        private static extern IntPtr GetWindowLongPtr64(IntPtr hWnd, int nIndex);

        public static long GetWindowLongPtr(IntPtr hWnd, int nIndex)
        {
            if (IntPtr.Size == 8) return GetWindowLongPtr64(hWnd, nIndex).ToInt64();
            return GetWindowLong32(hWnd, nIndex);
        }

        [DllImport("dwmapi.dll")]
        public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);

        [DllImport("user32.dll")]
        public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        public static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool BringWindowToTop(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

        [DllImport("kernel32.dll")]
        public static extern uint GetCurrentThreadId();

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern IntPtr SendMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam, uint fuFlags, uint uTimeout, out IntPtr lpdwResult);

        [DllImport("user32.dll")]
        public static extern bool ScreenToClient(IntPtr hWnd, ref POINT lpPoint);

        [DllImport("user32.dll")]
        public static extern bool GetCursorPos(out POINT lpPoint);

        [DllImport("user32.dll")]
        public static extern bool SetCursorPos(int X, int Y);

        [DllImport("user32.dll")]
        public static extern int GetSystemMetrics(int nIndex);

        [DllImport("user32.dll")]
        public static extern bool GetGUIThreadInfo(uint idThread, ref GUITHREADINFO lpgui);

        [DllImport("user32.dll")]
        public static extern uint MapVirtualKey(uint uCode, uint uMapType);

        // Win32 Menu APIs
        [DllImport("user32.dll")]
        public static extern IntPtr GetMenu(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern int GetMenuItemCount(IntPtr hMenu);

        [DllImport("user32.dll")]
        public static extern IntPtr GetSubMenu(IntPtr hMenu, int nPos);

        [DllImport("user32.dll")]
        public static extern uint GetMenuItemID(IntPtr hMenu, int nPos);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern int GetMenuString(IntPtr hMenu, uint uIDItem, StringBuilder lpString, int nMaxCount, uint uFlag);

        [DllImport("user32.dll")]
        public static extern uint GetMenuState(IntPtr hMenu, uint uId, uint uFlags);

        // Monitors
        public delegate bool MonitorEnumProc(IntPtr hMonitor, IntPtr hdcMonitor, ref RECT lprcMonitor, IntPtr dwData);

        [DllImport("user32.dll")]
        public static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr lprcClip, MonitorEnumProc lpfnEnum, IntPtr dwData);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFOEX lpmi);

        // PrintWindow
        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool PrintWindow(IntPtr hwnd, IntPtr hdcBlt, uint nFlags);

        // SendInput
        [DllImport("user32.dll", SetLastError = true)]
        public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

        // Process Path (works even for elevated/packaged processes with LIMITED_INFORMATION)
        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern IntPtr OpenProcess(uint processAccess, bool bInheritHandle, uint processId);

        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        public static extern bool QueryFullProcessImageName(IntPtr hProcess, int dwFlags, StringBuilder lpExeName, ref int lpdwSize);

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern bool CloseHandle(IntPtr hObject);

        // Win32 Clipboard (thread-agnostic)
        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool OpenClipboard(IntPtr hWndNewOwner);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool CloseClipboard();

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool EmptyClipboard();

        [DllImport("user32.dll", SetLastError = true)]
        public static extern IntPtr GetClipboardData(uint uFormat);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern IntPtr SetClipboardData(uint uFormat, IntPtr hMem);

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern IntPtr GlobalAlloc(uint uFlags, UIntPtr dwBytes);

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern IntPtr GlobalLock(IntPtr hMem);

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern bool GlobalUnlock(IntPtr hMem);

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern IntPtr GlobalFree(IntPtr hMem);

        // Constants
        public const int GWL_EXSTYLE = -20;
        public const long WS_EX_TOOLWINDOW = 0x00000080L;
        public const long WS_EX_APPWINDOW = 0x00040000L;
        public const uint GW_OWNER = 4;
        public const int DWMWA_CLOAKED = 14;
        public const int SW_HIDE = 0;
        public const int SW_SHOWNORMAL = 1;
        public const int SW_SHOWMAXIMIZED = 3;
        public const int SW_SHOWNOACTIVATE = 4;
        public const int SW_MINIMIZE = 6;
        public const int SW_RESTORE = 9;
        public const uint SWP_NOSIZE = 0x0001;
        public const uint SWP_NOMOVE = 0x0002;
        public const uint SWP_NOZORDER = 0x0004;
        public const uint SWP_NOACTIVATE = 0x0010;
        public const uint PW_RENDERFULLCONTENT = 0x00000002;
        public const uint SMTO_ABORTIFHUNG = 0x0002;

        public const uint WM_SETFOCUS = 0x0007;
        public const uint WM_CLOSE = 0x0010;
        public const uint WM_GETOBJECT = 0x003D;
        public const uint WM_KEYDOWN = 0x0100;
        public const uint WM_KEYUP = 0x0101;
        public const uint WM_CHAR = 0x0102;
        public const uint WM_COMMAND = 0x0111;
        public const uint WM_MOUSEMOVE = 0x0200;
        public const uint WM_LBUTTONDOWN = 0x0201;
        public const uint WM_LBUTTONUP = 0x0202;
        public const uint WM_LBUTTONDBLCLK = 0x0203;
        public const uint WM_RBUTTONDOWN = 0x0204;
        public const uint WM_RBUTTONUP = 0x0205;
        public const uint WM_RBUTTONDBLCLK = 0x0206;
        public const uint WM_MBUTTONDOWN = 0x0207;
        public const uint WM_MBUTTONUP = 0x0208;
        public const uint WM_MOUSEWHEEL = 0x020A;
        public const uint WM_MOUSEHWHEEL = 0x020E;
        public const uint WM_CUT = 0x0300;
        public const uint WM_COPY = 0x0301;
        public const uint WM_PASTE = 0x0302;
        public const uint WM_UNDO = 0x0304;
        public const uint EM_SETSEL = 0x00B1;

        public const uint MF_BYPOSITION = 0x00000400;
        public const uint MF_DISABLED = 0x00000002;
        public const uint MF_GRAYED = 0x00000001;

        public const int SM_XVIRTUALSCREEN = 76;
        public const int SM_YVIRTUALSCREEN = 77;
        public const int SM_CXVIRTUALSCREEN = 78;
        public const int SM_CYVIRTUALSCREEN = 79;

        public const uint INPUT_MOUSE = 0;
        public const uint INPUT_KEYBOARD = 1;

        public const uint MOUSEEVENTF_MOVE = 0x0001;
        public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
        public const uint MOUSEEVENTF_LEFTUP = 0x0004;
        public const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
        public const uint MOUSEEVENTF_RIGHTUP = 0x0010;
        public const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
        public const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
        public const uint MOUSEEVENTF_WHEEL = 0x0800;
        public const uint MOUSEEVENTF_HWHEEL = 0x1000;
        public const uint MOUSEEVENTF_VIRTUALDESK = 0x4000;
        public const uint MOUSEEVENTF_ABSOLUTE = 0x8000;

        public const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
        public const uint KEYEVENTF_KEYUP = 0x0002;
        public const uint KEYEVENTF_UNICODE = 0x0004;

        public const uint CF_UNICODETEXT = 13;
        public const uint GMEM_MOVEABLE = 0x0002;
        public const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;

        [StructLayout(LayoutKind.Sequential)]
        public struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct POINT
        {
            public int X;
            public int Y;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        public struct MONITORINFOEX
        {
            public int cbSize;
            public RECT rcMonitor;
            public RECT rcWork;
            public uint dwFlags;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
            public string szDevice;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct GUITHREADINFO
        {
            public int cbSize;
            public uint flags;
            public IntPtr hwndActive;
            public IntPtr hwndFocus;
            public IntPtr hwndCapture;
            public IntPtr hwndMenuOwner;
            public IntPtr hwndMoveSize;
            public IntPtr hwndCaret;
            public RECT rcCaret;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct INPUT
        {
            public uint type;
            public InputUnion u;
        }

        [StructLayout(LayoutKind.Explicit)]
        public struct InputUnion
        {
            [FieldOffset(0)] public MOUSEINPUT mi;
            [FieldOffset(0)] public KEYBDINPUT ki;
            [FieldOffset(0)] public HARDWAREINPUT hi;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct MOUSEINPUT
        {
            public int dx;
            public int dy;
            public uint mouseData;
            public uint dwFlags;
            public uint time;
            public UIntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct KEYBDINPUT
        {
            public ushort wVk;
            public ushort wScan;
            public uint dwFlags;
            public uint time;
            public UIntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct HARDWAREINPUT
        {
            public uint uMsg;
            public ushort wParamL;
            public ushort wParamH;
        }
    }

    internal class WindowRecord
    {
        public IntPtr Hwnd;
        public long WindowId;
        public int Pid;
        public string Owner;
        public string Title;
        public string ClassName;
        public bool OnScreen;
        public bool Minimized;
        public NativeMethods.RECT Rect;
    }

    internal class MonitorRecord
    {
        public IntPtr Handle;
        public bool Primary;
        public double Scale;
        public NativeMethods.RECT Bounds;
    }

    internal static class Program
    {
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };

        private static readonly HashSet<string> InteractiveRoles = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "Button", "Edit", "Document", "CheckBox", "RadioButton",
            "ComboBox", "MenuItem", "Hyperlink", "TabItem", "Slider",
            "Spinner", "SplitButton", "DataItem", "ListItem", "TreeItem",
            "Text", "Image", "MenuBar", "Tab", "ToolBar"
        };

        private static readonly HashSet<string> ActionableActionNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "Invoke", "Toggle", "Select", "SetValue", "ExpandCollapse", "Expand"
        };

        private static readonly Dictionary<string, ushort> KeyCodeMap = new Dictionary<string, ushort>(StringComparer.OrdinalIgnoreCase)
        {
            { "a", 0x41 }, { "b", 0x42 }, { "c", 0x43 }, { "d", 0x44 }, { "e", 0x45 },
            { "f", 0x46 }, { "g", 0x47 }, { "h", 0x48 }, { "i", 0x49 }, { "j", 0x4A },
            { "k", 0x4B }, { "l", 0x4C }, { "m", 0x4D }, { "n", 0x4E }, { "o", 0x4F },
            { "p", 0x50 }, { "q", 0x51 }, { "r", 0x52 }, { "s", 0x53 }, { "t", 0x54 },
            { "u", 0x55 }, { "v", 0x56 }, { "w", 0x57 }, { "x", 0x58 }, { "y", 0x59 },
            { "z", 0x5A },
            { "0", 0x30 }, { "1", 0x31 }, { "2", 0x32 }, { "3", 0x33 }, { "4", 0x34 },
            { "5", 0x35 }, { "6", 0x36 }, { "7", 0x37 }, { "8", 0x38 }, { "9", 0x39 },
            { "return", 0x0D }, { "enter", 0x0D },
            { "tab", 0x09 },
            { "space", 0x20 },
            { "backspace", 0x08 },
            { "delete", 0x2E }, { "del", 0x2E }, { "forwarddelete", 0x2E },
            { "escape", 0x1B }, { "esc", 0x1B },
            { "left", 0x25 }, { "arrowleft", 0x25 },
            { "up", 0x26 }, { "arrowup", 0x26 },
            { "right", 0x27 }, { "arrowright", 0x27 },
            { "down", 0x28 }, { "arrowdown", 0x28 },
            { "home", 0x24 }, { "end", 0x23 },
            { "pageup", 0x21 }, { "pagedown", 0x22 },
            { "insert", 0x2D }, { "help", 0x2F },
            { "capslock", 0x14 }, { "printscreen", 0x2C }, { "pause", 0x13 },
            { "apps", 0x5D }, { "contextmenu", 0x5D },
            { "f1", 0x70 }, { "f2", 0x71 }, { "f3", 0x72 }, { "f4", 0x73 },
            { "f5", 0x74 }, { "f6", 0x75 }, { "f7", 0x76 }, { "f8", 0x77 },
            { "f9", 0x78 }, { "f10", 0x79 }, { "f11", 0x7A }, { "f12", 0x7B },
            { "f13", 0x7C }, { "f14", 0x7D }, { "f15", 0x7E }, { "f16", 0x7F },
            { "f17", 0x80 }, { "f18", 0x81 }, { "f19", 0x82 }, { "f20", 0x83 },
            { ";", 0xBA }, { "=", 0xBB }, { ",", 0xBC }, { "-", 0xBD }, { ".", 0xBE },
            { "/", 0xBF }, { "`", 0xC0 }, { "[", 0xDB }, { "\\", 0xDC }, { "]", 0xDD }, { "'", 0xDE }
        };

        private static readonly HashSet<ushort> ExtendedKeys = new HashSet<ushort>
        {
            0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x2D, 0x2E, 0x5B, 0x5C, 0x5D
        };

        [MTAThread]
        public static int Main(string[] args)
        {
            InitDpiAwareness();
            Console.InputEncoding = new UTF8Encoding(false);
            Console.OutputEncoding = new UTF8Encoding(false);

            if (args == null || args.Length < 1)
            {
                EmitError("Usage: WinCuaHelper <permissions|state|snapshot|ax-action|menu|window-op|input|screenshot|ocr|app-op|clipboard>", "ERR_USAGE");
                return 0;
            }

            string subcmd = args[0];
            Dictionary<string, object> payload = ReadStdinJson();

            try
            {
                switch (subcmd)
                {
                    case "permissions": CmdPermissions(payload); break;
                    case "state": CmdState(payload); break;
                    case "snapshot": CmdSnapshot(payload); break;
                    case "dialog-state": CmdDialogState(payload); break;
                    case "ax-action": CmdAxAction(payload); break;
                    case "menu": CmdMenu(payload); break;
                    case "window-op": CmdWindowOp(payload); break;
                    case "input": CmdInput(payload); break;
                    case "screenshot": CmdScreenshot(payload); break;
                    case "ocr": CmdOcr(payload); break;
                    case "app-op": CmdAppOp(payload); break;
                    case "clipboard": CmdClipboard(payload); break;
                    default:
                        EmitError("Unknown subcommand: " + subcmd, "ERR_USAGE");
                        break;
                }
            }
            catch (Exception ex)
            {
                EmitError(ex.Message, "ERR_HELPER");
            }

            return 0;
        }

        private static void InitDpiAwareness()
        {
            try
            {
                if (NativeMethods.SetProcessDpiAwarenessContext(new IntPtr(-4))) return;
            }
            catch { }
            try
            {
                NativeMethods.SetProcessDpiAwareness(2);
                return;
            }
            catch { }
            try
            {
                NativeMethods.SetProcessDPIAware();
            }
            catch { }
        }

        // MARK: - JSON Helpers

        private static Dictionary<string, object> ReadStdinJson()
        {
            try
            {
                string raw = Console.In.ReadToEnd();
                if (string.IsNullOrWhiteSpace(raw)) return new Dictionary<string, object>();
                raw = raw.TrimStart('\uFEFF', ' ', '\t', '\r', '\n');
                if (string.IsNullOrEmpty(raw)) return new Dictionary<string, object>();
                object parsed = Json.DeserializeObject(raw);
                Dictionary<string, object> dict = parsed as Dictionary<string, object>;
                return dict ?? new Dictionary<string, object>();
            }
            catch
            {
                return new Dictionary<string, object>();
            }
        }

        private static void EmitJson(object value)
        {
            try
            {
                Console.Out.WriteLine(Json.Serialize(value));
            }
            catch
            {
                Console.Out.WriteLine("{\"ok\":false,\"error\":\"JSON serialization failed\"}");
            }
            Console.Out.Flush();
            Environment.Exit(0);
        }

        private static void EmitError(string message, string code, Dictionary<string, object> details = null)
        {
            var payload = new Dictionary<string, object>();
            payload["ok"] = false;
            payload["code"] = code ?? "ERR_HELPER";
            payload["error"] = message ?? "Unknown error";
            if (details != null) payload["details"] = details;
            EmitJson(payload);
        }

        private static string GetString(Dictionary<string, object> d, string key, string def = null)
        {
            object v;
            if (d != null && d.TryGetValue(key, out v) && v != null) return Convert.ToString(v, CultureInfo.InvariantCulture);
            return def;
        }

        private static bool GetBool(Dictionary<string, object> d, string key, bool def = false)
        {
            object v;
            if (d != null && d.TryGetValue(key, out v) && v != null)
            {
                if (v is bool) return (bool)v;
                bool b;
                if (bool.TryParse(Convert.ToString(v, CultureInfo.InvariantCulture), out b)) return b;
            }
            return def;
        }

        private static bool? GetNullableBool(Dictionary<string, object> d, string key)
        {
            object v;
            if (d != null && d.TryGetValue(key, out v) && v != null)
            {
                if (v is bool) return (bool)v;
                bool b;
                if (bool.TryParse(Convert.ToString(v, CultureInfo.InvariantCulture), out b)) return b;
            }
            return null;
        }

        private static int GetInt(Dictionary<string, object> d, string key, int def = 0)
        {
            object v;
            if (d != null && d.TryGetValue(key, out v) && v != null)
            {
                try { return Convert.ToInt32(v, CultureInfo.InvariantCulture); } catch { }
            }
            return def;
        }

        private static int? GetNullableInt(Dictionary<string, object> d, string key)
        {
            object v;
            if (d != null && d.TryGetValue(key, out v) && v != null)
            {
                try { return Convert.ToInt32(v, CultureInfo.InvariantCulture); } catch { }
            }
            return null;
        }

        private static long? GetNullableLong(Dictionary<string, object> d, string key)
        {
            object v;
            if (d != null && d.TryGetValue(key, out v) && v != null)
            {
                try { return Convert.ToInt64(v, CultureInfo.InvariantCulture); } catch { }
            }
            return null;
        }

        private static double? GetNullableDouble(Dictionary<string, object> d, string key)
        {
            object v;
            if (d != null && d.TryGetValue(key, out v) && v != null)
            {
                try { return Convert.ToDouble(v, CultureInfo.InvariantCulture); } catch { }
            }
            return null;
        }

        private static Dictionary<string, object> GetDict(Dictionary<string, object> d, string key)
        {
            object v;
            if (d != null && d.TryGetValue(key, out v)) return v as Dictionary<string, object>;
            return null;
        }

        private static List<string> GetStringList(Dictionary<string, object> d, string key)
        {
            var result = new List<string>();
            object v;
            if (d != null && d.TryGetValue(key, out v) && v is IEnumerable && !(v is string))
            {
                foreach (object item in (IEnumerable)v)
                {
                    if (item != null) result.Add(Convert.ToString(item, CultureInfo.InvariantCulture));
                }
            }
            return result;
        }

        private static List<long> GetLongList(Dictionary<string, object> d, string key)
        {
            var result = new List<long>();
            object v;
            if (d != null && d.TryGetValue(key, out v) && v is IEnumerable && !(v is string))
            {
                foreach (object item in (IEnumerable)v)
                {
                    if (item != null)
                    {
                        try { result.Add(Convert.ToInt64(item, CultureInfo.InvariantCulture)); } catch { }
                    }
                }
            }
            return result;
        }

        private static List<Dictionary<string, object>> GetDictList(Dictionary<string, object> d, string key)
        {
            var result = new List<Dictionary<string, object>>();
            object v;
            if (d != null && d.TryGetValue(key, out v) && v is IEnumerable && !(v is string))
            {
                foreach (object item in (IEnumerable)v)
                {
                    var dict = item as Dictionary<string, object>;
                    if (dict != null) result.Add(dict);
                }
            }
            return result;
        }

        private static double Round1(double val)
        {
            return Math.Round(val * 10.0) / 10.0;
        }

        private static Dictionary<string, object> RectToDict(NativeMethods.RECT r)
        {
            var d = new Dictionary<string, object>();
            d["x"] = (double)r.Left;
            d["y"] = (double)r.Top;
            d["width"] = (double)Math.Max(0, r.Right - r.Left);
            d["height"] = (double)Math.Max(0, r.Bottom - r.Top);
            return d;
        }

        // MARK: - Process & Window Discovery

        private static string GetWindowTitle(IntPtr hwnd)
        {
            int len = NativeMethods.GetWindowTextLength(hwnd);
            if (len <= 0) return "";
            var sb = new StringBuilder(len + 2);
            NativeMethods.GetWindowText(hwnd, sb, sb.Capacity);
            return sb.ToString();
        }

        private static string GetWindowClassName(IntPtr hwnd)
        {
            var sb = new StringBuilder(256);
            NativeMethods.GetClassName(hwnd, sb, sb.Capacity);
            return sb.ToString();
        }

        private static bool IsWindowCloaked(IntPtr hwnd)
        {
            try
            {
                int cloaked = 0;
                int hr = NativeMethods.DwmGetWindowAttribute(hwnd, NativeMethods.DWMWA_CLOAKED, out cloaked, Marshal.SizeOf(typeof(int)));
                return hr == 0 && cloaked != 0;
            }
            catch
            {
                return false;
            }
        }

        private static string GetProcessPath(int pid)
        {
            IntPtr hProc = NativeMethods.OpenProcess(NativeMethods.PROCESS_QUERY_LIMITED_INFORMATION, false, (uint)pid);
            if (hProc == IntPtr.Zero) return "";
            try
            {
                var sb = new StringBuilder(1024);
                int size = sb.Capacity;
                if (NativeMethods.QueryFullProcessImageName(hProc, 0, sb, ref size))
                {
                    return sb.ToString(0, size);
                }
                return "";
            }
            finally
            {
                NativeMethods.CloseHandle(hProc);
            }
        }

        private static string GetProcessNameSafe(int pid, string exePath)
        {
            try
            {
                using (Process p = Process.GetProcessById(pid))
                {
                    if (!string.IsNullOrEmpty(p.ProcessName)) return p.ProcessName;
                }
            }
            catch { }
            if (!string.IsNullOrEmpty(exePath))
            {
                return Path.GetFileNameWithoutExtension(exePath);
            }
            return "";
        }

        private static List<WindowRecord> EnumerateTopLevelWindows(bool includeAccessory, int? filterPid = null)
        {
            var list = new List<WindowRecord>();
            var procNameCache = new Dictionary<int, string>();

            NativeMethods.EnumWindows(delegate(IntPtr hwnd, IntPtr lParam)
            {
                uint rawPid;
                NativeMethods.GetWindowThreadProcessId(hwnd, out rawPid);
                int pid = (int)rawPid;
                if (pid <= 0) return true;
                if (filterPid.HasValue && pid != filterPid.Value) return true;

                bool visible = NativeMethods.IsWindowVisible(hwnd);
                bool minimized = NativeMethods.IsIconic(hwnd);
                if (!visible && !minimized) return true;
                if (IsWindowCloaked(hwnd)) return true;

                long exStyle = NativeMethods.GetWindowLongPtr(hwnd, NativeMethods.GWL_EXSTYLE);
                bool isToolWin = (exStyle & NativeMethods.WS_EX_TOOLWINDOW) != 0;
                bool hasOwner = NativeMethods.GetWindow(hwnd, NativeMethods.GW_OWNER) != IntPtr.Zero;
                bool isAppWin = (exStyle & NativeMethods.WS_EX_APPWINDOW) != 0;

                if (!includeAccessory && !isAppWin && (isToolWin || hasOwner)) return true;

                string cls = GetWindowClassName(hwnd);
                if (cls == "UAC_InputIndicatorOverlayWnd" || cls == "UAC Input Indicator" ||
                    cls == "MSCTFIME UI" || cls == "Default IME" || cls == "CiceroUIWndFrame" ||
                    cls == "tooltips_class32")
                {
                    return true;
                }
                if (!includeAccessory && (
                    cls == "Progman" || cls == "WorkerW" || cls == "Shell_TrayWnd" ||
                    cls == "Shell_SecondaryTrayWnd" || cls == "Windows.UI.Core.CoreWindow"))
                {
                    return true;
                }

                NativeMethods.RECT rect;
                if (!NativeMethods.GetWindowRect(hwnd, out rect)) return true;
                int w = rect.Right - rect.Left;
                int h = rect.Bottom - rect.Top;
                if (!minimized && (w < 10 || h < 10)) return true;

                string title = GetWindowTitle(hwnd);
                if (!includeAccessory && string.IsNullOrEmpty(title) && !isAppWin)
                {
                    // Skip tiny unnamed helper/overlay windows
                    if (!filterPid.HasValue || (w < 120 || h < 120)) return true;
                }

                string owner;
                if (!procNameCache.TryGetValue(pid, out owner))
                {
                    string exePath = GetProcessPath(pid);
                    owner = GetProcessNameSafe(pid, exePath);
                    procNameCache[pid] = owner;
                }

                list.Add(new WindowRecord
                {
                    Hwnd = hwnd,
                    WindowId = hwnd.ToInt64(),
                    Pid = pid,
                    Owner = owner,
                    Title = title,
                    ClassName = cls,
                    OnScreen = visible && !minimized,
                    Minimized = minimized,
                    Rect = rect
                });
                return true;
            }, IntPtr.Zero);

            return list;
        }

        private static List<WindowRecord> GetAppWindows(int pid)
        {
            var wins = EnumerateTopLevelWindows(false, pid);
            if (wins.Count == 0)
            {
                wins = EnumerateTopLevelWindows(true, pid);
            }
            // Stable primary-first order: on-screen -> titled -> larger area -> HWND ascending
            wins.Sort(delegate(WindowRecord a, WindowRecord b)
            {
                if (a.OnScreen != b.OnScreen) return a.OnScreen ? -1 : 1;
                bool aTitled = !string.IsNullOrEmpty(a.Title);
                bool bTitled = !string.IsNullOrEmpty(b.Title);
                if (aTitled != bTitled) return aTitled ? -1 : 1;
                long areaA = (long)Math.Max(0, a.Rect.Right - a.Rect.Left) * Math.Max(0, a.Rect.Bottom - a.Rect.Top);
                long areaB = (long)Math.Max(0, b.Rect.Right - b.Rect.Left) * Math.Max(0, b.Rect.Bottom - b.Rect.Top);
                if (areaA != areaB) return areaB.CompareTo(areaA);
                return a.WindowId.CompareTo(b.WindowId);
            });
            return wins;
        }

        private static WindowRecord SelectWindow(int pid, int? windowIndex, string windowTitle, long? windowId)
        {
            if (windowId.HasValue && windowId.Value != 0)
            {
                IntPtr h = new IntPtr(windowId.Value);
                if (NativeMethods.IsWindow(h))
                {
                    NativeMethods.RECT r;
                    NativeMethods.GetWindowRect(h, out r);
                    uint rp;
                    NativeMethods.GetWindowThreadProcessId(h, out rp);
                    return new WindowRecord
                    {
                        Hwnd = h,
                        WindowId = windowId.Value,
                        Pid = (int)rp,
                        Title = GetWindowTitle(h),
                        ClassName = GetWindowClassName(h),
                        OnScreen = NativeMethods.IsWindowVisible(h) && !NativeMethods.IsIconic(h),
                        Minimized = NativeMethods.IsIconic(h),
                        Rect = r
                    };
                }
            }

            var wins = GetAppWindows(pid);
            if (wins.Count == 0) return null;

            if (!string.IsNullOrEmpty(windowTitle))
            {
                foreach (var w in wins)
                {
                    if (w.Title.IndexOf(windowTitle, StringComparison.OrdinalIgnoreCase) >= 0) return w;
                }
            }
            if (windowIndex.HasValue && windowIndex.Value >= 0 && windowIndex.Value < wins.Count)
            {
                return wins[windowIndex.Value];
            }
            foreach (var w in wins)
            {
                if (w.OnScreen && (w.Rect.Right - w.Rect.Left) >= 30 && (w.Rect.Bottom - w.Rect.Top) >= 30)
                {
                    return w;
                }
            }
            return wins[0];
        }

        private static List<MonitorRecord> GetMonitors()
        {
            var monitors = new List<MonitorRecord>();
            NativeMethods.EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, delegate(IntPtr hMon, IntPtr hdc, ref NativeMethods.RECT lprc, IntPtr data)
            {
                var info = new NativeMethods.MONITORINFOEX();
                info.cbSize = Marshal.SizeOf(typeof(NativeMethods.MONITORINFOEX));
                if (NativeMethods.GetMonitorInfo(hMon, ref info))
                {
                    double scale = 1.0;
                    try
                    {
                        uint dpiX, dpiY;
                        if (NativeMethods.GetDpiForMonitor(hMon, 0, out dpiX, out dpiY) == 0 && dpiX > 0)
                        {
                            scale = Math.Round((dpiX / 96.0) * 100.0) / 100.0;
                        }
                    }
                    catch { }
                    monitors.Add(new MonitorRecord
                    {
                        Handle = hMon,
                        Primary = (info.dwFlags & 1) != 0,
                        Scale = scale,
                        Bounds = info.rcMonitor
                    });
                }
                return true;
            }, IntPtr.Zero);

            monitors.Sort(delegate(MonitorRecord a, MonitorRecord b)
            {
                if (a.Primary != b.Primary) return a.Primary ? -1 : 1;
                if (a.Bounds.Left != b.Bounds.Left) return a.Bounds.Left.CompareTo(b.Bounds.Left);
                return a.Bounds.Top.CompareTo(b.Bounds.Top);
            });
            return monitors;
        }

        // MARK: - UI Automation Helpers

        private static void WakeChromiumAccessibility(IntPtr hwnd)
        {
            try
            {
                IntPtr res;
                // UiaRootObjectId = -25 wakes up Chromium/Electron UIA provider in the background
                NativeMethods.SendMessageTimeout(hwnd, NativeMethods.WM_GETOBJECT, IntPtr.Zero, new IntPtr(-25), NativeMethods.SMTO_ABORTIFHUNG, 250, out res);

                NativeMethods.EnumChildWindows(hwnd, delegate(IntPtr child, IntPtr lp)
                {
                    string cls = GetWindowClassName(child);
                    if (cls.IndexOf("Chrome_RenderWidgetHostHWND", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        cls.IndexOf("Intermediate D3D Window", StringComparison.OrdinalIgnoreCase) >= 0)
                    {
                        IntPtr r2;
                        NativeMethods.SendMessageTimeout(child, NativeMethods.WM_GETOBJECT, IntPtr.Zero, new IntPtr(-25), NativeMethods.SMTO_ABORTIFHUNG, 250, out r2);
                    }
                    return true;
                }, IntPtr.Zero);
            }
            catch { }
        }

        private static string GetRoleName(AutomationElement el)
        {
            try
            {
                ControlType ct = el.Current.ControlType;
                if (ct == null) return "Unknown";
                string prog = ct.ProgrammaticName ?? "";
                if (prog.StartsWith("ControlType.")) return prog.Substring("ControlType.".Length);
                return string.IsNullOrEmpty(prog) ? "Unknown" : prog;
            }
            catch
            {
                return "Unknown";
            }
        }

        private static Dictionary<string, object> GetElementFrame(AutomationElement el)
        {
            try
            {
                System.Windows.Rect r = el.Current.BoundingRectangle;
                if (r.IsEmpty || double.IsNaN(r.X) || double.IsInfinity(r.X) ||
                    double.IsNaN(r.Y) || double.IsInfinity(r.Y) ||
                    double.IsNaN(r.Width) || double.IsInfinity(r.Width) ||
                    double.IsNaN(r.Height) || double.IsInfinity(r.Height) ||
                    r.Width < 0 || r.Height < 0)
                {
                    return null;
                }
                var d = new Dictionary<string, object>();
                d["x"] = Round1(r.X);
                d["y"] = Round1(r.Y);
                d["width"] = Round1(r.Width);
                d["height"] = Round1(r.Height);
                return d;
            }
            catch
            {
                return null;
            }
        }

        private static string GetElementValue(AutomationElement el, int maxLen = 240)
        {
            try
            {
                object patObj;
                if (el.TryGetCurrentPattern(ValuePattern.Pattern, out patObj))
                {
                    var vp = (ValuePattern)patObj;
                    string v = vp.Current.Value;
                    if (!string.IsNullOrEmpty(v))
                    {
                        return v.Length > maxLen ? v.Substring(0, maxLen) + "…" : v;
                    }
                }
            }
            catch { }

            try
            {
                object patObj;
                if (el.TryGetCurrentPattern(TextPattern.Pattern, out patObj))
                {
                    var tp = (TextPattern)patObj;
                    string v = tp.DocumentRange.GetText(maxLen + 1);
                    if (!string.IsNullOrEmpty(v))
                    {
                        v = v.TrimEnd('\r', '\n');
                        if (!string.IsNullOrEmpty(v))
                        {
                            return v.Length > maxLen ? v.Substring(0, maxLen) + "…" : v;
                        }
                    }
                }
            }
            catch { }

            try
            {
                object patObj;
                if (el.TryGetCurrentPattern(TogglePattern.Pattern, out patObj))
                {
                    return ((TogglePattern)patObj).Current.ToggleState.ToString();
                }
            }
            catch { }

            try
            {
                object patObj;
                if (el.TryGetCurrentPattern(RangeValuePattern.Pattern, out patObj))
                {
                    return ((RangeValuePattern)patObj).Current.Value.ToString(CultureInfo.InvariantCulture);
                }
            }
            catch { }

            try
            {
                object patObj;
                if (el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out patObj))
                {
                    if (((SelectionItemPattern)patObj).Current.IsSelected) return "selected";
                }
            }
            catch { }

            return null;
        }

        private static List<string> GetElementActions(AutomationElement el)
        {
            var actions = new List<string>();
            try
            {
                AutomationPattern[] patterns = el.GetSupportedPatterns();
                if (patterns != null)
                {
                    foreach (AutomationPattern p in patterns)
                    {
                        if (p == InvokePattern.Pattern) actions.Add("Invoke");
                        else if (p == ValuePattern.Pattern)
                        {
                            try
                            {
                                object po;
                                if (el.TryGetCurrentPattern(ValuePattern.Pattern, out po) && !((ValuePattern)po).Current.IsReadOnly)
                                {
                                    actions.Add("SetValue");
                                }
                            }
                            catch { }
                        }
                        else if (p == TogglePattern.Pattern) actions.Add("Toggle");
                        else if (p == SelectionItemPattern.Pattern) actions.Add("Select");
                        else if (p == ExpandCollapsePattern.Pattern) actions.Add("ExpandCollapse");
                        else if (p == ScrollItemPattern.Pattern) actions.Add("ScrollIntoView");
                    }
                }
            }
            catch { }

            try
            {
                if (el.Current.IsKeyboardFocusable) actions.Add("Focus");
            }
            catch { }

            return actions;
        }

        private static List<AutomationElement> GetUiaChildren(AutomationElement el)
        {
            var children = new List<AutomationElement>();
            try
            {
                AutomationElement child = TreeWalker.ControlViewWalker.GetFirstChild(el);
                int guard = 0;
                while (child != null && guard < 2000)
                {
                    children.Add(child);
                    child = TreeWalker.ControlViewWalker.GetNextSibling(child);
                    guard++;
                }
            }
            catch { }
            return children;
        }

        private static AutomationElement ResolveElementByPath(int pid, List<long> path)
        {
            if (path == null || path.Count == 0) return null;

            AutomationElement current = null;
            long first = path[0];
            IntPtr maybeHwnd = new IntPtr(first);

            // If path[0] is an existing HWND (preferred stable path), resolve directly
            if (first > 100 && NativeMethods.IsWindow(maybeHwnd))
            {
                try
                {
                    WakeChromiumAccessibility(maybeHwnd);
                    current = AutomationElement.FromHandle(maybeHwnd);
                }
                catch { }
            }

            if (current == null)
            {
                var wins = GetAppWindows(pid);
                if (first >= 0 && first < wins.Count)
                {
                    try
                    {
                        WakeChromiumAccessibility(wins[(int)first].Hwnd);
                        current = AutomationElement.FromHandle(wins[(int)first].Hwnd);
                    }
                    catch { }
                }
            }

            if (current == null) return null;

            for (int i = 1; i < path.Count; i++)
            {
                int idx = (int)path[i];
                if (idx < 0) return null;
                AutomationElement child = null;
                try
                {
                    child = TreeWalker.ControlViewWalker.GetFirstChild(current);
                    int pos = 0;
                    while (child != null && pos < idx)
                    {
                        child = TreeWalker.ControlViewWalker.GetNextSibling(child);
                        pos++;
                    }
                }
                catch
                {
                    return null;
                }
                if (child == null) return null;
                current = child;
            }
            return current;
        }

        // MARK: - Subcommands

        private static void CmdPermissions(Dictionary<string, object> req)
        {
            bool elevated = false;
            try
            {
                using (WindowsIdentity id = WindowsIdentity.GetCurrent())
                {
                    var principal = new WindowsPrincipal(id);
                    elevated = principal.IsInRole(WindowsBuiltInRole.Administrator);
                }
            }
            catch { }

            var res = new Dictionary<string, object>();
            res["ok"] = true;
            res["accessibility"] = true;
            res["screenRecording"] = true;
            res["platform"] = "win32";
            res["elevated"] = elevated;
            EmitJson(res);
        }

        private static void CmdState(Dictionary<string, object> req)
        {
            bool includeAccessory = GetBool(req, "includeAccessory", false);
            var windows = EnumerateTopLevelWindows(includeAccessory);

            var windowsByPid = new Dictionary<int, List<Dictionary<string, object>>>();
            foreach (var w in windows)
            {
                List<Dictionary<string, object>> list;
                if (!windowsByPid.TryGetValue(w.Pid, out list))
                {
                    list = new List<Dictionary<string, object>>();
                    windowsByPid[w.Pid] = list;
                }
                var wd = new Dictionary<string, object>();
                wd["windowId"] = w.WindowId;
                wd["pid"] = w.Pid;
                wd["owner"] = w.Owner;
                wd["title"] = w.Title;
                wd["onScreen"] = w.OnScreen;
                wd["minimized"] = w.Minimized;
                wd["bounds"] = RectToDict(w.Rect);
                list.Add(wd);
            }

            IntPtr fgHwnd = NativeMethods.GetForegroundWindow();
            uint fgRawPid = 0;
            if (fgHwnd != IntPtr.Zero) NativeMethods.GetWindowThreadProcessId(fgHwnd, out fgRawPid);
            int fgPid = (int)fgRawPid;
            string fgExe = fgPid > 0 ? GetProcessPath(fgPid) : "";
            string fgName = fgPid > 0 ? GetProcessNameSafe(fgPid, fgExe) : "";

            var apps = new List<Dictionary<string, object>>();
            foreach (var kv in windowsByPid)
            {
                int pid = kv.Key;
                var winList = kv.Value;
                winList.Sort(delegate(Dictionary<string, object> a, Dictionary<string, object> b)
                {
                    bool aOn = (bool)a["onScreen"];
                    bool bOn = (bool)b["onScreen"];
                    if (aOn != bOn) return aOn ? -1 : 1;
                    bool aTitled = !string.IsNullOrEmpty((string)a["title"]);
                    bool bTitled = !string.IsNullOrEmpty((string)b["title"]);
                    if (aTitled != bTitled) return aTitled ? -1 : 1;
                    var ab = (Dictionary<string, object>)a["bounds"];
                    var bb = (Dictionary<string, object>)b["bounds"];
                    double areaA = Convert.ToDouble(ab["width"]) * Convert.ToDouble(ab["height"]);
                    double areaB = Convert.ToDouble(bb["width"]) * Convert.ToDouble(bb["height"]);
                    if (Math.Abs(areaA - areaB) > 1.0) return areaB.CompareTo(areaA);
                    return Convert.ToInt64(a["windowId"]).CompareTo(Convert.ToInt64(b["windowId"]));
                });
                string exePath = GetProcessPath(pid);
                string procName = GetProcessNameSafe(pid, exePath);
                if (string.IsNullOrEmpty(procName)) continue;

                string bundleId = !string.IsNullOrEmpty(exePath) ? Path.GetFileName(exePath) : (procName + ".exe");
                bool allMin = true;
                foreach (var wd in winList)
                {
                    if ((bool)wd["onScreen"]) { allMin = false; break; }
                }

                var appDict = new Dictionary<string, object>();
                appDict["pid"] = pid;
                appDict["name"] = procName;
                appDict["bundleId"] = bundleId;
                appDict["active"] = (pid == fgPid);
                appDict["hidden"] = allMin;
                appDict["path"] = exePath;
                appDict["windows"] = winList;
                apps.Add(appDict);
            }

            apps.Sort(delegate(Dictionary<string, object> a, Dictionary<string, object> b)
            {
                bool aAct = (bool)a["active"];
                bool bAct = (bool)b["active"];
                if (aAct != bAct) return aAct ? -1 : 1;
                return string.Compare((string)a["name"], (string)b["name"], StringComparison.OrdinalIgnoreCase);
            });

            var monitors = GetMonitors();
            var displays = new List<Dictionary<string, object>>();
            for (int i = 0; i < monitors.Count; i++)
            {
                var m = monitors[i];
                var dd = new Dictionary<string, object>();
                dd["index"] = i;
                dd["displayId"] = i + 1;
                dd["primary"] = m.Primary;
                dd["scale"] = m.Scale;
                dd["bounds"] = RectToDict(m.Bounds);
                displays.Add(dd);
            }

            NativeMethods.POINT pt;
            NativeMethods.GetCursorPos(out pt);
            var mouseDict = new Dictionary<string, object>();
            mouseDict["x"] = (double)pt.X;
            mouseDict["y"] = (double)pt.Y;

            var res = new Dictionary<string, object>();
            res["ok"] = true;
            res["platform"] = "win32";
            res["accessibilityTrusted"] = true;
            res["screenRecordingGranted"] = true;
            res["frontmostApp"] = fgName;
            res["frontmostPid"] = fgPid;
            res["mouse"] = mouseDict;
            res["displays"] = displays;
            res["apps"] = apps;
            res["windowCount"] = windows.Count;
            res["uiaPointClickEnabled"] = IsUiaPointClickEnabled();
            EmitJson(res);
        }

        private sealed class DialogQueueItem
        {
            public AutomationElement Element;
            public List<long> Path;
            public int Depth;
        }

        private static string GetWin32ControlText(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero || !NativeMethods.IsWindow(hwnd)) return "";
            try
            {
                IntPtr lenRes;
                IntPtr okLen = NativeMethods.SendMessageTimeout(hwnd, NativeMethods.WM_GETTEXTLENGTH, IntPtr.Zero, IntPtr.Zero, NativeMethods.SMTO_ABORTIFHUNG, 150, out lenRes);
                int len = (okLen != IntPtr.Zero) ? lenRes.ToInt32() : 0;
                if (len <= 0)
                {
                    int wlen = NativeMethods.GetWindowTextLength(hwnd);
                    if (wlen <= 0) return "";
                    var wsb = new StringBuilder(Math.Min(wlen + 1, 2048));
                    NativeMethods.GetWindowText(hwnd, wsb, wsb.Capacity);
                    return wsb.ToString();
                }
                int cap = Math.Min(len + 1, 2048);
                var sb = new StringBuilder(cap);
                IntPtr gotRes;
                IntPtr okGet = NativeMethods.SendMessageTimeout(hwnd, NativeMethods.WM_GETTEXT, new IntPtr(cap), sb, NativeMethods.SMTO_ABORTIFHUNG, 150, out gotRes);
                if (okGet != IntPtr.Zero) return sb.ToString();
            }
            catch { }
            return "";
        }

        private static string StripWin32Mnemonic(string raw)
        {
            if (string.IsNullOrEmpty(raw)) return "";
            return raw.Replace("&&", "\u0001").Replace("&", "").Replace("\u0001", "&").Trim();
        }

        private static bool PressWin32Button(IntPtr btn)
        {
            if (btn == IntPtr.Zero || !NativeMethods.IsWindow(btn) || !NativeMethods.IsWindowEnabled(btn)) return false;
            IntPtr root = NativeMethods.GetAncestor(btn, NativeMethods.GA_ROOT);
            if (root == IntPtr.Zero || !NativeMethods.IsWindowEnabled(root)) return false;
            IntPtr parent = NativeMethods.GetParent(btn);
            int id = NativeMethods.GetDlgCtrlID(btn);
            if (parent != IntPtr.Zero && id > 0 && id <= 0xFFFF &&
                string.Equals(GetWindowClassName(parent), "#32770", StringComparison.Ordinal))
            {
                return NativeMethods.PostMessage(parent, NativeMethods.WM_COMMAND, new IntPtr(id), btn);
            }
            return NativeMethods.PostMessage(btn, NativeMethods.BM_CLICK, IntPtr.Zero, IntPtr.Zero);
        }

        private static HashSet<long> CollectWin32DialogControls(
            IntPtr dialogHwnd,
            List<Dictionary<string, object>> buttons,
            List<Dictionary<string, object>> textFields,
            List<string> texts)
        {
            var seenHwnds = new HashSet<long>();
            NativeMethods.EnumChildWindows(dialogHwnd, delegate(IntPtr child, IntPtr lp)
            {
                if (!NativeMethods.IsWindowVisible(child)) return true;
                long cidLong = child.ToInt64();
                if (!seenHwnds.Add(cidLong)) return true;

                string ccls = GetWindowClassName(child) ?? "";
                int ctrlId = NativeMethods.GetDlgCtrlID(child);
                string idStr = ctrlId > 0 ? ctrlId.ToString(CultureInfo.InvariantCulture) : "";
                bool enabled = NativeMethods.IsWindowEnabled(child);

                NativeMethods.RECT r;
                Dictionary<string, object> frame = null;
                if (NativeMethods.GetWindowRect(child, out r) && r.Right > r.Left && r.Bottom > r.Top)
                {
                    frame = RectToDict(r);
                }

                if (string.Equals(ccls, "Button", StringComparison.OrdinalIgnoreCase))
                {
                    long style = NativeMethods.GetWindowLongPtr(child, NativeMethods.GWL_STYLE);
                    long btnType = style & 0x0F;
                    // Skip checkboxes (0x02, 0x03, 0x05, 0x06), radio buttons (0x04, 0x09), and GroupBox (0x07)
                    if ((btnType >= 0x02 && btnType <= 0x07) || btnType == 0x09) return true;
                    string label = StripWin32Mnemonic(GetWin32ControlText(child));
                    bool isSplit = (btnType == 0x0C || btnType == 0x0D);
                    bool isDef = (ctrlId == 1 || btnType == 0x01 || btnType == 0x0D || btnType == 0x0F);
                    var b = new Dictionary<string, object>();
                    b["role"] = isSplit ? "SplitButton" : "Button";
                    b["title"] = label;
                    b["enabled"] = enabled;
                    b["isDefault"] = isDef;
                    b["path"] = new List<long> { cidLong };
                    if (!string.IsNullOrEmpty(idStr)) b["identifier"] = idStr;
                    if (frame != null) b["frame"] = frame;
                    buttons.Add(b);
                }
                else if (string.Equals(ccls, "Edit", StringComparison.OrdinalIgnoreCase) ||
                         ccls.IndexOf("RichEdit", StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    string val = GetWin32ControlText(child);
                    var tf = new Dictionary<string, object>();
                    tf["role"] = "Edit";
                    tf["title"] = (ctrlId == 1001 || ctrlId == 1148) ? "File name:" : "";
                    tf["value"] = val ?? "";
                    tf["enabled"] = enabled;
                    tf["path"] = new List<long> { cidLong };
                    if (!string.IsNullOrEmpty(idStr)) tf["identifier"] = idStr;
                    if (frame != null) tf["frame"] = frame;
                    textFields.Add(tf);
                }
                else if (string.Equals(ccls, "Static", StringComparison.OrdinalIgnoreCase) && texts.Count < 6)
                {
                    long style = NativeMethods.GetWindowLongPtr(child, NativeMethods.GWL_STYLE);
                    bool noPrefix = (style & 0x80) != 0; // SS_NOPREFIX
                    string rawText = GetWin32ControlText(child);
                    string clean = noPrefix ? rawText.Trim() : StripWin32Mnemonic(rawText);
                    if (!string.IsNullOrEmpty(clean) && clean.Length <= 160 && !texts.Contains(clean))
                    {
                        texts.Add(clean);
                    }
                }
                return true;
            }, IntPtr.Zero);
            return seenHwnds;
        }

        private static void CmdDialogState(Dictionary<string, object> req)
        {
            int? pidOpt = GetNullableInt(req, "pid");
            if (!pidOpt.HasValue) EmitError("Missing required parameter: pid", "ERR_INVALID_ARGS");
            int pid = pidOpt.Value;
            var sw = Stopwatch.StartNew();
            const long budgetMs = 1200;

            // Enumerate all visible top-level windows so cross-process dialogs owned by `pid`
            // (e.g. Chrome's utility-process #32770 Save/Open file picker) are also captured.
            var allWins = EnumerateTopLevelWindows(true, null);
            var dialogsOut = new List<Dictionary<string, object>>();

            for (int wIdx = 0; wIdx < allWins.Count; wIdx++)
            {
                if (sw.ElapsedMilliseconds >= budgetMs) break;
                var w = allWins[wIdx];
                if (!w.OnScreen) continue;

                IntPtr ownerHwnd = NativeMethods.GetWindow(w.Hwnd, NativeMethods.GW_OWNER);
                uint ownerPid = 0;
                if (ownerHwnd != IntPtr.Zero)
                {
                    NativeMethods.GetWindowThreadProcessId(ownerHwnd, out ownerPid);
                }
                bool belongsToTarget = (w.Pid == pid) || (ownerHwnd != IntPtr.Zero && (int)ownerPid == pid);
                if (!belongsToTarget) continue;

                string cls = GetWindowClassName(w.Hwnd) ?? "";
                bool isStandardDialog = string.Equals(cls, "#32770", StringComparison.Ordinal);
                bool ownerDisabled = (ownerHwnd != IntPtr.Zero) && !NativeMethods.IsWindowEnabled(ownerHwnd);
                bool isModal = false;
                AutomationElement rootEl = null;

                // Fast check for #32770 modal dialogs without waiting on UIA if owner is already disabled
                if (!(isStandardDialog && ownerDisabled))
                {
                    try
                    {
                        rootEl = AutomationElement.FromHandle(w.Hwnd);
                        if (rootEl != null)
                        {
                            object modalObj = rootEl.GetCurrentPropertyValue(WindowPattern.IsModalProperty, true);
                            if (modalObj is bool && (bool)modalObj) isModal = true;
                        }
                    }
                    catch { }
                }

                // Require true modality: either UIA IsModal or a #32770 dialog whose owner window is disabled
                // (avoids false positives on non-modal Find boxes or standalone #32770 main windows).
                if (!isModal && !(isStandardDialog && ownerDisabled)) continue;

                var buttons = new List<Dictionary<string, object>>();
                var textFields = new List<Dictionary<string, object>>();
                var texts = new List<string>();
                var rootPath = new List<long> { w.WindowId };
                bool truncated = false;

                // For standard Win32 #32770 dialogs (Save/Open, MessageBox, overwrite prompts),
                // enumerate Win32 child HWNDs directly (~0.5ms). .NET 4 UIA2 often reports all
                // #32770 standard child controls as ControlType.Pane, starving buttons & filename fields.
                var win32CollectedHwnds = new HashSet<long>();
                if (isStandardDialog)
                {
                    win32CollectedHwnds = CollectWin32DialogControls(w.Hwnd, buttons, textFields, texts);
                }

                bool needUiaWalk = !isStandardDialog || buttons.Count == 0 || (textFields.Count == 0 && texts.Count == 0);
                if (needUiaWalk)
                {
                    if (rootEl == null)
                    {
                        try { rootEl = AutomationElement.FromHandle(w.Hwnd); } catch { }
                    }
                    if (rootEl != null)
                    {
                        var dlgSw = Stopwatch.StartNew();
                        const long perDialogBudgetMs = 900;
                        int visited = 0;

                        var seenBtnIds = new HashSet<string>();
                        for (int bi = 0; bi < buttons.Count; bi++)
                        {
                            string bid = buttons[bi].ContainsKey("identifier") ? (buttons[bi]["identifier"] as string ?? "") : "";
                            if (!string.IsNullOrEmpty(bid)) seenBtnIds.Add(bid);
                        }
                        var seenTfIds = new HashSet<string>();
                        for (int ti = 0; ti < textFields.Count; ti++)
                        {
                            string tid = textFields[ti].ContainsKey("identifier") ? (textFields[ti]["identifier"] as string ?? "") : "";
                            if (!string.IsNullOrEmpty(tid)) seenTfIds.Add(tid);
                        }

                        // Breadth-first search and skip file-list containers so buttons/filename are never starved
                        var queue = new Queue<DialogQueueItem>();
                        queue.Enqueue(new DialogQueueItem { Element = rootEl, Path = rootPath, Depth = 0 });

                        while (queue.Count > 0)
                        {
                            if (visited >= 260 || dlgSw.ElapsedMilliseconds >= perDialogBudgetMs)
                            {
                                truncated = true;
                                break;
                            }
                            DialogQueueItem cur = queue.Dequeue();
                            visited++;

                            string ctrlName = "";
                            string name = "";
                            string autoId = "";
                            string val = "";
                            bool enabled = true;
                            long nativeHwndVal = 0;
                            Dictionary<string, object> frame = null;

                            try
                            {
                                ControlType ct = cur.Element.Current.ControlType;
                                if (ct != null)
                                {
                                    string prog = ct.ProgrammaticName ?? "";
                                    ctrlName = prog.StartsWith("ControlType.") ? prog.Substring("ControlType.".Length) : prog;
                                }
                                name = cur.Element.Current.Name ?? "";
                                autoId = cur.Element.Current.AutomationId ?? "";
                                enabled = cur.Element.Current.IsEnabled;
                                try { nativeHwndVal = cur.Element.Current.NativeWindowHandle; } catch { }
                                System.Windows.Rect r = cur.Element.Current.BoundingRectangle;
                                if (!r.IsEmpty && !double.IsNaN(r.X) && !double.IsInfinity(r.X) &&
                                    !double.IsNaN(r.Y) && !double.IsInfinity(r.Y) &&
                                    !double.IsNaN(r.Width) && !double.IsInfinity(r.Width) &&
                                    !double.IsNaN(r.Height) && !double.IsInfinity(r.Height) &&
                                    r.Width > 0 && r.Height > 0)
                                {
                                    frame = new Dictionary<string, object>
                                    {
                                        { "x", Round1(r.X) },
                                        { "y", Round1(r.Y) },
                                        { "width", Round1(r.Width) },
                                        { "height", Round1(r.Height) }
                                    };
                                }
                            }
                            catch { }

                            bool alreadyViaWin32 = (nativeHwndVal != 0 && win32CollectedHwnds.Contains(nativeHwndVal));
                            if (ctrlName == "Button" || ctrlName == "SplitButton")
                            {
                                if (!alreadyViaWin32 &&
                                    !string.Equals(autoId, "DropDown", StringComparison.OrdinalIgnoreCase) &&
                                    (string.IsNullOrEmpty(autoId) || !seenBtnIds.Contains(autoId)))
                                {
                                    var b = new Dictionary<string, object>();
                                    b["role"] = ctrlName;
                                    b["title"] = name;
                                    b["enabled"] = enabled;
                                    b["isDefault"] = (autoId == "1");
                                    b["path"] = new List<long>(cur.Path);
                                    if (!string.IsNullOrEmpty(autoId)) { b["identifier"] = autoId; seenBtnIds.Add(autoId); }
                                    if (frame != null) b["frame"] = frame;
                                    buttons.Add(b);
                                }
                            }
                            else if (ctrlName == "Edit" || ctrlName == "ComboBox")
                            {
                                if (!alreadyViaWin32 && (string.IsNullOrEmpty(autoId) || !seenTfIds.Contains(autoId)))
                                {
                                    try
                                    {
                                        object vpObj;
                                        if (cur.Element.TryGetCurrentPattern(ValuePattern.Pattern, out vpObj))
                                        {
                                            val = ((ValuePattern)vpObj).Current.Value ?? "";
                                        }
                                    }
                                    catch { }
                                    var tf = new Dictionary<string, object>();
                                    tf["role"] = ctrlName;
                                    tf["title"] = name;
                                    tf["value"] = val;
                                    tf["enabled"] = enabled;
                                    tf["path"] = new List<long>(cur.Path);
                                    if (!string.IsNullOrEmpty(autoId)) { tf["identifier"] = autoId; seenTfIds.Add(autoId); }
                                    if (frame != null) tf["frame"] = frame;
                                    textFields.Add(tf);
                                }
                            }
                            else if (ctrlName == "Text" && texts.Count < 6)
                            {
                                string clean = (name ?? "").Trim();
                                if (!string.IsNullOrEmpty(clean) && clean.Length <= 160 && !texts.Contains(clean))
                                {
                                    texts.Add(clean);
                                }
                            }

                            if (cur.Depth >= 7 || ctrlName == "List" || ctrlName == "Tree" || ctrlName == "DataGrid" || ctrlName == "Table" || ctrlName == "Header")
                            {
                                continue;
                            }
                            var children = GetUiaChildren(cur.Element);
                            for (int i = 0; i < children.Count; i++)
                            {
                                var nextPath = new List<long>(cur.Path);
                                nextPath.Add(i);
                                queue.Enqueue(new DialogQueueItem { Element = children[i], Path = nextPath, Depth = cur.Depth + 1 });
                            }
                        }
                    }
                }

                bool hasFilenameControl = false;
                for (int tfi = 0; tfi < textFields.Count; tfi++)
                {
                    var tf = textFields[tfi];
                    string id = tf.ContainsKey("identifier") ? (tf["identifier"] as string ?? "") : "";
                    string tTitle = (tf["title"] as string ?? "").ToLowerInvariant();
                    if (id == "1148" || id == "1001" || tTitle.Contains("file name") || tTitle.Contains("파일 이름"))
                    {
                        hasFilenameControl = true;
                        break;
                    }
                }

                var dObj = new Dictionary<string, object>();
                dObj["kind"] = (isStandardDialog && hasFilenameControl) ? "file_dialog" : "dialog";
                dObj["pid"] = w.Pid;
                dObj["windowIndex"] = wIdx;
                dObj["windowId"] = w.WindowId;
                dObj["className"] = cls;
                dObj["title"] = w.Title ?? "";
                dObj["path"] = rootPath;
                dObj["frame"] = RectToDict(w.Rect);
                dObj["truncated"] = truncated;
                dObj["texts"] = texts;
                dObj["buttons"] = buttons;
                dObj["textFields"] = textFields;
                dialogsOut.Add(dObj);
            }

            var res = new Dictionary<string, object>();
            res["ok"] = true;
            res["pid"] = pid;
            res["open"] = dialogsOut.Count > 0;
            res["count"] = dialogsOut.Count;
            res["elapsedMs"] = sw.ElapsedMilliseconds;
            res["dialogs"] = dialogsOut;
            EmitJson(res);
        }

        private static CacheRequest CreateSnapshotCacheRequest(TreeScope scope)
        {
            var cr = new CacheRequest();
            cr.AutomationElementMode = AutomationElementMode.Full;
            cr.TreeFilter = Automation.ControlViewCondition;
            cr.TreeScope = scope;
            cr.Add(AutomationElement.ControlTypeProperty);
            cr.Add(AutomationElement.NameProperty);
            cr.Add(AutomationElement.HelpTextProperty);
            cr.Add(AutomationElement.AutomationIdProperty);
            cr.Add(AutomationElement.ClassNameProperty);
            cr.Add(AutomationElement.IsEnabledProperty);
            cr.Add(AutomationElement.HasKeyboardFocusProperty);
            cr.Add(AutomationElement.IsKeyboardFocusableProperty);
            cr.Add(AutomationElement.BoundingRectangleProperty);
            cr.Add(AutomationElement.IsInvokePatternAvailableProperty);
            cr.Add(AutomationElement.IsValuePatternAvailableProperty);
            cr.Add(AutomationElement.IsTextPatternAvailableProperty);
            cr.Add(AutomationElement.IsTogglePatternAvailableProperty);
            cr.Add(AutomationElement.IsSelectionItemPatternAvailableProperty);
            cr.Add(AutomationElement.IsExpandCollapsePatternAvailableProperty);
            cr.Add(AutomationElement.IsScrollItemPatternAvailableProperty);
            cr.Add(AutomationElement.IsRangeValuePatternAvailableProperty);
            cr.Add(ValuePattern.ValueProperty);
            cr.Add(ValuePattern.IsReadOnlyProperty);
            cr.Add(TogglePattern.ToggleStateProperty);
            cr.Add(RangeValuePattern.ValueProperty);
            cr.Add(SelectionItemPattern.IsSelectedProperty);
            return cr;
        }

        private static object GetCachedPropSafe(AutomationElement el, AutomationProperty prop)
        {
            try
            {
                object v = el.GetCachedPropertyValue(prop, true);
                if (v == null || v == AutomationElement.NotSupported) return null;
                return v;
            }
            catch
            {
                return null;
            }
        }

        private static void CmdSnapshot(Dictionary<string, object> req)
        {
            int? pidOpt = GetNullableInt(req, "pid");
            if (!pidOpt.HasValue)
            {
                EmitError("Missing required parameter: pid", "ERR_INVALID_ARGS");
                return;
            }
            int pid = pidOpt.Value;
            int maxDepth = GetInt(req, "maxDepth", 12);
            int maxElements = Math.Max(1, GetInt(req, "maxElements", 450));
            int maxVisitedNodes = Math.Max(1, GetInt(req, "maxVisitedNodes", 3500));
            int budgetMs = Math.Max(250, GetInt(req, "budgetMs", 3500));
            bool interactiveOnly = GetBool(req, "interactiveOnly", false);
            int? targetWindowIndex = GetNullableInt(req, "windowIndex");
            string targetWindowTitle = GetString(req, "windowTitle");
            long? targetWindowId = GetNullableLong(req, "windowId");
            string filterRaw = GetString(req, "filter");
            string filterNeedle = string.IsNullOrEmpty(filterRaw) ? "" : filterRaw.Trim().ToLowerInvariant();
            var roleFilters = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            if (req.ContainsKey("roles") && req["roles"] is System.Collections.IEnumerable && !(req["roles"] is string))
            {
                foreach (object item in (System.Collections.IEnumerable)req["roles"])
                {
                    if (item == null) continue;
                    string r = item.ToString().Trim();
                    if (string.IsNullOrEmpty(r)) continue;
                    roleFilters.Add(r);
                    if (r.StartsWith("AX", StringComparison.OrdinalIgnoreCase) && r.Length > 2)
                    {
                        roleFilters.Add(r.Substring(2));
                    }
                }
            }
            var sw = System.Diagnostics.Stopwatch.StartNew();

            var wins = GetAppWindows(pid);
            var windowSummaries = new List<Dictionary<string, object>>();
            var selectedIndices = new List<int>();

            for (int i = 0; i < wins.Count; i++)
            {
                var w = wins[i];
                var ws = new Dictionary<string, object>();
                ws["index"] = i;
                ws["windowId"] = w.WindowId;
                ws["title"] = w.Title;
                ws["subrole"] = w.ClassName;
                ws["minimized"] = w.Minimized;
                ws["main"] = (i == 0);
                ws["frame"] = RectToDict(w.Rect);
                windowSummaries.Add(ws);

                if (targetWindowId.HasValue)
                {
                    if (w.WindowId == targetWindowId.Value) selectedIndices.Add(i);
                }
                else if (targetWindowIndex.HasValue)
                {
                    if (i == targetWindowIndex.Value) selectedIndices.Add(i);
                }
                else if (!string.IsNullOrEmpty(targetWindowTitle))
                {
                    if (w.Title.IndexOf(targetWindowTitle, StringComparison.OrdinalIgnoreCase) >= 0) selectedIndices.Add(i);
                }
            }

            if (selectedIndices.Count == 0 && wins.Count > 0)
            {
                for (int i = 0; i < wins.Count && selectedIndices.Count < 3; i++)
                {
                    if (!wins[i].Minimized) selectedIndices.Add(i);
                }
                if (selectedIndices.Count == 0) selectedIndices.Add(0);
            }

            var elements = new List<Dictionary<string, object>>();
            int refCounter = 0;
            int visitedCount = 0;
            bool truncated = false;
            string truncationReason = null;

            CacheRequest rootCacheReq = CreateSnapshotCacheRequest(TreeScope.Element | TreeScope.Children);
            CacheRequest childrenCacheReq = CreateSnapshotCacheRequest(TreeScope.Children);

            Func<int, string> getLimitReason = delegate(int curElemCount)
            {
                if (curElemCount >= maxElements) return "maxElements";
                if (visitedCount >= maxVisitedNodes) return "maxVisitedNodes";
                if (sw.ElapsedMilliseconds >= budgetMs) return "budgetMs";
                return null;
            };

            Action<AutomationElement, List<long>, int, bool, bool, List<Dictionary<string, object>>> traverse = null;
            traverse = delegate(AutomationElement el, List<long> curPath, int depth, bool hasCachedProps, bool hasCachedChildren, List<Dictionary<string, object>> targetList)
            {
                string lim = getLimitReason(targetList.Count);
                if (lim != null)
                {
                    truncated = true;
                    if (truncationReason == null) truncationReason = lim;
                    return;
                }
                if (depth > maxDepth) return;
                visitedCount++;

                string role = "Unknown";
                string title = null;
                string desc = null;
                string identifier = null;
                string subrole = null;
                bool enabled = true;
                bool focused = false;
                string val = null;
                Dictionary<string, object> frame = null;
                var actions = new List<string>();

                if (hasCachedProps)
                {
                    ControlType ct = GetCachedPropSafe(el, AutomationElement.ControlTypeProperty) as ControlType;
                    if (ct != null)
                    {
                        string prog = ct.ProgrammaticName ?? "";
                        role = prog.StartsWith("ControlType.") ? prog.Substring("ControlType.".Length) : (string.IsNullOrEmpty(prog) ? "Unknown" : prog);
                    }
                    string n = GetCachedPropSafe(el, AutomationElement.NameProperty) as string;
                    if (!string.IsNullOrEmpty(n)) title = n;
                    string ht = GetCachedPropSafe(el, AutomationElement.HelpTextProperty) as string;
                    if (!string.IsNullOrEmpty(ht)) desc = ht;
                    string aid = GetCachedPropSafe(el, AutomationElement.AutomationIdProperty) as string;
                    if (!string.IsNullOrEmpty(aid)) identifier = aid;
                    string cls = GetCachedPropSafe(el, AutomationElement.ClassNameProperty) as string;
                    if (!string.IsNullOrEmpty(cls)) subrole = cls;

                    object enObj = GetCachedPropSafe(el, AutomationElement.IsEnabledProperty);
                    if (enObj is bool) enabled = (bool)enObj;
                    object focObj = GetCachedPropSafe(el, AutomationElement.HasKeyboardFocusProperty);
                    if (focObj is bool) focused = (bool)focObj;

                    object rectObj = GetCachedPropSafe(el, AutomationElement.BoundingRectangleProperty);
                    if (rectObj is System.Windows.Rect)
                    {
                        System.Windows.Rect r = (System.Windows.Rect)rectObj;
                        if (!r.IsEmpty && !double.IsNaN(r.X) && !double.IsInfinity(r.X) &&
                            !double.IsNaN(r.Y) && !double.IsInfinity(r.Y) &&
                            !double.IsNaN(r.Width) && !double.IsInfinity(r.Width) &&
                            !double.IsNaN(r.Height) && !double.IsInfinity(r.Height) &&
                            r.Width >= 0 && r.Height >= 0)
                        {
                            frame = new Dictionary<string, object>();
                            frame["x"] = Round1(r.X);
                            frame["y"] = Round1(r.Y);
                            frame["width"] = Round1(r.Width);
                            frame["height"] = Round1(r.Height);
                        }
                    }

                    bool canInvoke = (GetCachedPropSafe(el, AutomationElement.IsInvokePatternAvailableProperty) as bool?) == true;
                    bool canValue = (GetCachedPropSafe(el, AutomationElement.IsValuePatternAvailableProperty) as bool?) == true;
                    bool canText = (GetCachedPropSafe(el, AutomationElement.IsTextPatternAvailableProperty) as bool?) == true;
                    bool canToggle = (GetCachedPropSafe(el, AutomationElement.IsTogglePatternAvailableProperty) as bool?) == true;
                    bool canSelect = (GetCachedPropSafe(el, AutomationElement.IsSelectionItemPatternAvailableProperty) as bool?) == true;
                    bool canExpand = (GetCachedPropSafe(el, AutomationElement.IsExpandCollapsePatternAvailableProperty) as bool?) == true;
                    bool canScroll = (GetCachedPropSafe(el, AutomationElement.IsScrollItemPatternAvailableProperty) as bool?) == true;
                    bool canRange = (GetCachedPropSafe(el, AutomationElement.IsRangeValuePatternAvailableProperty) as bool?) == true;
                    bool canFocus = (GetCachedPropSafe(el, AutomationElement.IsKeyboardFocusableProperty) as bool?) == true;

                    if (canInvoke) actions.Add("Invoke");
                    if (canValue)
                    {
                        bool? isRo = GetCachedPropSafe(el, ValuePattern.IsReadOnlyProperty) as bool?;
                        if (!isRo.HasValue)
                        {
                            try
                            {
                                object po;
                                if (el.TryGetCurrentPattern(ValuePattern.Pattern, out po))
                                {
                                    isRo = ((ValuePattern)po).Current.IsReadOnly;
                                }
                            }
                            catch { }
                        }
                        if (isRo.HasValue && !isRo.Value) actions.Add("SetValue");
                        string vpVal = GetCachedPropSafe(el, ValuePattern.ValueProperty) as string;
                        if (!string.IsNullOrEmpty(vpVal))
                        {
                            val = vpVal.Length > 240 ? vpVal.Substring(0, 240) + "…" : vpVal;
                        }
                    }
                    // Preserve original ValuePattern -> TextPattern -> Toggle -> Range -> SelectionItem priority
                    if (val == null && canText)
                    {
                        try
                        {
                            object patObj;
                            if (el.TryGetCurrentPattern(TextPattern.Pattern, out patObj))
                            {
                                string tv = ((TextPattern)patObj).DocumentRange.GetText(241);
                                if (!string.IsNullOrEmpty(tv))
                                {
                                    tv = tv.TrimEnd('\r', '\n');
                                    if (!string.IsNullOrEmpty(tv)) val = tv.Length > 240 ? tv.Substring(0, 240) + "…" : tv;
                                }
                            }
                        }
                        catch { }
                    }
                    if (canToggle)
                    {
                        actions.Add("Toggle");
                        if (val == null)
                        {
                            object ts = GetCachedPropSafe(el, TogglePattern.ToggleStateProperty);
                            if (ts != null) val = ts.ToString();
                        }
                    }
                    if (canSelect)
                    {
                        actions.Add("Select");
                        if (val == null && (GetCachedPropSafe(el, SelectionItemPattern.IsSelectedProperty) as bool?) == true)
                        {
                            val = "selected";
                        }
                    }
                    if (canExpand) actions.Add("ExpandCollapse");
                    if (canScroll) actions.Add("ScrollIntoView");
                    if (canRange && val == null)
                    {
                        object rv = GetCachedPropSafe(el, RangeValuePattern.ValueProperty);
                        if (rv is double) val = ((double)rv).ToString(CultureInfo.InvariantCulture);
                    }
                    if (canFocus) actions.Add("Focus");
                }
                else
                {
                    role = GetRoleName(el);
                    try { string n = el.Current.Name; if (!string.IsNullOrEmpty(n)) title = n; } catch { }
                    try { string ht = el.Current.HelpText; if (!string.IsNullOrEmpty(ht)) desc = ht; } catch { }
                    try { string aid = el.Current.AutomationId; if (!string.IsNullOrEmpty(aid)) identifier = aid; } catch { }
                    try { string cls = el.Current.ClassName; if (!string.IsNullOrEmpty(cls)) subrole = cls; } catch { }
                    try { enabled = el.Current.IsEnabled; } catch { }
                    try { focused = el.Current.HasKeyboardFocus; } catch { }
                    val = GetElementValue(el, 240);
                    frame = GetElementFrame(el);
                    actions = GetElementActions(el);
                }

                bool hasText = !string.IsNullOrEmpty(title) || !string.IsNullOrEmpty(desc) || !string.IsNullOrEmpty(val);
                bool hasAction = false;
                foreach (string a in actions)
                {
                    if (ActionableActionNames.Contains(a)) { hasAction = true; break; }
                }
                bool isInteractiveRole = InteractiveRoles.Contains(role);
                bool isInteractive = hasAction || isInteractiveRole || focused;

                bool hasSize = true;
                if (frame != null)
                {
                    double fw = (double)frame["width"];
                    double fh = (double)frame["height"];
                    hasSize = fw > 0 && fh > 0;
                }

                bool roleMatchesFilter = (roleFilters.Count == 0) || roleFilters.Contains(role);
                bool shouldInclude;
                if (!roleMatchesFilter)
                {
                    shouldInclude = false;
                }
                else if (!hasSize && role != "Window" && role != "MenuItem")
                {
                    shouldInclude = false;
                }
                else if (interactiveOnly)
                {
                    shouldInclude = hasAction || (isInteractiveRole && (hasText || role == "Edit" || role == "Document" || role == "CheckBox" || role == "ComboBox"));
                }
                else
                {
                    shouldInclude = role == "Window" || hasAction || hasText || isInteractiveRole || focused;
                }

                if (shouldInclude && !string.IsNullOrEmpty(filterNeedle))
                {
                    string hay = ((title ?? "") + " " + (desc ?? "") + " " + (val ?? "") + " " + (identifier ?? "")).ToLowerInvariant();
                    if (hay.IndexOf(filterNeedle, StringComparison.Ordinal) < 0)
                    {
                        shouldInclude = false;
                    }
                }

                if (shouldInclude)
                {
                    refCounter++;
                    var node = new Dictionary<string, object>();
                    node["ref"] = "@e" + refCounter;
                    node["path"] = new List<long>(curPath);
                    node["role"] = role;
                    node["depth"] = depth;
                    node["enabled"] = enabled;
                    node["focused"] = focused;
                    node["interactive"] = isInteractive;
                    if (!string.IsNullOrEmpty(subrole)) node["subrole"] = subrole;
                    if (!string.IsNullOrEmpty(title)) node["title"] = title;
                    if (!string.IsNullOrEmpty(desc)) node["description"] = desc;
                    if (!string.IsNullOrEmpty(val)) node["value"] = val;
                    if (!string.IsNullOrEmpty(identifier)) node["identifier"] = identifier;
                    if (frame != null) node["frame"] = frame;
                    if (actions.Count > 0) node["actions"] = actions;
                    targetList.Add(node);
                }

                if (depth >= maxDepth) return;

                string preChildLim = getLimitReason(targetList.Count);
                AutomationElementCollection cachedKids = null;
                if (hasCachedChildren)
                {
                    try { cachedKids = el.CachedChildren; } catch { cachedKids = null; }
                }
                else if (preChildLim == null)
                {
                    try
                    {
                        AutomationElement updated = el.GetUpdatedCache(childrenCacheReq);
                        if (updated != null) cachedKids = updated.CachedChildren;
                    }
                    catch { cachedKids = null; }
                }

                if (cachedKids != null)
                {
                    if (preChildLim != null)
                    {
                        if (cachedKids.Count > 0)
                        {
                            truncated = true;
                            if (truncationReason == null) truncationReason = preChildLim;
                        }
                        return;
                    }
                    if (cachedKids.Count > 2000)
                    {
                        truncated = true;
                        if (truncationReason == null) truncationReason = "maxChildren";
                    }
                    int childCount = Math.Min(cachedKids.Count, 2000);
                    for (int i = 0; i < childCount; i++)
                    {
                        string childLim = getLimitReason(targetList.Count);
                        if (childLim != null)
                        {
                            truncated = true;
                            if (truncationReason == null) truncationReason = childLim;
                            break;
                        }
                        var nextPath = new List<long>(curPath);
                        nextPath.Add(i);
                        traverse(cachedKids[i], nextPath, depth + 1, true, false, targetList);
                    }
                }
                else
                {
                    if (preChildLim != null)
                    {
                        // Check cheaply if at least one child exists before flagging truncation
                        try
                        {
                            if (TreeWalker.ControlViewWalker.GetFirstChild(el) != null)
                            {
                                truncated = true;
                                if (truncationReason == null) truncationReason = preChildLim;
                            }
                        }
                        catch { }
                        return;
                    }
                    var children = GetUiaChildren(el);
                    for (int i = 0; i < children.Count; i++)
                    {
                        string childLim = getLimitReason(targetList.Count);
                        if (childLim != null)
                        {
                            truncated = true;
                            if (truncationReason == null) truncationReason = childLim;
                            break;
                        }
                        var nextPath = new List<long>(curPath);
                        nextPath.Add(i);
                        traverse(children[i], nextPath, depth + 1, false, false, targetList);
                    }
                }
            };

            foreach (int idx in selectedIndices)
            {
                if (idx >= 0 && idx < wins.Count)
                {
                    string outerLim = getLimitReason(elements.Count);
                    if (outerLim != null)
                    {
                        truncated = true;
                        if (truncationReason == null) truncationReason = outerLim;
                        break;
                    }
                    IntPtr hwnd = wins[idx].Hwnd;
                    WakeChromiumAccessibility(hwnd);
                    try
                    {
                        AutomationElement root = null;
                        bool rootCached = false;
                        try
                        {
                            using (rootCacheReq.Activate())
                            {
                                root = AutomationElement.FromHandle(hwnd);
                                rootCached = (root != null);
                            }
                        }
                        catch
                        {
                            root = AutomationElement.FromHandle(hwnd);
                            rootCached = false;
                        }
                        if (root != null)
                        {
                            int beforeCount = elements.Count;
                            int visitedBefore = visitedCount;
                            bool truncBefore = truncated;
                            string reasonBefore = truncationReason;
                            traverse(root, new List<long> { wins[idx].WindowId }, 0, rootCached, rootCached, elements);
                            int visitedDelta = visitedCount - visitedBefore;
                            int firstAdded = elements.Count - beforeCount;

                            // Chromium/Electron sometimes populates UIA tree asynchronously right after first wake.
                            // Judge by raw pre-filter visitedDelta (NOT filtered element count) and preserve first-pass results if retry yields less.
                            if (visitedDelta <= 2 &&
                                wins[idx].ClassName.IndexOf("Chrome", StringComparison.OrdinalIgnoreCase) >= 0 &&
                                getLimitReason(elements.Count) == null)
                            {
                                Thread.Sleep(180);
                                if (getLimitReason(elements.Count) == null)
                                {
                                    AutomationElement retryRoot = null;
                                    bool retryCached = false;
                                    try
                                    {
                                        using (rootCacheReq.Activate())
                                        {
                                            retryRoot = AutomationElement.FromHandle(hwnd);
                                            retryCached = (retryRoot != null);
                                        }
                                    }
                                    catch
                                    {
                                        retryRoot = AutomationElement.FromHandle(hwnd);
                                        retryCached = false;
                                    }
                                    if (retryRoot != null)
                                    {
                                        var retryList = new List<Dictionary<string, object>>();
                                        int savedRef = refCounter;
                                        refCounter = beforeCount;
                                        int retryVisitedBefore = visitedCount;
                                        bool savedTrunc = truncated;
                                        string savedReason = truncationReason;
                                        truncated = truncBefore;
                                        truncationReason = reasonBefore;

                                        traverse(retryRoot, new List<long> { wins[idx].WindowId }, 0, retryCached, retryCached, retryList);
                                        int retryVisitedDelta = visitedCount - retryVisitedBefore;
                                        if (retryVisitedDelta > visitedDelta || retryList.Count > firstAdded)
                                        {
                                            elements.RemoveRange(beforeCount, firstAdded);
                                            elements.AddRange(retryList);
                                        }
                                        else
                                        {
                                            refCounter = savedRef;
                                            truncated = savedTrunc;
                                            truncationReason = savedReason;
                                        }
                                    }
                                }
                            }
                        }
                    }
                    catch { }
                }
            }

            Dictionary<string, object> focusedInfo = null;
            try
            {
                AutomationElement focusedEl = AutomationElement.FocusedElement;
                if (focusedEl != null && focusedEl.Current.ProcessId == pid)
                {
                    focusedInfo = new Dictionary<string, object>();
                    focusedInfo["role"] = GetRoleName(focusedEl);
                    focusedInfo["title"] = focusedEl.Current.Name ?? "";
                    focusedInfo["description"] = focusedEl.Current.HelpText ?? "";
                    focusedInfo["value"] = GetElementValue(focusedEl, 200) ?? "";
                    focusedInfo["frame"] = GetElementFrame(focusedEl);
                }
            }
            catch { }

            string exePath = GetProcessPath(pid);
            string appName = GetProcessNameSafe(pid, exePath);
            string bundleId = !string.IsNullOrEmpty(exePath) ? Path.GetFileName(exePath) : (appName + ".exe");
            IntPtr fgHwnd = NativeMethods.GetForegroundWindow();
            uint fgPid = 0;
            if (fgHwnd != IntPtr.Zero) NativeMethods.GetWindowThreadProcessId(fgHwnd, out fgPid);

            var res = new Dictionary<string, object>();
            res["ok"] = true;
            res["pid"] = pid;
            res["appName"] = appName;
            res["bundleId"] = bundleId;
            res["active"] = ((int)fgPid == pid);
            res["windows"] = windowSummaries;
            res["selectedWindowIndices"] = selectedIndices;
            res["focusedElement"] = focusedInfo;
            res["truncated"] = truncated;
            if (truncationReason != null) res["truncationReason"] = truncationReason;
            res["visitedCount"] = visitedCount;
            res["elapsedMs"] = (int)sw.ElapsedMilliseconds;
            res["elementCount"] = elements.Count;
            res["elements"] = elements;
            EmitJson(res);
        }

        private static void CmdAxAction(Dictionary<string, object> req)
        {
            int? pidOpt = GetNullableInt(req, "pid");
            var path = GetLongList(req, "path");
            string action = GetString(req, "action");

            if (!pidOpt.HasValue || path.Count == 0 || string.IsNullOrEmpty(action))
            {
                EmitError("Missing pid, path, or action", "ERR_INVALID_ARGS");
                return;
            }

            AutomationElement el = ResolveElementByPath(pidOpt.Value, path);
            if (el == null)
            {
                EmitError("Element no longer exists at UIA path. Run app.snapshot() again.", "ERR_STALE_ELEMENT");
                return;
            }

            var frame = GetElementFrame(el);
            var actions = GetElementActions(el);
            bool guardFg = GetBool(req, "guardForeground", true);
            bool isMutating = (action != "inspect");
            IntPtr prevFg = (isMutating && guardFg) ? NativeMethods.GetForegroundWindow() : IntPtr.Zero;

            if (action == "press" || action == "Invoke")
            {
                object pat;
                if (el.TryGetCurrentPattern(InvokePattern.Pattern, out pat))
                {
                    try
                    {
                        ((InvokePattern)pat).Invoke();
                        EmitGuardedResult(new Dictionary<string, object>
                        {
                            { "ok", true }, { "method", "uia" }, { "performed", "Invoke" }, { "frame", frame }
                        }, prevFg, pidOpt, guardFg, 20, 0);
                    }
                    catch { }
                }
                if (el.TryGetCurrentPattern(TogglePattern.Pattern, out pat))
                {
                    try
                    {
                        ((TogglePattern)pat).Toggle();
                        EmitGuardedResult(new Dictionary<string, object>
                        {
                            { "ok", true }, { "method", "uia" }, { "performed", "Toggle" }, { "frame", frame }
                        }, prevFg, pidOpt, guardFg, 20, 0);
                    }
                    catch { }
                }
                if (el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pat))
                {
                    try
                    {
                        ((SelectionItemPattern)pat).Select();
                        EmitGuardedResult(new Dictionary<string, object>
                        {
                            { "ok", true }, { "method", "uia" }, { "performed", "Select" }, { "frame", frame }
                        }, prevFg, pidOpt, guardFg, 20, 0);
                    }
                    catch { }
                }
                if (el.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out pat))
                {
                    try
                    {
                        var ec = (ExpandCollapsePattern)pat;
                        if (ec.Current.ExpandCollapseState == ExpandCollapseState.Collapsed) ec.Expand();
                        else ec.Collapse();
                        EmitGuardedResult(new Dictionary<string, object>
                        {
                            { "ok", true }, { "method", "uia" }, { "performed", "ExpandCollapse" }, { "frame", frame }
                        }, prevFg, pidOpt, guardFg, 20, 0);
                    }
                    catch { }
                }

                // Win32 child-HWND fallback (e.g. #32770 Save/Open buttons reported as ControlType.Pane by .NET 4 UIA2)
                if (path.Count == 1)
                {
                    IntPtr ctrlHwnd = new IntPtr(path[0]);
                    if (ctrlHwnd != IntPtr.Zero && NativeMethods.IsWindow(ctrlHwnd))
                    {
                        string ccls = GetWindowClassName(ctrlHwnd) ?? "";
                        if (string.Equals(ccls, "Button", StringComparison.OrdinalIgnoreCase) && PressWin32Button(ctrlHwnd))
                        {
                            EmitGuardedResult(new Dictionary<string, object>
                            {
                                { "ok", true }, { "method", "win32-background" }, { "performed", "WM_COMMAND_OR_BM_CLICK" }, { "frame", frame }
                            }, prevFg, pidOpt, guardFg, 20, 0);
                        }
                    }
                }

                EmitJson(new Dictionary<string, object>
                {
                    { "ok", false },
                    { "needsCoordinateFallback", true },
                    { "availableActions", actions },
                    { "frame", frame },
                    { "error", "UIA element does not support direct Invoke/Toggle/Select/ExpandCollapse" }
                });
            }
            else if (action == "setValue" || action == "SetValue")
            {
                string strVal = GetString(req, "value", "");
                object pat;
                if (el.TryGetCurrentPattern(ValuePattern.Pattern, out pat))
                {
                    try
                    {
                        var vp = (ValuePattern)pat;
                        if (!vp.Current.IsReadOnly)
                        {
                            vp.SetValue(strVal);
                            EmitGuardedResult(new Dictionary<string, object>
                            {
                                { "ok", true }, { "method", "uia" }, { "performed", "SetValue" }, { "frame", frame }
                            }, prevFg, pidOpt, guardFg, 15, 0);
                        }
                    }
                    catch { }
                }
                double numVal;
                if (double.TryParse(strVal, NumberStyles.Any, CultureInfo.InvariantCulture, out numVal) &&
                    el.TryGetCurrentPattern(RangeValuePattern.Pattern, out pat))
                {
                    try
                    {
                        var rvp = (RangeValuePattern)pat;
                        if (!rvp.Current.IsReadOnly)
                        {
                            rvp.SetValue(numVal);
                            EmitGuardedResult(new Dictionary<string, object>
                            {
                                { "ok", true }, { "method", "uia" }, { "performed", "RangeSetValue" }, { "frame", frame }
                            }, prevFg, pidOpt, guardFg, 15, 0);
                        }
                    }
                    catch { }
                }
                // Win32 child-HWND Edit fallback (e.g. #32770 filename Edit reported as ControlType.Pane by .NET 4 UIA2)
                if (path.Count == 1)
                {
                    IntPtr ctrlHwnd = new IntPtr(path[0]);
                    if (ctrlHwnd != IntPtr.Zero && NativeMethods.IsWindow(ctrlHwnd) && NativeMethods.IsWindowEnabled(ctrlHwnd))
                    {
                        string ccls = GetWindowClassName(ctrlHwnd) ?? "";
                        if (string.Equals(ccls, "Edit", StringComparison.OrdinalIgnoreCase) ||
                            ccls.IndexOf("RichEdit", StringComparison.OrdinalIgnoreCase) >= 0)
                        {
                            IntPtr setRes;
                            IntPtr okSet = NativeMethods.SendMessageTimeout(ctrlHwnd, NativeMethods.WM_SETTEXT, IntPtr.Zero, strVal, NativeMethods.SMTO_ABORTIFHUNG, 500, out setRes);
                            if (okSet != IntPtr.Zero)
                            {
                                EmitGuardedResult(new Dictionary<string, object>
                                {
                                    { "ok", true }, { "method", "win32-background" }, { "performed", "WM_SETTEXT" }, { "frame", frame }
                                }, prevFg, pidOpt, guardFg, 15, 0);
                            }
                        }
                    }
                }
                EmitJson(new Dictionary<string, object>
                {
                    { "ok", false },
                    { "needsCoordinateFallback", true },
                    { "availableActions", actions },
                    { "frame", frame },
                    { "error", "UIA ValuePattern is not writable on this element" }
                });
            }
            else if (action == "toggle" || action == "Toggle")
            {
                object pat;
                if (el.TryGetCurrentPattern(TogglePattern.Pattern, out pat))
                {
                    try
                    {
                        var tp = (TogglePattern)pat;
                        tp.Toggle();
                        EmitGuardedResult(new Dictionary<string, object>
                        {
                            { "ok", true }, { "method", "uia" }, { "performed", "Toggle" },
                            { "toggleState", tp.Current.ToggleState.ToString() }, { "frame", frame }
                        }, prevFg, pidOpt, guardFg, 20, 0);
                    }
                    catch { }
                }
                EmitJson(new Dictionary<string, object>
                {
                    { "ok", false }, { "needsCoordinateFallback", true }, { "frame", frame },
                    { "error", "UIA TogglePattern not supported" }
                });
            }
            else if (action == "select" || action == "Select")
            {
                object pat;
                if (el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pat))
                {
                    try
                    {
                        ((SelectionItemPattern)pat).Select();
                        EmitGuardedResult(new Dictionary<string, object>
                        {
                            { "ok", true }, { "method", "uia" }, { "performed", "Select" }, { "frame", frame }
                        }, prevFg, pidOpt, guardFg, 20, 0);
                    }
                    catch { }
                }
                EmitJson(new Dictionary<string, object>
                {
                    { "ok", false }, { "needsCoordinateFallback", true }, { "frame", frame },
                    { "error", "UIA SelectionItemPattern not supported" }
                });
            }
            else if (action == "focus" || action == "Focus")
            {
                bool preserveFg = GetBool(req, "preserveForeground", false);
                try
                {
                    if (preserveFg)
                    {
                        int nativeHwnd = 0;
                        try { nativeHwnd = el.Current.NativeWindowHandle; } catch { }
                        if (nativeHwnd != 0)
                        {
                            IntPtr ctrlHwnd = new IntPtr(nativeHwnd);
                            if (NativeMethods.IsWindow(ctrlHwnd))
                            {
                                NativeMethods.PostMessage(ctrlHwnd, NativeMethods.WM_SETFOCUS, IntPtr.Zero, IntPtr.Zero);
                                EmitJson(new Dictionary<string, object>
                                {
                                    { "ok", true }, { "method", "win32-background" }, { "performed", "WM_SETFOCUS" }, { "frame", frame }
                                });
                                return;
                            }
                        }

                        IntPtr prevFocusFg = NativeMethods.GetForegroundWindow();
                        el.SetFocus();
                        EmitGuardedResult(new Dictionary<string, object>
                        {
                            { "ok", true }, { "method", "uia-preserve-fg" }, { "performed", "Focus" }, { "frame", frame }
                        }, prevFocusFg, pidOpt, true, 15, 0);
                        return;
                    }

                    el.SetFocus();
                    EmitJson(new Dictionary<string, object>
                    {
                        { "ok", true }, { "method", "uia" }, { "performed", "Focus" }, { "frame", frame }
                    });
                }
                catch (Exception ex)
                {
                    EmitJson(new Dictionary<string, object>
                    {
                        { "ok", false }, { "needsCoordinateFallback", true }, { "frame", frame }, { "error", ex.Message }
                    });
                }
            }
            else if (action == "scrollToVisible" || action == "ScrollIntoView")
            {
                object pat;
                if (el.TryGetCurrentPattern(ScrollItemPattern.Pattern, out pat))
                {
                    try
                    {
                        ((ScrollItemPattern)pat).ScrollIntoView();
                        EmitGuardedResult(new Dictionary<string, object> { { "ok", true }, { "frame", frame } }, prevFg, pidOpt, guardFg, 15, 0);
                    }
                    catch (Exception ex)
                    {
                        EmitJson(new Dictionary<string, object> { { "ok", false }, { "frame", frame }, { "error", ex.Message } });
                    }
                }
                EmitJson(new Dictionary<string, object> { { "ok", false }, { "frame", frame }, { "error", "ScrollItemPattern not supported" } });
            }
            else if (action == "showMenu" || action == "Expand")
            {
                object pat;
                if (el.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out pat))
                {
                    try
                    {
                        ((ExpandCollapsePattern)pat).Expand();
                        EmitGuardedResult(new Dictionary<string, object> { { "ok", true }, { "frame", frame } }, prevFg, pidOpt, guardFg, 25, 0);
                    }
                    catch (Exception ex)
                    {
                        EmitJson(new Dictionary<string, object> { { "ok", false }, { "needsCoordinateFallback", true }, { "frame", frame }, { "error", ex.Message } });
                    }
                }
                EmitJson(new Dictionary<string, object> { { "ok", false }, { "needsCoordinateFallback", true }, { "frame", frame }, { "error", "ExpandCollapsePattern not supported" } });
            }
            else if (action == "inspect")
            {
                string title = "";
                string desc = "";
                bool enabled = true;
                bool focused = false;
                try { title = el.Current.Name ?? ""; } catch { }
                try { desc = el.Current.HelpText ?? ""; } catch { }
                try { enabled = el.Current.IsEnabled; } catch { }
                try { focused = el.Current.HasKeyboardFocus; } catch { }

                EmitJson(new Dictionary<string, object>
                {
                    { "ok", true },
                    { "role", GetRoleName(el) },
                    { "title", title },
                    { "description", desc },
                    { "value", GetElementValue(el, 2000) ?? "" },
                    { "enabled", enabled },
                    { "focused", focused },
                    { "actions", actions },
                    { "frame", frame }
                });
            }
            else
            {
                EmitJson(new Dictionary<string, object>
                {
                    { "ok", false },
                    { "needsCoordinateFallback", true },
                    { "availableActions", actions },
                    { "frame", frame },
                    { "error", "Unsupported UIA action: " + action }
                });
            }
        }

        // MARK: - Menu (Win32 HMENU + UIA MenuBar)

        private static string NormalizeMenuTitle(string raw)
        {
            if (string.IsNullOrEmpty(raw)) return "";
            string clean = raw.Replace("&", "");
            int tabIdx = clean.IndexOf('\t');
            if (tabIdx >= 0) clean = clean.Substring(0, tabIdx);
            return clean.Trim();
        }

        private static List<Dictionary<string, object>> ReadWin32MenuTree(IntPtr hMenu, int depth)
        {
            var result = new List<Dictionary<string, object>>();
            if (hMenu == IntPtr.Zero || depth > 3) return result;
            int count = NativeMethods.GetMenuItemCount(hMenu);
            for (int i = 0; i < count; i++)
            {
                var sb = new StringBuilder(256);
                NativeMethods.GetMenuString(hMenu, (uint)i, sb, sb.Capacity, NativeMethods.MF_BYPOSITION);
                string title = NormalizeMenuTitle(sb.ToString());
                if (string.IsNullOrEmpty(title)) continue;
                uint state = NativeMethods.GetMenuState(hMenu, (uint)i, NativeMethods.MF_BYPOSITION);
                bool enabled = (state & (NativeMethods.MF_DISABLED | NativeMethods.MF_GRAYED)) == 0;
                var entry = new Dictionary<string, object>();
                entry["title"] = title;
                entry["enabled"] = enabled;
                IntPtr sub = NativeMethods.GetSubMenu(hMenu, i);
                if (sub != IntPtr.Zero)
                {
                    var kids = ReadWin32MenuTree(sub, depth + 1);
                    if (kids.Count > 0) entry["children"] = kids;
                }
                result.Add(entry);
            }
            return result;
        }

        private static bool TryInvokeWin32Menu(IntPtr hwnd, IntPtr hMenu, List<string> path)
        {
            IntPtr cur = hMenu;
            for (int depth = 0; depth < path.Count; depth++)
            {
                string step = path[depth];
                int count = NativeMethods.GetMenuItemCount(cur);
                int matchIdx = -1;
                for (int i = 0; i < count; i++)
                {
                    var sb = new StringBuilder(256);
                    NativeMethods.GetMenuString(cur, (uint)i, sb, sb.Capacity, NativeMethods.MF_BYPOSITION);
                    string t = NormalizeMenuTitle(sb.ToString());
                    if (string.Equals(t, step, StringComparison.OrdinalIgnoreCase)) { matchIdx = i; break; }
                }
                if (matchIdx < 0)
                {
                    for (int i = 0; i < count; i++)
                    {
                        var sb = new StringBuilder(256);
                        NativeMethods.GetMenuString(cur, (uint)i, sb, sb.Capacity, NativeMethods.MF_BYPOSITION);
                        string t = NormalizeMenuTitle(sb.ToString());
                        if (t.IndexOf(step, StringComparison.OrdinalIgnoreCase) >= 0) { matchIdx = i; break; }
                    }
                }
                if (matchIdx < 0) return false;

                if (depth == path.Count - 1)
                {
                    uint id = NativeMethods.GetMenuItemID(cur, matchIdx);
                    if (id == 0xFFFFFFFF) return false;
                    NativeMethods.PostMessage(hwnd, NativeMethods.WM_COMMAND, new IntPtr((int)id), IntPtr.Zero);
                    return true;
                }
                cur = NativeMethods.GetSubMenu(cur, matchIdx);
                if (cur == IntPtr.Zero) return false;
            }
            return false;
        }

        private static List<AutomationElement> FindMenuBarItemsUia(AutomationElement winEl)
        {
            var items = new List<AutomationElement>();
            try
            {
                var cond = new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.MenuBar);
                AutomationElementCollection bars = winEl.FindAll(TreeScope.Descendants, cond);
                foreach (AutomationElement bar in bars)
                {
                    string aid = "";
                    try { aid = bar.Current.AutomationId ?? ""; } catch { }
                    if (string.Equals(aid, "SystemMenuBar", StringComparison.OrdinalIgnoreCase)) continue;
                    var children = GetUiaChildren(bar);
                    if (children.Count > 0)
                    {
                        items.AddRange(children);
                        break;
                    }
                }
            }
            catch { }
            return items;
        }

        private static AutomationElement FindMatchingUiaMenuItem(List<AutomationElement> items, string step)
        {
            foreach (var it in items)
            {
                string t = "";
                try { t = NormalizeMenuTitle(it.Current.Name ?? ""); } catch { }
                if (string.Equals(t, step, StringComparison.OrdinalIgnoreCase)) return it;
            }
            foreach (var it in items)
            {
                string t = "";
                try { t = NormalizeMenuTitle(it.Current.Name ?? ""); } catch { }
                if (t.IndexOf(step, StringComparison.OrdinalIgnoreCase) >= 0) return it;
            }
            return null;
        }

        private static void CmdMenu(Dictionary<string, object> req)
        {
            int? pidOpt = GetNullableInt(req, "pid");
            if (!pidOpt.HasValue)
            {
                EmitError("Missing pid", "ERR_INVALID_ARGS");
                return;
            }
            var win = SelectWindow(pidOpt.Value, GetNullableInt(req, "windowIndex"), GetString(req, "windowTitle"), GetNullableLong(req, "windowId"));
            if (win == null)
            {
                EmitError("Window not found for pid", "ERR_NOT_FOUND");
                return;
            }

            IntPtr hMenu = NativeMethods.GetMenu(win.Hwnd);

            if (GetBool(req, "list", false))
            {
                if (hMenu != IntPtr.Zero)
                {
                    var win32Menus = ReadWin32MenuTree(hMenu, 0);
                    if (win32Menus.Count > 0)
                    {
                        EmitJson(new Dictionary<string, object> { { "ok", true }, { "menus", win32Menus } });
                    }
                }

                var uiaMenus = new List<Dictionary<string, object>>();
                try
                {
                    AutomationElement winEl = AutomationElement.FromHandle(win.Hwnd);
                    foreach (var item in FindMenuBarItemsUia(winEl))
                    {
                        string t = "";
                        bool en = true;
                        try { t = NormalizeMenuTitle(item.Current.Name ?? ""); } catch { }
                        try { en = item.Current.IsEnabled; } catch { }
                        if (!string.IsNullOrEmpty(t))
                        {
                            uiaMenus.Add(new Dictionary<string, object> { { "title", t }, { "enabled", en } });
                        }
                    }
                }
                catch { }

                if (uiaMenus.Count == 0)
                {
                    EmitError("App does not expose a MenuBar.", "ERR_NO_MENUBAR");
                }
                EmitJson(new Dictionary<string, object> { { "ok", true }, { "menus", uiaMenus } });
            }

            var path = GetStringList(req, "path");
            if (path.Count == 0)
            {
                EmitError("Provide either list: true or non-empty path: [String]", "ERR_INVALID_ARGS");
                return;
            }

            bool guardFg = GetBool(req, "guardForeground", true);
            IntPtr prevFg = guardFg ? NativeMethods.GetForegroundWindow() : IntPtr.Zero;

            if (hMenu != IntPtr.Zero && TryInvokeWin32Menu(win.Hwnd, hMenu, path))
            {
                EmitGuardedResult(
                    new Dictionary<string, object> { { "ok", true }, { "path", path }, { "method", "win32-wm_command" } },
                    prevFg, pidOpt, guardFg, 30, 70
                );
            }

            // UIA MenuBar traversal (supports WinUI 3 / modern Notepad / WPF / Electron)
            try
            {
                AutomationElement winEl = AutomationElement.FromHandle(win.Hwnd);
                List<AutomationElement> currentItems = FindMenuBarItemsUia(winEl);
                if (currentItems.Count == 0)
                {
                    EmitError("App does not expose a UIA MenuBar.", "ERR_NO_MENUBAR");
                }

                for (int depth = 0; depth < path.Count; depth++)
                {
                    string step = path[depth];
                    AutomationElement found = FindMatchingUiaMenuItem(currentItems, step);
                    if (found == null)
                    {
                        var avail = new List<string>();
                        foreach (var it in currentItems)
                        {
                            try { avail.Add(NormalizeMenuTitle(it.Current.Name ?? "")); } catch { }
                        }
                        EmitError("Menu item '" + step + "' not found at level " + depth + ".", "ERR_MENU_NOT_FOUND",
                            new Dictionary<string, object> { { "available", avail } });
                    }

                    if (depth == path.Count - 1)
                    {
                        object pat;
                        if (found.TryGetCurrentPattern(InvokePattern.Pattern, out pat))
                        {
                            ((InvokePattern)pat).Invoke();
                            EmitGuardedResult(
                                new Dictionary<string, object> { { "ok", true }, { "path", path }, { "method", "uia-invoke" } },
                                prevFg, pidOpt, guardFg, 30, 70
                            );
                        }
                        if (found.TryGetCurrentPattern(TogglePattern.Pattern, out pat))
                        {
                            ((TogglePattern)pat).Toggle();
                            EmitGuardedResult(
                                new Dictionary<string, object> { { "ok", true }, { "path", path }, { "method", "uia-toggle" } },
                                prevFg, pidOpt, guardFg, 30, 70
                            );
                        }
                        EmitError("Final menu item does not support Invoke.", "ERR_MENU_INVOKE");
                    }
                    else
                    {
                        object pat;
                        if (found.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out pat))
                        {
                            ((ExpandCollapsePattern)pat).Expand();
                        }
                        else if (found.TryGetCurrentPattern(InvokePattern.Pattern, out pat))
                        {
                            ((InvokePattern)pat).Invoke();
                        }
                        Thread.Sleep(160);

                        // Collect submenu items under expanded node OR popup Menu owned by pid
                        var nextItems = new List<AutomationElement>();
                        var direct = found.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.MenuItem));
                        foreach (AutomationElement mi in direct) nextItems.Add(mi);

                        if (nextItems.Count == 0)
                        {
                            var popupMenus = winEl.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Menu));
                            foreach (AutomationElement m in popupMenus)
                            {
                                foreach (var k in GetUiaChildren(m)) nextItems.Add(k);
                            }
                        }
                        if (nextItems.Count == 0)
                        {
                            var pidCond = new AndCondition(
                                new PropertyCondition(AutomationElement.ProcessIdProperty, pidOpt.Value),
                                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Menu)
                            );
                            var desktopMenus = AutomationElement.RootElement.FindAll(TreeScope.Children, pidCond);
                            foreach (AutomationElement m in desktopMenus)
                            {
                                foreach (var k in GetUiaChildren(m)) nextItems.Add(k);
                            }
                        }
                        currentItems = nextItems;
                    }
                }
            }
            catch (Exception ex)
            {
                EmitError("Menu action failed: " + ex.Message, "ERR_MENU");
            }
        }

        // MARK: - Window Operations

        private static bool ActivateWindowReliably(IntPtr hwnd)
        {
            if (NativeMethods.IsIconic(hwnd))
            {
                NativeMethods.ShowWindow(hwnd, NativeMethods.SW_RESTORE);
            }
            IntPtr fg = NativeMethods.GetForegroundWindow();
            if (fg == hwnd) return true;

            uint fgPid;
            uint fgThread = fg != IntPtr.Zero ? NativeMethods.GetWindowThreadProcessId(fg, out fgPid) : 0;
            uint curThread = NativeMethods.GetCurrentThreadId();
            uint targetPid;
            uint targetThread = NativeMethods.GetWindowThreadProcessId(hwnd, out targetPid);

            bool attachedFg = false;
            bool attachedTarget = false;
            try
            {
                if (fgThread != 0 && fgThread != curThread)
                {
                    attachedFg = NativeMethods.AttachThreadInput(curThread, fgThread, true);
                }
                if (targetThread != 0 && targetThread != curThread)
                {
                    attachedTarget = NativeMethods.AttachThreadInput(curThread, targetThread, true);
                }
                NativeMethods.BringWindowToTop(hwnd);
                bool ok = NativeMethods.SetForegroundWindow(hwnd);
                return ok || NativeMethods.GetForegroundWindow() == hwnd;
            }
            finally
            {
                if (attachedTarget) NativeMethods.AttachThreadInput(curThread, targetThread, false);
                if (attachedFg) NativeMethods.AttachThreadInput(curThread, fgThread, false);
            }
        }

        private static void CmdWindowOp(Dictionary<string, object> req)
        {
            string op = GetString(req, "op");
            if (string.IsNullOrEmpty(op))
            {
                EmitError("Missing op", "ERR_INVALID_ARGS");
                return;
            }

            if (op == "captureContext")
            {
                IntPtr fgHwnd = NativeMethods.GetForegroundWindow();
                uint fgPid = 0;
                if (fgHwnd != IntPtr.Zero)
                {
                    NativeMethods.GetWindowThreadProcessId(fgHwnd, out fgPid);
                }
                NativeMethods.POINT curPt;
                bool hasCursor = NativeMethods.GetCursorPos(out curPt);
                EmitJson(new Dictionary<string, object>
                {
                    { "ok", true },
                    { "op", op },
                    { "frontmostHwnd", fgHwnd.ToInt64() },
                    { "frontmostPid", (int)fgPid },
                    { "mouse", hasCursor
                        ? (object)new Dictionary<string, object> { { "x", curPt.X }, { "y", curPt.Y } }
                        : null }
                });
                return;
            }

            if (op == "restoreContext")
            {
                bool restoreCursor = GetBool(req, "restoreCursor", false);
                bool restoreFocus = GetBool(req, "restoreFocus", false);
                bool cursorRestored = false;
                bool focusRestored = false;

                if (restoreCursor)
                {
                    double? cx = GetNullableDouble(req, "x");
                    double? cy = GetNullableDouble(req, "y");
                    if (cx.HasValue && cy.HasValue)
                    {
                        cursorRestored = NativeMethods.SetCursorPos((int)Math.Round(cx.Value), (int)Math.Round(cy.Value));
                    }
                }

                if (restoreFocus)
                {
                    long? hwndVal = GetNullableLong(req, "hwnd");
                    int? prevPid = GetNullableInt(req, "pid");
                    IntPtr targetHwnd = IntPtr.Zero;
                    if (hwndVal.HasValue && hwndVal.Value != 0)
                    {
                        IntPtr candidate = new IntPtr(hwndVal.Value);
                        if (NativeMethods.IsWindow(candidate) && !NativeMethods.IsIconic(candidate))
                        {
                            targetHwnd = candidate;
                        }
                    }
                    if (targetHwnd == IntPtr.Zero && prevPid.HasValue && prevPid.Value > 0)
                    {
                        var prevWin = SelectWindow(prevPid.Value, null, null, null);
                        if (prevWin != null && NativeMethods.IsWindow(prevWin.Hwnd) && !NativeMethods.IsIconic(prevWin.Hwnd))
                        {
                            targetHwnd = prevWin.Hwnd;
                        }
                    }
                    if (targetHwnd != IntPtr.Zero)
                    {
                        if (NativeMethods.GetForegroundWindow() == targetHwnd)
                        {
                            focusRestored = true;
                        }
                        else
                        {
                            focusRestored = ActivateWindowReliably(targetHwnd);
                        }
                    }
                }

                EmitJson(new Dictionary<string, object>
                {
                    { "ok", true },
                    { "op", op },
                    { "cursorRestored", cursorRestored },
                    { "focusRestored", focusRestored }
                });
                return;
            }

            int? pidOpt = GetNullableInt(req, "pid");
            if (!pidOpt.HasValue)
            {
                EmitError("Missing pid or op", "ERR_INVALID_ARGS");
                return;
            }

            var win = SelectWindow(pidOpt.Value, GetNullableInt(req, "windowIndex"), GetString(req, "windowTitle"), GetNullableLong(req, "windowId"));
            if (win == null)
            {
                EmitError("Window not found", "ERR_NOT_FOUND");
                return;
            }

            NativeMethods.RECT r;
            switch (op)
            {
                case "focus":
                    ActivateWindowReliably(win.Hwnd);
                    NativeMethods.GetWindowRect(win.Hwnd, out r);
                    EmitJson(new Dictionary<string, object> { { "ok", true }, { "op", op }, { "windowId", win.WindowId }, { "title", win.Title ?? "" }, { "frame", RectToDict(r) } });
                    break;

                case "select":
                {
                    bool guardFg = GetBool(req, "guardForeground", true);
                    IntPtr prevFg = guardFg ? NativeMethods.GetForegroundWindow() : IntPtr.Zero;
                    if (NativeMethods.IsIconic(win.Hwnd))
                    {
                        NativeMethods.ShowWindow(win.Hwnd, NativeMethods.SW_SHOWNOACTIVATE);
                    }
                    IntPtr fgNow = NativeMethods.GetForegroundWindow();
                    if (fgNow != IntPtr.Zero && fgNow != win.Hwnd)
                    {
                        NativeMethods.SetWindowPos(
                            win.Hwnd,
                            fgNow,
                            0, 0, 0, 0,
                            NativeMethods.SWP_NOMOVE | NativeMethods.SWP_NOSIZE | NativeMethods.SWP_NOACTIVATE
                        );
                    }
                    NativeMethods.GetWindowRect(win.Hwnd, out r);
                    EmitGuardedResult(
                        new Dictionary<string, object>
                        {
                            { "ok", true },
                            { "op", op },
                            { "windowId", win.WindowId },
                            { "title", win.Title ?? "" },
                            { "frame", RectToDict(r) }
                        },
                        prevFg, pidOpt, guardFg, 20, 0
                    );
                    break;
                }

                case "move":
                {
                    double? x = GetNullableDouble(req, "x");
                    double? y = GetNullableDouble(req, "y");
                    if (!x.HasValue || !y.HasValue) EmitError("Missing x/y", "ERR_INVALID_ARGS");
                    bool ok = NativeMethods.SetWindowPos(win.Hwnd, IntPtr.Zero, (int)Math.Round(x.Value), (int)Math.Round(y.Value), 0, 0,
                        NativeMethods.SWP_NOSIZE | NativeMethods.SWP_NOZORDER | NativeMethods.SWP_NOACTIVATE);
                    NativeMethods.GetWindowRect(win.Hwnd, out r);
                    EmitJson(new Dictionary<string, object> { { "ok", ok }, { "frame", RectToDict(r) } });
                    break;
                }

                case "resize":
                {
                    double? w = GetNullableDouble(req, "width");
                    double? h = GetNullableDouble(req, "height");
                    if (!w.HasValue || !h.HasValue) EmitError("Missing width/height", "ERR_INVALID_ARGS");
                    bool ok = NativeMethods.SetWindowPos(win.Hwnd, IntPtr.Zero, 0, 0, (int)Math.Round(w.Value), (int)Math.Round(h.Value),
                        NativeMethods.SWP_NOMOVE | NativeMethods.SWP_NOZORDER | NativeMethods.SWP_NOACTIVATE);
                    NativeMethods.GetWindowRect(win.Hwnd, out r);
                    EmitJson(new Dictionary<string, object> { { "ok", ok }, { "frame", RectToDict(r) } });
                    break;
                }

                case "minimize":
                    NativeMethods.ShowWindow(win.Hwnd, NativeMethods.SW_MINIMIZE);
                    EmitJson(new Dictionary<string, object> { { "ok", true } });
                    break;

                case "unminimize":
                    NativeMethods.ShowWindow(win.Hwnd, NativeMethods.SW_RESTORE);
                    EmitJson(new Dictionary<string, object> { { "ok", true } });
                    break;

                case "close":
                    NativeMethods.PostMessage(win.Hwnd, NativeMethods.WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
                    EmitJson(new Dictionary<string, object> { { "ok", true } });
                    break;

                case "fullscreen":
                {
                    bool current = NativeMethods.IsZoomed(win.Hwnd);
                    bool? reqVal = GetNullableBool(req, "value");
                    bool target = reqVal.HasValue ? reqVal.Value : !current;
                    NativeMethods.ShowWindow(win.Hwnd, target ? NativeMethods.SW_SHOWMAXIMIZED : NativeMethods.SW_RESTORE);
                    EmitJson(new Dictionary<string, object> { { "ok", true }, { "fullscreen", target } });
                    break;
                }

                default:
                    EmitError("Unknown window op: " + op, "ERR_INVALID_ARGS");
                    break;
            }
        }

        // MARK: - Input (SendInput + PostMessage/SendMessage background + KEYEVENTF_UNICODE)

        private static List<ushort> ParseModifiers(List<string> mods)
        {
            var result = new List<ushort>();
            foreach (string raw in mods)
            {
                switch (raw.Trim().ToLowerInvariant())
                {
                    case "ctrl":
                    case "control":
                        result.Add(0x11); // VK_CONTROL
                        break;
                    case "shift":
                        result.Add(0x10); // VK_SHIFT
                        break;
                    case "alt":
                    case "opt":
                    case "option":
                        result.Add(0x12); // VK_MENU
                        break;
                    case "cmd":
                    case "command":
                    case "meta":
                    case "super":
                    case "win":
                        result.Add(0x5B); // VK_LWIN
                        break;
                }
            }
            return result;
        }

        private static bool SendMouseAbsMove(double x, double y)
        {
            int ix = (int)Math.Round(x);
            int iy = (int)Math.Round(y);
            NativeMethods.SetCursorPos(ix, iy);

            int vx = NativeMethods.GetSystemMetrics(NativeMethods.SM_XVIRTUALSCREEN);
            int vy = NativeMethods.GetSystemMetrics(NativeMethods.SM_YVIRTUALSCREEN);
            int vw = Math.Max(1, NativeMethods.GetSystemMetrics(NativeMethods.SM_CXVIRTUALSCREEN));
            int vh = Math.Max(1, NativeMethods.GetSystemMetrics(NativeMethods.SM_CYVIRTUALSCREEN));

            int nx = (int)Math.Round(((ix - vx) * 65535.0) / Math.Max(1, vw - 1));
            int ny = (int)Math.Round(((iy - vy) * 65535.0) / Math.Max(1, vh - 1));

            var inp = new NativeMethods.INPUT[1];
            inp[0].type = NativeMethods.INPUT_MOUSE;
            inp[0].u.mi.dx = nx;
            inp[0].u.mi.dy = ny;
            inp[0].u.mi.dwFlags = NativeMethods.MOUSEEVENTF_MOVE | NativeMethods.MOUSEEVENTF_ABSOLUTE | NativeMethods.MOUSEEVENTF_VIRTUALDESK;
            return NativeMethods.SendInput(1, inp, Marshal.SizeOf(typeof(NativeMethods.INPUT))) > 0;
        }

        private static bool SendMouseButton(uint flag, uint data = 0)
        {
            var inp = new NativeMethods.INPUT[1];
            inp[0].type = NativeMethods.INPUT_MOUSE;
            inp[0].u.mi.mouseData = data;
            inp[0].u.mi.dwFlags = flag;
            return NativeMethods.SendInput(1, inp, Marshal.SizeOf(typeof(NativeMethods.INPUT))) > 0;
        }

        private static bool SendVkKey(ushort vk, bool keyUp)
        {
            uint flags = keyUp ? NativeMethods.KEYEVENTF_KEYUP : 0;
            if (ExtendedKeys.Contains(vk)) flags |= NativeMethods.KEYEVENTF_EXTENDEDKEY;
            var inp = new NativeMethods.INPUT[1];
            inp[0].type = NativeMethods.INPUT_KEYBOARD;
            inp[0].u.ki.wVk = vk;
            inp[0].u.ki.wScan = (ushort)NativeMethods.MapVirtualKey(vk, 0);
            inp[0].u.ki.dwFlags = flags;
            return NativeMethods.SendInput(1, inp, Marshal.SizeOf(typeof(NativeMethods.INPUT))) > 0;
        }

        private static bool SendUnicodeChar(char ch)
        {
            var inp = new NativeMethods.INPUT[2];
            inp[0].type = NativeMethods.INPUT_KEYBOARD;
            inp[0].u.ki.wVk = 0;
            inp[0].u.ki.wScan = (ushort)ch;
            inp[0].u.ki.dwFlags = NativeMethods.KEYEVENTF_UNICODE;

            inp[1].type = NativeMethods.INPUT_KEYBOARD;
            inp[1].u.ki.wVk = 0;
            inp[1].u.ki.wScan = (ushort)ch;
            inp[1].u.ki.dwFlags = NativeMethods.KEYEVENTF_UNICODE | NativeMethods.KEYEVENTF_KEYUP;

            return NativeMethods.SendInput(2, inp, Marshal.SizeOf(typeof(NativeMethods.INPUT))) > 0;
        }

        private static IntPtr MakeLParam(int low, int high)
        {
            return new IntPtr(((high & 0xFFFF) << 16) | (low & 0xFFFF));
        }

        private static IntPtr FindDeepestChildAtPoint(IntPtr topHwnd, int screenX, int screenY)
        {
            IntPtr best = topHwnd;
            long bestArea = long.MaxValue;

            NativeMethods.EnumChildWindows(topHwnd, delegate(IntPtr child, IntPtr lp)
            {
                if (!NativeMethods.IsWindowVisible(child)) return true;
                NativeMethods.RECT r;
                if (NativeMethods.GetWindowRect(child, out r))
                {
                    if (screenX >= r.Left && screenX <= r.Right && screenY >= r.Top && screenY <= r.Bottom)
                    {
                        long area = (long)(r.Right - r.Left) * (long)(r.Bottom - r.Top);
                        if (area > 0 && area <= bestArea)
                        {
                            bestArea = area;
                            best = child;
                        }
                    }
                }
                return true;
            }, IntPtr.Zero);

            return best;
        }

        private static WindowRecord SelectWindowForInput(int pid, long? windowId, double? x, double? y)
        {
            return SelectWindowForInput(pid, windowId, null, x, y);
        }

        private static WindowRecord SelectWindowForInput(int pid, long? windowId, long? windowIdHint, double? x, double? y)
        {
            if (windowId.HasValue && windowId.Value != 0)
            {
                var explicitWin = SelectWindow(pid, null, null, windowId);
                if (explicitWin == null) return null;
                if (x.HasValue && y.HasValue)
                {
                    int ix = (int)Math.Round(x.Value);
                    int iy = (int)Math.Round(y.Value);
                    if (ix < explicitWin.Rect.Left || ix > explicitWin.Rect.Right || iy < explicitWin.Rect.Top || iy > explicitWin.Rect.Bottom)
                    {
                        return null;
                    }
                }
                return explicitWin;
            }
            if (windowIdHint.HasValue && windowIdHint.Value != 0)
            {
                var hintWin = SelectWindow(pid, null, null, windowIdHint);
                if (hintWin != null)
                {
                    if (!x.HasValue || !y.HasValue) return hintWin;
                    int ix = (int)Math.Round(x.Value);
                    int iy = (int)Math.Round(y.Value);
                    if (ix >= hintWin.Rect.Left && ix <= hintWin.Rect.Right && iy >= hintWin.Rect.Top && iy <= hintWin.Rect.Bottom)
                    {
                        var pt = new NativeMethods.POINT { X = ix, Y = iy };
                        IntPtr atPt = NativeMethods.WindowFromPoint(pt);
                        IntPtr top = (atPt != IntPtr.Zero) ? NativeMethods.GetAncestor(atPt, NativeMethods.GA_ROOT) : IntPtr.Zero;
                        uint topPid = 0;
                        if (top != IntPtr.Zero) NativeMethods.GetWindowThreadProcessId(top, out topPid);
                        if (top == hintWin.Hwnd || topPid != (uint)pid)
                        {
                            return hintWin;
                        }
                        // Another top-level window of the same PID (e.g., popup/menu) is above hintWin at (ix, iy) -> fall through to point selection
                    }
                }
            }
            if (x.HasValue && y.HasValue)
            {
                int ix = (int)Math.Round(x.Value);
                int iy = (int)Math.Round(y.Value);
                var wins = GetAppWindows(pid);
                foreach (var w in wins)
                {
                    if (w.OnScreen && ix >= w.Rect.Left && ix <= w.Rect.Right && iy >= w.Rect.Top && iy <= w.Rect.Bottom)
                    {
                        return w;
                    }
                }
            }
            return SelectWindow(pid, null, null, null);
        }

        private static bool IsStandardEditClass(IntPtr hwnd)
        {
            string cls = GetWindowClassName(hwnd);
            if (string.IsNullOrEmpty(cls)) return false;
            return cls.IndexOf("RichEdit", StringComparison.OrdinalIgnoreCase) >= 0 ||
                   string.Equals(cls, "Edit", StringComparison.OrdinalIgnoreCase) ||
                   cls.IndexOf("Scintilla", StringComparison.OrdinalIgnoreCase) >= 0 ||
                   string.Equals(cls, "ComboBox", StringComparison.OrdinalIgnoreCase);
        }

        private static IntPtr FindBackgroundInputTarget(int pid, long? windowId, double? x, double? y)
        {
            var win = SelectWindowForInput(pid, windowId, x, y);
            if (win == null) return IntPtr.Zero;

            // 0. If explicit element coordinates were provided, target the deepest visible child control at that point
            if (x.HasValue && y.HasValue)
            {
                IntPtr atPt = FindDeepestChildAtPoint(win.Hwnd, (int)Math.Round(x.Value), (int)Math.Round(y.Value));
                if (atPt != IntPtr.Zero && atPt != win.Hwnd && NativeMethods.IsWindow(atPt))
                {
                    return atPt;
                }
            }

            // 1. Check thread's focused child window
            uint dummy;
            uint threadId = NativeMethods.GetWindowThreadProcessId(win.Hwnd, out dummy);
            if (threadId != 0)
            {
                var gti = new NativeMethods.GUITHREADINFO();
                gti.cbSize = Marshal.SizeOf(typeof(NativeMethods.GUITHREADINFO));
                if (NativeMethods.GetGUIThreadInfo(threadId, ref gti) && gti.hwndFocus != IntPtr.Zero && NativeMethods.IsWindow(gti.hwndFocus))
                {
                    return gti.hwndFocus;
                }
            }

            // 2. Prefer known text-edit / Chromium render child windows (Notepad RichEditD2DPT, Edit, Chrome_RenderWidgetHostHWND)
            IntPtr foundEdit = IntPtr.Zero;
            NativeMethods.EnumChildWindows(win.Hwnd, delegate(IntPtr child, IntPtr lp)
            {
                if (!NativeMethods.IsWindowVisible(child)) return true;
                string cls = GetWindowClassName(child);
                if (cls.IndexOf("RichEdit", StringComparison.OrdinalIgnoreCase) >= 0 ||
                    string.Equals(cls, "Edit", StringComparison.OrdinalIgnoreCase) ||
                    cls.IndexOf("Chrome_RenderWidgetHostHWND", StringComparison.OrdinalIgnoreCase) >= 0 ||
                    cls.IndexOf("Scintilla", StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    foundEdit = child;
                    return false;
                }
                return true;
            }, IntPtr.Zero);

            return foundEdit != IntPtr.Zero ? foundEdit : win.Hwnd;
        }

        private static void PostBackgroundKey(IntPtr hwnd, ushort vk, List<ushort> mods)
        {
            uint scan = NativeMethods.MapVirtualKey(vk, 0);
            IntPtr lDown = new IntPtr((int)(1 | (scan << 16)));
            IntPtr lUp = new IntPtr(unchecked((int)(0xC0000001u | (scan << 16))));

            // Special background helpers for standard Edit/RichEdit/Scintilla Ctrl shortcuts (non-blocking timeout)
            if (mods.Count == 1 && mods[0] == 0x11 && IsStandardEditClass(hwnd))
            {
                IntPtr msgRes;
                if (vk == 0x56) // Ctrl+V
                {
                    NativeMethods.SendMessageTimeout(hwnd, NativeMethods.WM_PASTE, IntPtr.Zero, IntPtr.Zero, NativeMethods.SMTO_ABORTIFHUNG, 300, out msgRes);
                    return;
                }
                if (vk == 0x41) // Ctrl+A
                {
                    NativeMethods.SendMessageTimeout(hwnd, NativeMethods.EM_SETSEL, IntPtr.Zero, new IntPtr(-1), NativeMethods.SMTO_ABORTIFHUNG, 300, out msgRes);
                    return;
                }
                if (vk == 0x43) // Ctrl+C
                {
                    NativeMethods.SendMessageTimeout(hwnd, NativeMethods.WM_COPY, IntPtr.Zero, IntPtr.Zero, NativeMethods.SMTO_ABORTIFHUNG, 300, out msgRes);
                    return;
                }
                if (vk == 0x58) // Ctrl+X
                {
                    NativeMethods.SendMessageTimeout(hwnd, NativeMethods.WM_CUT, IntPtr.Zero, IntPtr.Zero, NativeMethods.SMTO_ABORTIFHUNG, 300, out msgRes);
                    return;
                }
                if (vk == 0x5A) // Ctrl+Z
                {
                    NativeMethods.SendMessageTimeout(hwnd, NativeMethods.WM_UNDO, IntPtr.Zero, IntPtr.Zero, NativeMethods.SMTO_ABORTIFHUNG, 300, out msgRes);
                    return;
                }
            }

            foreach (ushort m in mods)
            {
                NativeMethods.PostMessage(hwnd, NativeMethods.WM_KEYDOWN, new IntPtr(m), new IntPtr(1));
            }
            NativeMethods.PostMessage(hwnd, NativeMethods.WM_KEYDOWN, new IntPtr(vk), lDown);
            Thread.Sleep(12);
            NativeMethods.PostMessage(hwnd, NativeMethods.WM_KEYUP, new IntPtr(vk), lUp);
            for (int i = mods.Count - 1; i >= 0; i--)
            {
                NativeMethods.PostMessage(hwnd, NativeMethods.WM_KEYUP, new IntPtr(mods[i]), new IntPtr(unchecked((int)0xC0000001u)));
            }
        }

        private static void PostBackgroundChar(IntPtr target, char ch)
        {
            if (ch == '\r') return;
            if (ch == '\n')
            {
                NativeMethods.PostMessage(target, NativeMethods.WM_KEYDOWN, new IntPtr(0x0D), new IntPtr(1));
                NativeMethods.PostMessage(target, NativeMethods.WM_CHAR, new IntPtr(0x0D), new IntPtr(1));
                NativeMethods.PostMessage(target, NativeMethods.WM_KEYUP, new IntPtr(0x0D), new IntPtr(unchecked((int)0xC0000001u)));
            }
            else if (ch == '\t')
            {
                NativeMethods.PostMessage(target, NativeMethods.WM_CHAR, new IntPtr(0x09), new IntPtr(1));
            }
            else
            {
                NativeMethods.PostMessage(target, NativeMethods.WM_CHAR, new IntPtr((int)ch), new IntPtr(1));
            }
        }

        private static bool IsUiaPointClickEnabled()
        {
            string env = Environment.GetEnvironmentVariable("CUA_REPL_WIN_UIA_POINT_CLICK");
            if (string.IsNullOrEmpty(env)) return true;
            string low = env.Trim().ToLowerInvariant();
            return low != "0" && low != "false" && low != "off";
        }

        private static bool IsClickablePointControlType(string ctrlName)
        {
            if (string.IsNullOrEmpty(ctrlName)) return false;
            return ctrlName == "Button" ||
                   ctrlName == "Hyperlink" ||
                   ctrlName == "MenuItem" ||
                   ctrlName == "TabItem" ||
                   ctrlName == "CheckBox" ||
                   ctrlName == "RadioButton" ||
                   ctrlName == "ListItem" ||
                   ctrlName == "TreeItem" ||
                   ctrlName == "SplitButton" ||
                   ctrlName == "ComboBox" ||
                   ctrlName == "DataItem";
        }

        private static bool IsElementInsideHwnd(AutomationElement el, IntPtr rootHwnd)
        {
            if (el == null || rootHwnd == IntPtr.Zero) return false;
            try
            {
                AutomationElement cur = el;
                for (int i = 0; i < 32 && cur != null; i++)
                {
                    int nh = 0;
                    try { nh = cur.Current.NativeWindowHandle; } catch { }
                    if (nh != 0)
                    {
                        IntPtr h = new IntPtr(nh);
                        if (h == rootHwnd || NativeMethods.GetAncestor(h, NativeMethods.GA_ROOT) == rootHwnd)
                        {
                            return true;
                        }
                        return false;
                    }
                    cur = TreeWalker.ControlViewWalker.GetParent(cur);
                }
            }
            catch { }
            return false;
        }

        private static bool TryInvokeUiaControl(AutomationElement el, string ctrlName, out string performed)
        {
            performed = null;
            if (el == null) return false;
            try
            {
                if (!el.Current.IsEnabled) return false;
                if (el.Current.IsOffscreen) return false;
            }
            catch { return false; }

            // Order patterns by control semantics; never call SetFocus() so the window is not raised
            if (ctrlName == "CheckBox")
            {
                if (TryPatternToggle(el, out performed)) return true;
                if (TryPatternInvoke(el, out performed)) return true;
                return false;
            }
            if (ctrlName == "RadioButton" || ctrlName == "TabItem")
            {
                if (TryPatternSelect(el, out performed)) return true;
                if (TryPatternInvoke(el, out performed)) return true;
                return false;
            }
            if (ctrlName == "ComboBox")
            {
                if (TryPatternExpandCollapse(el, out performed)) return true;
                if (TryPatternInvoke(el, out performed)) return true;
                return false;
            }
            if (ctrlName == "SplitButton") return false; // Preserve split drop-down vs primary area via coordinate PostMessage
            if (ctrlName == "ListItem" || ctrlName == "DataItem" || ctrlName == "TreeItem")
            {
                object tp;
                if (el.TryGetCurrentPattern(TogglePattern.Pattern, out tp)) return false;
                return TryPatternSelect(el, out performed);
            }
            if (TryPatternInvoke(el, out performed)) return true;
            if (TryPatternToggle(el, out performed)) return true;
            if (TryPatternSelect(el, out performed)) return true;
            if (TryPatternExpandCollapse(el, out performed)) return true;
            return false;
        }

        private static bool TryPatternInvoke(AutomationElement el, out string performed)
        {
            performed = null;
            object pat;
            if (el.TryGetCurrentPattern(InvokePattern.Pattern, out pat))
            {
                try { ((InvokePattern)pat).Invoke(); performed = "Invoke"; return true; }
                catch (InvalidOperationException) { }
                catch (Exception) { performed = "Invoke:unconfirmed"; return true; }
            }
            return false;
        }

        private static bool TryPatternToggle(AutomationElement el, out string performed)
        {
            performed = null;
            object pat;
            if (el.TryGetCurrentPattern(TogglePattern.Pattern, out pat))
            {
                try { ((TogglePattern)pat).Toggle(); performed = "Toggle"; return true; }
                catch (InvalidOperationException) { }
                catch (Exception) { performed = "Toggle:unconfirmed"; return true; }
            }
            return false;
        }

        private static bool TryPatternSelect(AutomationElement el, out string performed)
        {
            performed = null;
            object pat;
            if (el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pat))
            {
                try { ((SelectionItemPattern)pat).Select(); performed = "Select"; return true; }
                catch (InvalidOperationException) { }
                catch (Exception) { performed = "Select:unconfirmed"; return true; }
            }
            return false;
        }

        private static bool TryPatternExpandCollapse(AutomationElement el, out string performed)
        {
            performed = null;
            object pat;
            if (el.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out pat))
            {
                try
                {
                    var ec = (ExpandCollapsePattern)pat;
                    if (ec.Current.ExpandCollapseState == ExpandCollapseState.Collapsed) ec.Expand();
                    else ec.Collapse();
                    performed = "ExpandCollapse";
                    return true;
                }
                catch (InvalidOperationException) { }
                catch (Exception) { performed = "ExpandCollapse:unconfirmed"; return true; }
            }
            return false;
        }

        private static bool RectContainsPoint(System.Windows.Rect r, double x, double y)
        {
            if (r.IsEmpty || double.IsNaN(r.Width) || double.IsNaN(r.Height) || r.Width <= 0 || r.Height <= 0) return false;
            return x >= r.Left && x <= r.Right && y >= r.Top && y <= r.Bottom;
        }

        private static string GetControlTypeShortName(ControlType ct)
        {
            if (ct == null) return "";
            string prog = ct.ProgrammaticName ?? "";
            int dot = prog.LastIndexOf('.');
            return dot >= 0 ? prog.Substring(dot + 1) : prog;
        }

        /// <summary>
        /// Attempts to convert a background left single-click at screen coordinates (x, y)
        /// into a direct UIA Invoke/Toggle/Select/ExpandCollapse pattern call without raising the window
        /// or moving the cursor. Works across Win32, WPF, UWP, and WinUI3 on all Windows editions.
        /// </summary>
        private static bool TryUiaPointClick(int pid, double x, double y, long? windowId, long? windowIdHint, out string performed, out string controlType)
        {
            performed = null;
            controlType = null;
            if (!IsUiaPointClickEnabled()) return false;

            var win = SelectWindowForInput(pid, windowId, windowIdHint, x, y);
            if (win == null || win.Hwnd == IntPtr.Zero) return false;
            if (!NativeMethods.IsWindowEnabled(win.Hwnd)) return false; // Blocked by modal dialog

            // Step A (Fast path for unoccluded windows): AutomationElement.FromPoint verified against target PID & HWND
            try
            {
                AutomationElement hit = AutomationElement.FromPoint(new System.Windows.Point(x, y));
                if (hit != null && hit.Current.ProcessId == pid && IsElementInsideHwnd(hit, win.Hwnd))
                {
                    bool hitExplicitBlocker = false;
                    bool hitClickableControl = false;
                    AutomationElement cur = hit;
                    for (int climb = 0; climb < 4 && cur != null; climb++)
                    {
                        string cname = GetControlTypeShortName(cur.Current.ControlType);
                        if (IsClickablePointControlType(cname))
                        {
                            hitClickableControl = true;
                            System.Windows.Rect br = cur.Current.BoundingRectangle;
                            if (RectContainsPoint(br, x, y))
                            {
                                string perf;
                                if (TryInvokeUiaControl(cur, cname, out perf))
                                {
                                    performed = perf;
                                    controlType = cname;
                                    return true;
                                }
                            }
                            break;
                        }
                        if (cname == "Edit" || cname == "Document")
                        {
                            hitExplicitBlocker = true;
                            break;
                        }
                        if (cname == "Window") break;
                        cur = TreeWalker.ControlViewWalker.GetParent(cur);
                    }
                    // Only fall through to Step B BFS when FromPoint landed on a known WinUI 3 / XAML Islands host bridge.
                    // Otherwise (e.g. Edit/Document/web body/canvas/overlay), return false and let PostMessage handle it.
                    string hitCls = "";
                    try { hitCls = hit.Current.ClassName ?? ""; } catch { }
                    bool isXamlHost =
                        hitCls.IndexOf("DesktopChildSiteBridge", StringComparison.Ordinal) >= 0 ||
                        hitCls.IndexOf("DesktopWindowContentBridge", StringComparison.Ordinal) >= 0 ||
                        hitCls.IndexOf("InputSite", StringComparison.Ordinal) >= 0 ||
                        string.Equals(hitCls, "WinUIDesktopWin32WindowClass", StringComparison.Ordinal);
                    if (hitExplicitBlocker || hitClickableControl || !isXamlHost)
                    {
                        return false;
                    }
                }
            }
            catch { }

            // Step B (Occluded background window path): BFS inside target HWND's UIA tree with BoundingRectangle pruning
            try
            {
                AutomationElement root = AutomationElement.FromHandle(win.Hwnd);
                if (root == null) return false;

                var sw = Stopwatch.StartNew();
                const long budgetMs = 180;
                const int maxVisited = 220;
                var queue = new Queue<AutomationElement>();
                queue.Enqueue(root);

                AutomationElement bestEl = null;
                string bestType = null;
                double bestArea = double.MaxValue;
                int visited = 0;

                while (queue.Count > 0 && visited < maxVisited && sw.ElapsedMilliseconds < budgetMs)
                {
                    AutomationElement cur = queue.Dequeue();
                    visited++;

                    string cname = "";
                    System.Windows.Rect br = System.Windows.Rect.Empty;
                    bool enabled = true;
                    bool offscreen = false;
                    try
                    {
                        cname = GetControlTypeShortName(cur.Current.ControlType);
                        br = cur.Current.BoundingRectangle;
                        enabled = cur.Current.IsEnabled;
                        offscreen = cur.Current.IsOffscreen;
                    }
                    catch { continue; }

                    bool hasValidRect = !br.IsEmpty && !double.IsNaN(br.Width) && !double.IsNaN(br.Height) && br.Width > 0 && br.Height > 0;
                    bool containsPt = hasValidRect && RectContainsPoint(br, x, y);

                    // Prune subtrees whose valid container bounds do not contain (x, y) (except root/Window/Menu/Tab)
                    if (visited > 1 && hasValidRect && !containsPt &&
                        cname != "Window" && cname != "Menu" && cname != "MenuBar" && cname != "Tab")
                    {
                        continue;
                    }

                    if (containsPt && !offscreen)
                    {
                        bool clickable = IsClickablePointControlType(cname);
                        bool blocker = cname == "Edit" || cname == "Document" || (clickable && !enabled);
                        double area = br.Width * br.Height;
                        if ((clickable || blocker) && area <= bestArea)
                        {
                            bestArea = area;
                            bestEl = blocker ? null : cur;
                            bestType = blocker ? null : cname;
                        }
                    }

                    // Do not descend into large document/web trees when looking for native UI controls
                    if (cname == "Document") continue;

                    var children = GetUiaChildren(cur);
                    for (int i = 0; i < children.Count; i++)
                    {
                        queue.Enqueue(children[i]);
                    }
                }

                // Refuse to invoke an ancestor when BFS stopped early before inspecting deeper descendants
                if (queue.Count > 0) return false;

                if (bestEl != null)
                {
                    string perf;
                    if (TryInvokeUiaControl(bestEl, bestType, out perf))
                    {
                        performed = perf;
                        controlType = bestType;
                        return true;
                    }
                }
            }
            catch { }

            return false;
        }

        private static void PostBackgroundClick(int pid, double x, double y, string button, int count, List<ushort> mods, long? windowId, long? windowIdHint = null)
        {
            var win = SelectWindowForInput(pid, windowId, windowIdHint, x, y);
            if (win == null) EmitError("Target window not found for background click", "ERR_NOT_FOUND");
            int ix = (int)Math.Round(x);
            int iy = (int)Math.Round(y);
            IntPtr target = FindDeepestChildAtPoint(win.Hwnd, ix, iy);
            var pt = new NativeMethods.POINT { X = ix, Y = iy };
            NativeMethods.ScreenToClient(target, ref pt);
            IntPtr lp = MakeLParam(pt.X, pt.Y);

            uint downMsg = NativeMethods.WM_LBUTTONDOWN;
            uint upMsg = NativeMethods.WM_LBUTTONUP;
            uint dblMsg = NativeMethods.WM_LBUTTONDBLCLK;
            int wParamMods = 0;
            if (mods != null)
            {
                if (mods.Contains((ushort)0x11)) wParamMods |= 0x0008; // MK_CONTROL
                if (mods.Contains((ushort)0x10)) wParamMods |= 0x0004; // MK_SHIFT
            }
            int wParamDown = 0x0001 | wParamMods; // MK_LBUTTON
            if (button == "right") { downMsg = NativeMethods.WM_RBUTTONDOWN; upMsg = NativeMethods.WM_RBUTTONUP; dblMsg = NativeMethods.WM_RBUTTONDBLCLK; wParamDown = 0x0002 | wParamMods; }
            else if (button == "middle" || button == "center") { downMsg = NativeMethods.WM_MBUTTONDOWN; upMsg = NativeMethods.WM_MBUTTONUP; dblMsg = NativeMethods.WM_MBUTTONDOWN; wParamDown = 0x0010 | wParamMods; }

            for (int c = 1; c <= count; c++)
            {
                NativeMethods.PostMessage(target, c == 2 ? dblMsg : downMsg, new IntPtr(wParamDown), lp);
                Thread.Sleep(22);
                NativeMethods.PostMessage(target, upMsg, new IntPtr(wParamMods), lp);
                if (c < count) Thread.Sleep(35);
            }
        }

        private static bool TryRestoreIfTargetForeground(IntPtr prevFg, int targetPid, out bool restored)
        {
            restored = false;
            IntPtr nowFg = NativeMethods.GetForegroundWindow();
            if (nowFg == IntPtr.Zero || nowFg == prevFg) return false;
            uint nowPid;
            NativeMethods.GetWindowThreadProcessId(nowFg, out nowPid);
            if ((int)nowPid == targetPid)
            {
                restored = ActivateWindowReliably(prevFg);
                return true;
            }
            return false;
        }

        private static void EmitGuardedResult(Dictionary<string, object> payload, IntPtr prevFg, int? targetPid, bool guardEnabled, int settleMs, int extraSettleMs)
        {
            if (guardEnabled && prevFg != IntPtr.Zero && targetPid.HasValue && targetPid.Value > 0 &&
                NativeMethods.IsWindow(prevFg) && !NativeMethods.IsIconic(prevFg))
            {
                uint prevPid;
                NativeMethods.GetWindowThreadProcessId(prevFg, out prevPid);
                if ((int)prevPid != targetPid.Value)
                {
                    if (settleMs > 0) Thread.Sleep(settleMs);
                    bool restored;
                    bool selfActivated = TryRestoreIfTargetForeground(prevFg, targetPid.Value, out restored);
                    if (!selfActivated && extraSettleMs > 0)
                    {
                        Thread.Sleep(extraSettleMs);
                        selfActivated = TryRestoreIfTargetForeground(prevFg, targetPid.Value, out restored);
                    }
                    if (selfActivated)
                    {
                        payload["appSelfActivated"] = true;
                        payload["focusRestored"] = restored;
                    }
                }
            }
            EmitJson(payload);
        }

        private static void EmitInputResult(Dictionary<string, object> payload, IntPtr prevFg, int? targetPid, bool isPidDelivery)
        {
            EmitGuardedResult(payload, prevFg, targetPid, isPidDelivery, 20, 0);
        }

        private static void CmdInput(Dictionary<string, object> req)
        {
            string op = GetString(req, "op");
            if (string.IsNullOrEmpty(op))
            {
                EmitError("Missing input op", "ERR_INVALID_ARGS");
                return;
            }

            string delivery = GetString(req, "delivery", "pid");
            int? reqPid = GetNullableInt(req, "pid");
            long? reqWindowId = GetNullableLong(req, "windowId");
            long? reqWindowIdHint = GetNullableLong(req, "windowIdHint");
            int? targetPid = (delivery == "pid") ? reqPid : null;
            bool isPidMode = targetPid.HasValue && targetPid.Value > 0;
            bool guardFg = GetBool(req, "guardForeground", true);
            IntPtr prevFg = (isPidMode && guardFg) ? NativeMethods.GetForegroundWindow() : IntPtr.Zero;

            switch (op)
            {
                case "move":
                {
                    double? x = GetNullableDouble(req, "x");
                    double? y = GetNullableDouble(req, "y");
                    if (!x.HasValue || !y.HasValue) EmitError("Missing x/y", "ERR_INVALID_ARGS");
                    bool usedFallback = false;
                    if (!isPidMode && !SendMouseAbsMove(x.Value, y.Value) && reqPid.HasValue && reqPid.Value > 0)
                    {
                        usedFallback = true;
                    }
                    if (isPidMode || usedFallback)
                    {
                        var win = SelectWindowForInput(reqPid.Value, reqWindowId, reqWindowIdHint, x, y);
                        if (win == null) EmitError("Target window not found or point outside window", "ERR_NOT_FOUND");
                        int ix = (int)Math.Round(x.Value);
                        int iy = (int)Math.Round(y.Value);
                        IntPtr target = FindDeepestChildAtPoint(win.Hwnd, ix, iy);
                        var pt = new NativeMethods.POINT { X = ix, Y = iy };
                        NativeMethods.ScreenToClient(target, ref pt);
                        NativeMethods.PostMessage(target, NativeMethods.WM_MOUSEMOVE, IntPtr.Zero, MakeLParam(pt.X, pt.Y));
                    }
                    EmitJson(new Dictionary<string, object>
                    {
                        { "ok", true }, { "op", op }, { "x", x.Value }, { "y", y.Value },
                        { "delivery", (isPidMode || usedFallback) ? "pid" : "hid" }
                    });
                    break;
                }

                case "click":
                {
                    double? x = GetNullableDouble(req, "x");
                    double? y = GetNullableDouble(req, "y");
                    if (!x.HasValue || !y.HasValue) EmitError("Missing x/y", "ERR_INVALID_ARGS");
                    string button = GetString(req, "button", "left").ToLowerInvariant();
                    int count = Math.Max(1, Math.Min(3, GetInt(req, "count", 1)));
                    var mods = ParseModifiers(GetStringList(req, "modifiers"));
                    bool usedFallback = false;
                    bool usedUiaPoint = false;
                    string uiaPerformed = null;
                    string uiaControlType = null;
                    bool allowUiaPoint = GetBool(req, "uiaPoint", true) && button == "left" && count == 1 && mods.Count == 0;

                    if (isPidMode)
                    {
                        if (allowUiaPoint && TryUiaPointClick(targetPid.Value, x.Value, y.Value, reqWindowId, reqWindowIdHint, out uiaPerformed, out uiaControlType))
                        {
                            usedUiaPoint = true;
                        }
                        else
                        {
                            PostBackgroundClick(targetPid.Value, x.Value, y.Value, button, count, mods, reqWindowId, reqWindowIdHint);
                        }
                    }
                    else
                    {
                        bool moved = SendMouseAbsMove(x.Value, y.Value);
                        Thread.Sleep(20);
                        uint downFlag = NativeMethods.MOUSEEVENTF_LEFTDOWN;
                        uint upFlag = NativeMethods.MOUSEEVENTF_LEFTUP;
                        if (button == "right") { downFlag = NativeMethods.MOUSEEVENTF_RIGHTDOWN; upFlag = NativeMethods.MOUSEEVENTF_RIGHTUP; }
                        else if (button == "middle" || button == "center") { downFlag = NativeMethods.MOUSEEVENTF_MIDDLEDOWN; upFlag = NativeMethods.MOUSEEVENTF_MIDDLEUP; }

                        if (!moved && reqPid.HasValue && reqPid.Value > 0)
                        {
                            usedFallback = true;
                            if (allowUiaPoint && TryUiaPointClick(reqPid.Value, x.Value, y.Value, reqWindowId, reqWindowIdHint, out uiaPerformed, out uiaControlType))
                            {
                                usedUiaPoint = true;
                            }
                            else
                            {
                                PostBackgroundClick(reqPid.Value, x.Value, y.Value, button, count, mods, reqWindowId, reqWindowIdHint);
                            }
                        }
                        else
                        {
                            foreach (ushort m in mods) SendVkKey(m, false);
                            bool sentOk = true;
                            for (int c = 1; c <= count; c++)
                            {
                                if (!SendMouseButton(downFlag)) { sentOk = false; break; }
                                Thread.Sleep(22);
                                SendMouseButton(upFlag);
                                if (c < count) Thread.Sleep(35);
                            }
                            for (int i = mods.Count - 1; i >= 0; i--) SendVkKey(mods[i], true);
                            if (!sentOk && reqPid.HasValue && reqPid.Value > 0)
                            {
                                usedFallback = true;
                                if (allowUiaPoint && TryUiaPointClick(reqPid.Value, x.Value, y.Value, reqWindowId, reqWindowIdHint, out uiaPerformed, out uiaControlType))
                                {
                                    usedUiaPoint = true;
                                }
                                else
                                {
                                    PostBackgroundClick(reqPid.Value, x.Value, y.Value, button, count, mods, reqWindowId, reqWindowIdHint);
                                }
                            }
                        }
                    }

                    var clickOut = new Dictionary<string, object>
                    {
                        { "ok", true }, { "op", op }, { "x", x.Value }, { "y", y.Value },
                        { "button", button }, { "count", count },
                        { "delivery", usedUiaPoint ? "uia-point" : ((isPidMode || usedFallback) ? "pid" : "hid") }
                    };
                    if (usedUiaPoint)
                    {
                        clickOut["uiaAction"] = uiaPerformed;
                        clickOut["uiaControlType"] = uiaControlType;
                    }
                    EmitInputResult(clickOut, prevFg, targetPid, isPidMode);
                    break;
                }

                case "drag":
                {
                    double? fx = GetNullableDouble(req, "fromX");
                    double? fy = GetNullableDouble(req, "fromY");
                    double? tx = GetNullableDouble(req, "toX");
                    double? ty = GetNullableDouble(req, "toY");
                    if (!fx.HasValue || !fy.HasValue || !tx.HasValue || !ty.HasValue)
                    {
                        EmitError("Missing drag coordinates", "ERR_INVALID_ARGS");
                    }
                    int durationMs = Math.Max(80, Math.Min(3000, GetInt(req, "durationMs", 260)));
                    int steps = Math.Max(8, durationMs / 16);
                    bool usedFallback = false;

                    if (!isPidMode)
                    {
                        bool moved = SendMouseAbsMove(fx.Value, fy.Value);
                        Thread.Sleep(20);
                        if (!moved && reqPid.HasValue && reqPid.Value > 0)
                        {
                            usedFallback = true;
                        }
                        else
                        {
                            bool downOk = SendMouseButton(NativeMethods.MOUSEEVENTF_LEFTDOWN);
                            if (!downOk && reqPid.HasValue && reqPid.Value > 0)
                            {
                                usedFallback = true;
                            }
                            else
                            {
                                Thread.Sleep(30);
                                for (int i = 1; i <= steps; i++)
                                {
                                    double t = (double)i / steps;
                                    SendMouseAbsMove(fx.Value + (tx.Value - fx.Value) * t, fy.Value + (ty.Value - fy.Value) * t);
                                    Thread.Sleep(Math.Max(1, durationMs / steps));
                                }
                                SendMouseButton(NativeMethods.MOUSEEVENTF_LEFTUP);
                            }
                        }
                    }

                    if (isPidMode || usedFallback)
                    {
                        var win = SelectWindowForInput(reqPid.Value, reqWindowId, reqWindowIdHint, fx, fy);
                        if (win == null) EmitError("Target window not found for background drag", "ERR_NOT_FOUND");
                        IntPtr target = FindDeepestChildAtPoint(win.Hwnd, (int)Math.Round(fx.Value), (int)Math.Round(fy.Value));
                        var pStart = new NativeMethods.POINT { X = (int)fx.Value, Y = (int)fy.Value };
                        NativeMethods.ScreenToClient(target, ref pStart);
                        NativeMethods.PostMessage(target, NativeMethods.WM_LBUTTONDOWN, new IntPtr(1), MakeLParam(pStart.X, pStart.Y));
                        Thread.Sleep(30);
                        for (int i = 1; i <= steps; i++)
                        {
                            double t = (double)i / steps;
                            var pt = new NativeMethods.POINT { X = (int)(fx.Value + (tx.Value - fx.Value) * t), Y = (int)(fy.Value + (ty.Value - fy.Value) * t) };
                            NativeMethods.ScreenToClient(target, ref pt);
                            NativeMethods.PostMessage(target, NativeMethods.WM_MOUSEMOVE, new IntPtr(1), MakeLParam(pt.X, pt.Y));
                            Thread.Sleep(Math.Max(1, durationMs / steps));
                        }
                        var pEnd = new NativeMethods.POINT { X = (int)tx.Value, Y = (int)ty.Value };
                        NativeMethods.ScreenToClient(target, ref pEnd);
                        NativeMethods.PostMessage(target, NativeMethods.WM_LBUTTONUP, IntPtr.Zero, MakeLParam(pEnd.X, pEnd.Y));
                    }
                    EmitInputResult(new Dictionary<string, object> { { "ok", true }, { "op", op }, { "delivery", (isPidMode || usedFallback) ? "pid" : "hid" } }, prevFg, targetPid, isPidMode);
                    break;
                }

                case "scroll":
                {
                    int dx = GetInt(req, "dx", 0);
                    int dy = GetInt(req, "dy", 0);
                    string unit = GetString(req, "unit", "pixel");
                    double? x = GetNullableDouble(req, "x");
                    double? y = GetNullableDouble(req, "y");

                    int deltaY = (unit == "line") ? dy * 120 : dy;
                    int deltaX = (unit == "line") ? dx * 120 : dx;
                    bool usedFallback = false;

                    if (!isPidMode)
                    {
                        if (x.HasValue && y.HasValue)
                        {
                            SendMouseAbsMove(x.Value, y.Value);
                            Thread.Sleep(15);
                        }
                        bool sent = true;
                        if (deltaY != 0) sent = SendMouseButton(NativeMethods.MOUSEEVENTF_WHEEL, unchecked((uint)deltaY)) && sent;
                        if (deltaX != 0) sent = SendMouseButton(NativeMethods.MOUSEEVENTF_HWHEEL, unchecked((uint)deltaX)) && sent;
                        if (!sent && reqPid.HasValue && reqPid.Value > 0) usedFallback = true;
                    }

                    if (isPidMode || usedFallback)
                    {
                        var win = SelectWindowForInput(reqPid.Value, reqWindowId, reqWindowIdHint, x, y);
                        if (win == null) EmitError("Target window not found or point outside window", "ERR_NOT_FOUND");
                        int sx = x.HasValue ? (int)Math.Round(x.Value) : (win.Rect.Left + win.Rect.Right) / 2;
                        int sy = y.HasValue ? (int)Math.Round(y.Value) : (win.Rect.Top + win.Rect.Bottom) / 2;
                        IntPtr target = FindDeepestChildAtPoint(win.Hwnd, sx, sy);
                        if (deltaY != 0)
                        {
                            NativeMethods.PostMessage(target, NativeMethods.WM_MOUSEWHEEL, MakeLParam(0, deltaY), MakeLParam(sx, sy));
                        }
                        if (deltaX != 0)
                        {
                            NativeMethods.PostMessage(target, NativeMethods.WM_MOUSEHWHEEL, MakeLParam(0, deltaX), MakeLParam(sx, sy));
                        }
                    }

                    EmitInputResult(new Dictionary<string, object>
                    {
                        { "ok", true }, { "op", op }, { "dx", dx }, { "dy", dy }, { "delivery", (isPidMode || usedFallback) ? "pid" : "hid" }
                    }, prevFg, targetPid, isPidMode);
                    break;
                }

                case "type":
                {
                    string text = GetString(req, "text");
                    if (text == null) EmitError("Missing text", "ERR_INVALID_ARGS");
                    int delayMs = Math.Max(0, Math.Min(200, GetInt(req, "delayMs", 8)));
                    double? tx = GetNullableDouble(req, "x");
                    double? ty = GetNullableDouble(req, "y");
                    bool usePid = isPidMode;
                    IntPtr bgTarget = IntPtr.Zero;

                    if (usePid)
                    {
                        bgTarget = FindBackgroundInputTarget(targetPid.Value, reqWindowId, tx, ty);
                        if (bgTarget == IntPtr.Zero) EmitError("Target window not found for background typing", "ERR_NOT_FOUND");
                    }

                    foreach (char ch in text)
                    {
                        if (ch == '\r') continue;
                        if (!usePid)
                        {
                            bool sent;
                            if (ch == '\n')
                            {
                                sent = SendVkKey(0x0D, false);
                                Thread.Sleep(10);
                                SendVkKey(0x0D, true);
                            }
                            else if (ch == '\t')
                            {
                                sent = SendVkKey(0x09, false);
                                Thread.Sleep(10);
                                SendVkKey(0x09, true);
                            }
                            else
                            {
                                sent = SendUnicodeChar(ch);
                            }

                            // Automatic fallback to targeted PostMessage when SendInput is blocked (e.g. UIPI / non-interactive desktop)
                            if (!sent && reqPid.HasValue && reqPid.Value > 0)
                            {
                                bgTarget = FindBackgroundInputTarget(reqPid.Value, reqWindowId, tx, ty);
                                if (bgTarget != IntPtr.Zero)
                                {
                                    usePid = true;
                                    PostBackgroundChar(bgTarget, ch);
                                }
                            }
                        }
                        else
                        {
                            PostBackgroundChar(bgTarget, ch);
                        }
                        if (delayMs > 0) Thread.Sleep(delayMs);
                    }
                    EmitInputResult(new Dictionary<string, object>
                    {
                        { "ok", true }, { "op", op }, { "length", text.Length }, { "delivery", usePid ? "pid" : "hid" }
                    }, prevFg, targetPid, isPidMode);
                    break;
                }

                case "key":
                {
                    string keyName = GetString(req, "key");
                    if (string.IsNullOrEmpty(keyName)) EmitError("Missing key", "ERR_INVALID_ARGS");
                    var mods = ParseModifiers(GetStringList(req, "modifiers"));
                    int repeat = Math.Max(1, Math.Min(30, GetInt(req, "repeat", 1)));
                    string normalized = keyName.Trim().ToLowerInvariant();
                    ushort vk;
                    if (!KeyCodeMap.TryGetValue(normalized, out vk))
                    {
                        EmitError("Unsupported key: " + keyName, "ERR_UNKNOWN_KEY");
                    }

                    double? kx = GetNullableDouble(req, "x");
                    double? ky = GetNullableDouble(req, "y");
                    bool usePid = isPidMode;
                    IntPtr bgTarget = IntPtr.Zero;
                    if (usePid)
                    {
                        bgTarget = FindBackgroundInputTarget(targetPid.Value, reqWindowId, kx, ky);
                        if (bgTarget == IntPtr.Zero) EmitError("Target window not found for background key", "ERR_NOT_FOUND");
                    }

                    for (int r = 0; r < repeat; r++)
                    {
                        if (!usePid)
                        {
                            bool sent = true;
                            foreach (ushort m in mods) sent = SendVkKey(m, false) && sent;
                            sent = SendVkKey(vk, false) && sent;
                            Thread.Sleep(12);
                            SendVkKey(vk, true);
                            for (int i = mods.Count - 1; i >= 0; i--) SendVkKey(mods[i], true);

                            if (!sent && reqPid.HasValue && reqPid.Value > 0)
                            {
                                bgTarget = FindBackgroundInputTarget(reqPid.Value, reqWindowId, kx, ky);
                                if (bgTarget != IntPtr.Zero)
                                {
                                    usePid = true;
                                    PostBackgroundKey(bgTarget, vk, mods);
                                }
                            }
                        }
                        else
                        {
                            PostBackgroundKey(bgTarget, vk, mods);
                        }
                        if (repeat > 1) Thread.Sleep(25);
                    }
                    EmitInputResult(new Dictionary<string, object>
                    {
                        { "ok", true }, { "op", op }, { "key", normalized }, { "delivery", usePid ? "pid" : "hid" }
                    }, prevFg, targetPid, isPidMode);
                    break;
                }

                default:
                    EmitError("Unknown input op: " + op, "ERR_INVALID_ARGS");
                    break;
            }
        }

        // MARK: - Screenshot (PrintWindow PW_RENDERFULLCONTENT + Set-of-Mark Annotations)

        private static bool IsBitmapLikelyBlank(Bitmap bmp)
        {
            if (bmp == null || bmp.Width < 4 || bmp.Height < 4) return true;
            int stepX = Math.Max(1, bmp.Width / 6);
            int stepY = Math.Max(1, bmp.Height / 6);
            for (int y = stepY; y < bmp.Height - 1; y += stepY)
            {
                for (int x = stepX; x < bmp.Width - 1; x += stepX)
                {
                    Color c = bmp.GetPixel(x, y);
                    if (c.R != 0 || c.G != 0 || c.B != 0) return false;
                }
            }
            return true;
        }

        private static Bitmap CaptureWindowBitmap(WindowRecord win)
        {
            int w = Math.Max(1, win.Rect.Right - win.Rect.Left);
            int h = Math.Max(1, win.Rect.Bottom - win.Rect.Top);
            var bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb);
            bool ok = false;

            using (Graphics g = Graphics.FromImage(bmp))
            {
                IntPtr hdc = g.GetHdc();
                try
                {
                    ok = NativeMethods.PrintWindow(win.Hwnd, hdc, NativeMethods.PW_RENDERFULLCONTENT);
                }
                finally
                {
                    g.ReleaseHdc(hdc);
                }
            }

            if (!ok || IsBitmapLikelyBlank(bmp))
            {
                using (Graphics g = Graphics.FromImage(bmp))
                {
                    IntPtr hdc = g.GetHdc();
                    try
                    {
                        ok = NativeMethods.PrintWindow(win.Hwnd, hdc, 0);
                    }
                    finally
                    {
                        g.ReleaseHdc(hdc);
                    }
                }
            }

            if ((!ok || IsBitmapLikelyBlank(bmp)) && win.OnScreen)
            {
                try
                {
                    using (Graphics g = Graphics.FromImage(bmp))
                    {
                        g.CopyFromScreen(win.Rect.Left, win.Rect.Top, 0, 0, new System.Drawing.Size(w, h), CopyPixelOperation.SourceCopy);
                    }
                }
                catch { }
            }

            return bmp;
        }

        private static Bitmap ResizeIfNeeded(Bitmap src, int maxDimension)
        {
            int maxSide = Math.Max(src.Width, src.Height);
            if (maxDimension <= 0 || maxSide <= maxDimension) return src;
            double ratio = (double)maxDimension / (double)maxSide;
            int nw = Math.Max(1, (int)Math.Round(src.Width * ratio));
            int nh = Math.Max(1, (int)Math.Round(src.Height * ratio));

            var dst = new Bitmap(nw, nh, PixelFormat.Format32bppArgb);
            using (Graphics g = Graphics.FromImage(dst))
            {
                g.CompositingQuality = CompositingQuality.HighQuality;
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.SmoothingMode = SmoothingMode.HighQuality;
                g.DrawImage(src, 0, 0, nw, nh);
            }
            src.Dispose();
            return dst;
        }

        private static void DrawAnnotations(Bitmap bmp, double logX, double logY, double logW, double logH, List<Dictionary<string, object>> annotations)
        {
            double scaleX = bmp.Width / Math.Max(1.0, logW);
            double scaleY = bmp.Height / Math.Max(1.0, logH);

            float fontSize = (float)Math.Max(8.5, Math.Min(11.5, 9.5 * scaleX));
            float lineW = (float)Math.Max(1.2, Math.Min(2.5, scaleX * 1.1));

            using (Graphics g = Graphics.FromImage(bmp))
            using (var borderPen = new Pen(Color.FromArgb(218, 41, 133, 245), lineW))
            using (var badgeBrush = new SolidBrush(Color.FromArgb(228, 20, 97, 209)))
            using (var textBrush = new SolidBrush(Color.White))
            using (var font = new Font("Segoe UI", fontSize, System.Drawing.FontStyle.Bold, GraphicsUnit.Point))
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;

                var placedBadges = new List<RectangleF>();
                var imgRect = new RectangleF(0, 0, bmp.Width, bmp.Height);

                foreach (var ann in annotations)
                {
                    string refLabel = GetString(ann, "ref");
                    double? ax = GetNullableDouble(ann, "x");
                    double? ay = GetNullableDouble(ann, "y");
                    double? aw = GetNullableDouble(ann, "width");
                    double? ah = GetNullableDouble(ann, "height");
                    if (string.IsNullOrEmpty(refLabel) || !ax.HasValue || !ay.HasValue || !aw.HasValue || !ah.HasValue) continue;

                    float rx = (float)((ax.Value - logX) * scaleX);
                    float ry = (float)((ay.Value - logY) * scaleY);
                    float rw = (float)(aw.Value * scaleX);
                    float rh = (float)(ah.Value * scaleY);
                    if (rw < 2 || rh < 2) continue;

                    var rect = new RectangleF(rx, ry, rw, rh);
                    if (!rect.IntersectsWith(imgRect)) continue;

                    g.DrawRectangle(borderPen, rx, ry, rw, rh);

                    SizeF textSize = g.MeasureString(refLabel, font);
                    float padX = 3.0f;
                    float padY = 1.0f;
                    float bw = textSize.Width + padX * 2;
                    float bh = textSize.Height + padY * 2;

                    // Overlap-avoiding badge candidates (top-left origin):
                    // 1. Just above top-right, 2. Just above top-left, 3. Inside top-right, 4. Inside top-left, 5. Below bottom-left
                    var candidates = new PointF[]
                    {
                        new PointF(rect.Right - bw, rect.Top - bh - 1),
                        new PointF(rect.Left, rect.Top - bh - 1),
                        new PointF(rect.Right - bw, rect.Top),
                        new PointF(rect.Left, rect.Top),
                        new PointF(rect.Left, rect.Bottom + 1)
                    };

                    RectangleF chosen = new RectangleF(
                        Math.Max(0, Math.Min(bmp.Width - bw, rect.Right - bw)),
                        Math.Max(0, Math.Min(bmp.Height - bh, rect.Top)),
                        bw, bh
                    );

                    foreach (PointF pt in candidates)
                    {
                        var clamped = new RectangleF(
                            Math.Max(0, Math.Min(bmp.Width - bw, pt.X)),
                            Math.Max(0, Math.Min(bmp.Height - bh, pt.Y)),
                            bw, bh
                        );
                        bool overlaps = false;
                        foreach (RectangleF prev in placedBadges)
                        {
                            if (prev.IntersectsWith(clamped)) { overlaps = true; break; }
                        }
                        if (!overlaps)
                        {
                            chosen = clamped;
                            break;
                        }
                    }

                    placedBadges.Add(chosen);
                    g.FillRectangle(badgeBrush, chosen);
                    g.DrawString(refLabel, font, textBrush, chosen.X + padX, chosen.Y + padY);
                }
            }
        }

        private static void CmdScreenshot(Dictionary<string, object> req)
        {
            string mode = GetString(req, "mode", "window");
            int? pidOpt = GetNullableInt(req, "pid");
            long? windowIdOpt = GetNullableLong(req, "windowId");
            int displayIndex = GetInt(req, "displayIndex", 0);
            int maxDimension = GetInt(req, "maxDimension", 1600);
            string formatStr = (GetString(req, "format", "png") ?? "png").Trim().ToLowerInvariant();
            bool isJpeg = (formatStr == "jpeg" || formatStr == "jpg");
            double? qualityOpt = GetNullableDouble(req, "quality");
            double qRaw = (qualityOpt.HasValue && !double.IsNaN(qualityOpt.Value) && !double.IsInfinity(qualityOpt.Value)) ? qualityOpt.Value : 0.75;
            long jpegQuality = Math.Max(10L, Math.Min(100L, (long)Math.Round(qRaw <= 1.0 ? qRaw * 100.0 : qRaw)));
            string outputPath = GetString(req, "outputPath");
            bool includeBase64 = GetBool(req, "includeBase64", true);
            var cropDict = GetDict(req, "crop");
            var annotations = GetDictList(req, "annotations");

            Bitmap bmp = null;
            double logX = 0, logY = 0, logW = 0, logH = 0;
            object resolvedWindowId = null;
            string resolvedTitle = "";

            try
            {
                if (mode == "display")
                {
                    var monitors = GetMonitors();
                    if (monitors.Count == 0) EmitError("No displays available", "ERR_SCREENSHOT");
                    int idx = Math.Max(0, Math.Min(displayIndex, monitors.Count - 1));
                    var m = monitors[idx];
                    int w = Math.Max(1, m.Bounds.Right - m.Bounds.Left);
                    int h = Math.Max(1, m.Bounds.Bottom - m.Bounds.Top);
                    bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb);
                    try
                    {
                        using (Graphics g = Graphics.FromImage(bmp))
                        {
                            g.CopyFromScreen(m.Bounds.Left, m.Bounds.Top, 0, 0, new System.Drawing.Size(w, h), CopyPixelOperation.SourceCopy);
                        }
                    }
                    catch
                    {
                        // Fallback for non-interactive/locked desktops where screen DC CopyFromScreen is denied:
                        // composite visible top-level windows via PrintWindow onto the display canvas.
                        using (Graphics g = Graphics.FromImage(bmp))
                        {
                            g.Clear(Color.FromArgb(255, 24, 24, 28));
                            var visWins = EnumerateTopLevelWindows(false);
                            visWins.Reverse(); // back-to-front Z-order
                            foreach (var vw in visWins)
                            {
                                if (!vw.OnScreen) continue;
                                try
                                {
                                    using (Bitmap wb = CaptureWindowBitmap(vw))
                                    {
                                        g.DrawImage(wb, vw.Rect.Left - m.Bounds.Left, vw.Rect.Top - m.Bounds.Top);
                                    }
                                }
                                catch { }
                            }
                        }
                    }
                    logX = m.Bounds.Left;
                    logY = m.Bounds.Top;
                    logW = w;
                    logH = h;
                }
                else
                {
                    WindowRecord win = null;
                    if (windowIdOpt.HasValue)
                    {
                        win = SelectWindow(pidOpt ?? 0, null, null, windowIdOpt);
                    }
                    else if (pidOpt.HasValue)
                    {
                        win = SelectWindow(pidOpt.Value, GetNullableInt(req, "windowIndex"), GetString(req, "windowTitle"), null);
                    }
                    if (win == null) EmitError("Target window not found for screenshot.", "ERR_SCREENSHOT");

                    bmp = CaptureWindowBitmap(win);
                    logX = win.Rect.Left;
                    logY = win.Rect.Top;
                    logW = Math.Max(1, win.Rect.Right - win.Rect.Left);
                    logH = Math.Max(1, win.Rect.Bottom - win.Rect.Top);
                    resolvedWindowId = win.WindowId;
                    resolvedTitle = win.Title;
                }

                // Optional crop in logical coordinates relative to logicalBounds
                if (cropDict != null)
                {
                    double? cx = GetNullableDouble(cropDict, "x");
                    double? cy = GetNullableDouble(cropDict, "y");
                    double? cw = GetNullableDouble(cropDict, "width");
                    double? ch = GetNullableDouble(cropDict, "height");
                    if (cx.HasValue && cy.HasValue && cw.HasValue && ch.HasValue && cw.Value > 1 && ch.Value > 1)
                    {
                        double sx = bmp.Width / Math.Max(1.0, logW);
                        double sy = bmp.Height / Math.Max(1.0, logH);
                        int px = Math.Max(0, Math.Min(bmp.Width, (int)Math.Round(cx.Value * sx)));
                        int py = Math.Max(0, Math.Min(bmp.Height, (int)Math.Round(cy.Value * sy)));
                        int pRight = Math.Max(px, Math.Min(bmp.Width, (int)Math.Round((cx.Value + cw.Value) * sx)));
                        int pBottom = Math.Max(py, Math.Min(bmp.Height, (int)Math.Round((cy.Value + ch.Value) * sy)));
                        int pw = pRight - px;
                        int ph = pBottom - py;
                        if (pw > 1 && ph > 1)
                        {
                            var cropped = bmp.Clone(new Rectangle(px, py, pw, ph), PixelFormat.Format32bppArgb);
                            bmp.Dispose();
                            bmp = cropped;
                            logX += px / sx;
                            logY += py / sy;
                            logW = pw / sx;
                            logH = ph / sy;
                        }
                    }
                }

                // Resize first so annotation text stays sharp and legible
                bmp = ResizeIfNeeded(bmp, maxDimension);
                if (annotations.Count > 0)
                {
                    DrawAnnotations(bmp, logX, logY, logW, logH, annotations);
                }

                byte[] imgBytes;
                string mimeType = isJpeg ? "image/jpeg" : "image/png";
                using (var ms = new MemoryStream())
                {
                    if (isJpeg)
                    {
                        ImageCodecInfo jpegCodec = null;
                        foreach (var codec in ImageCodecInfo.GetImageEncoders())
                        {
                            if (string.Equals(codec.MimeType, "image/jpeg", StringComparison.OrdinalIgnoreCase))
                            {
                                jpegCodec = codec;
                                break;
                            }
                        }
                        if (jpegCodec != null)
                        {
                            using (var ep = new EncoderParameters(1))
                            using (var p = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, jpegQuality))
                            {
                                ep.Param[0] = p;
                                bmp.Save(ms, jpegCodec, ep);
                            }
                        }
                        else
                        {
                            bmp.Save(ms, ImageFormat.Jpeg);
                        }
                    }
                    else
                    {
                        bmp.Save(ms, ImageFormat.Png);
                    }
                    imgBytes = ms.ToArray();
                }

                if (!string.IsNullOrEmpty(outputPath))
                {
                    string dir = Path.GetDirectoryName(outputPath);
                    if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
                    File.WriteAllBytes(outputPath, imgBytes);
                }

                var result = new Dictionary<string, object>();
                result["ok"] = true;
                result["mode"] = mode;
                result["windowId"] = resolvedWindowId;
                result["windowTitle"] = resolvedTitle;
                result["imageWidth"] = bmp.Width;
                result["imageHeight"] = bmp.Height;
                result["mimeType"] = mimeType;
                result["logicalBounds"] = new Dictionary<string, object>
                {
                    { "x", logX }, { "y", logY }, { "width", logW }, { "height", logH }
                };
                result["bytes"] = imgBytes.Length;
                if (!string.IsNullOrEmpty(outputPath)) result["outputPath"] = outputPath;
                if (includeBase64) result["base64"] = Convert.ToBase64String(imgBytes);
                EmitJson(result);
            }
            finally
            {
                if (bmp != null) bmp.Dispose();
            }
        }

        // MARK: - WinRT OCR (Windows.Media.Ocr.OcrEngine ko/en)

#if HAS_WINRT_OCR
        private static T AwaitWinRT<T>(IAsyncOperation<T> op)
        {
            using (var ev = new ManualResetEventSlim(false))
            {
                op.Completed = delegate(IAsyncOperation<T> info, AsyncStatus status)
                {
                    ev.Set();
                };
                if (op.Status == AsyncStatus.Started)
                {
                    if (!ev.Wait(15000)) throw new TimeoutException("WinRT async operation timed out.");
                }
                if (op.Status == AsyncStatus.Error)
                {
                    throw op.ErrorCode ?? new Exception("WinRT async operation failed.");
                }
                return op.GetResults();
            }
        }

        private static OcrEngine ResolveOcrEngine(List<string> requestedLanguages)
        {
            var avail = OcrEngine.AvailableRecognizerLanguages;

            if (requestedLanguages != null)
            {
                foreach (string reqTag in requestedLanguages)
                {
                    if (string.IsNullOrWhiteSpace(reqTag)) continue;
                    try
                    {
                        var lang = new Language(reqTag);
                        var eng = OcrEngine.TryCreateFromLanguage(lang);
                        if (eng != null) return eng;
                    }
                    catch { }

                    // Prefix match (e.g. "ko-KR" -> installed "ko", or "en" -> "en-US")
                    string prefix = reqTag.Split('-')[0];
                    foreach (Language installed in avail)
                    {
                        string instPrefix = installed.LanguageTag.Split('-')[0];
                        if (string.Equals(installed.LanguageTag, reqTag, StringComparison.OrdinalIgnoreCase) ||
                            string.Equals(instPrefix, prefix, StringComparison.OrdinalIgnoreCase))
                        {
                            var eng = OcrEngine.TryCreateFromLanguage(installed);
                            if (eng != null) return eng;
                        }
                    }
                }
            }

            var userEng = OcrEngine.TryCreateFromUserProfileLanguages();
            if (userEng != null) return userEng;

            if (avail.Count > 0)
            {
                return OcrEngine.TryCreateFromLanguage(avail[0]);
            }
            return null;
        }
#endif

        private static void CmdOcr(Dictionary<string, object> req)
        {
#if HAS_WINRT_OCR
            string imagePath = GetString(req, "imagePath");
            if (string.IsNullOrEmpty(imagePath) || !File.Exists(imagePath))
            {
                EmitError("Unable to load image at imagePath", "ERR_INVALID_IMAGE");
                return;
            }
            string fullPath = Path.GetFullPath(imagePath);
            var reqLangs = GetStringList(req, "languages");
            if (reqLangs.Count == 0) reqLangs = new List<string> { "ko-KR", "en-US" };

            OcrEngine engine = ResolveOcrEngine(reqLangs);
            if (engine == null)
            {
                EmitError("No Windows OCR language packs are installed on this system.", "ERR_OCR");
                return;
            }

            var boundsDict = GetDict(req, "logicalBounds");
            var storageFile = AwaitWinRT(StorageFile.GetFileFromPathAsync(fullPath));
            using (IRandomAccessStream ras = AwaitWinRT(storageFile.OpenAsync(FileAccessMode.Read)))
            {
                var decoder = AwaitWinRT(BitmapDecoder.CreateAsync(ras));
                using (SoftwareBitmap sb = AwaitWinRT(decoder.GetSoftwareBitmapAsync(BitmapPixelFormat.Bgra8, BitmapAlphaMode.Premultiplied)))
                {
                    double imgW = Math.Max(1.0, (double)sb.PixelWidth);
                    double imgH = Math.Max(1.0, (double)sb.PixelHeight);
                    double bx = (boundsDict != null ? GetNullableDouble(boundsDict, "x") : null) ?? 0.0;
                    double by = (boundsDict != null ? GetNullableDouble(boundsDict, "y") : null) ?? 0.0;
                    double bw = (boundsDict != null ? GetNullableDouble(boundsDict, "width") : null) ?? imgW;
                    double bh = (boundsDict != null ? GetNullableDouble(boundsDict, "height") : null) ?? imgH;

                    OcrResult ocrRes = AwaitWinRT(engine.RecognizeAsync(sb));
                    var lines = new List<Dictionary<string, object>>();

                    foreach (OcrLine line in ocrRes.Lines)
                    {
                        double minX = double.MaxValue, minY = double.MaxValue;
                        double maxX = 0, maxY = 0;
                        foreach (OcrWord word in line.Words)
                        {
                            var wr = word.BoundingRect;
                            if (wr.X < minX) minX = wr.X;
                            if (wr.Y < minY) minY = wr.Y;
                            if (wr.X + wr.Width > maxX) maxX = wr.X + wr.Width;
                            if (wr.Y + wr.Height > maxY) maxY = wr.Y + wr.Height;
                        }
                        if (minX == double.MaxValue) { minX = 0; minY = 0; }

                        double lx = bx + (minX / imgW) * bw;
                        double ly = by + (minY / imgH) * bh;
                        double lw = ((maxX - minX) / imgW) * bw;
                        double lh = ((maxY - minY) / imgH) * bh;

                        var frame = new Dictionary<string, object>();
                        frame["x"] = Round1(lx);
                        frame["y"] = Round1(ly);
                        frame["width"] = Round1(Math.Max(0, lw));
                        frame["height"] = Round1(Math.Max(0, lh));

                        lines.Add(new Dictionary<string, object>
                        {
                            { "text", line.Text },
                            { "confidence", 1.0 },
                            { "frame", frame }
                        });
                    }

                    EmitJson(new Dictionary<string, object>
                    {
                        { "ok", true },
                        { "count", lines.Count },
                        { "language", engine.RecognizerLanguage.LanguageTag },
                        { "lines", lines }
                    });
                }
            }
#else
            EmitError("WinRT OCR metadata was unavailable when WinCuaHelper was compiled.", "ERR_OCR_UNAVAILABLE");
#endif
        }

        // MARK: - App Lifecycle & Clipboard

        private static string ResolveWindowsExecutable(string target)
        {
            if (string.IsNullOrWhiteSpace(target)) return null;
            string t = target.Trim().Trim('"');
            if (File.Exists(t)) return t;

            string lower = t.ToLowerInvariant();
            var aliases = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
            {
                { "notepad", "notepad.exe" },
                { "메모장", "notepad.exe" },
                { "calculator", "calc.exe" },
                { "calc", "calc.exe" },
                { "계산기", "calc.exe" },
                { "paint", "mspaint.exe" },
                { "explorer", "explorer.exe" },
                { "file explorer", "explorer.exe" },
                { "chrome", "chrome.exe" },
                { "google chrome", "chrome.exe" },
                { "edge", "msedge.exe" },
                { "microsoft edge", "msedge.exe" },
                { "terminal", "wt.exe" },
                { "windows terminal", "wt.exe" },
                { "powershell", "powershell.exe" },
                { "cmd", "cmd.exe" }
            };
            string mapped;
            if (aliases.TryGetValue(lower, out mapped)) t = mapped;

            string exeName = t.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) ? t : (t + ".exe");

            // Check Windows App Paths registry (finds Chrome, Edge, Office, VS Code, etc.)
            string[] regRoots = new[]
            {
                @"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\" + exeName,
                @"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths\" + exeName
            };
            foreach (string subKey in regRoots)
            {
                try
                {
                    using (RegistryKey k = Registry.LocalMachine.OpenSubKey(subKey))
                    {
                        if (k != null)
                        {
                            string val = k.GetValue(null) as string;
                            if (!string.IsNullOrEmpty(val))
                            {
                                string cleaned = val.Trim('"');
                                if (File.Exists(cleaned)) return cleaned;
                            }
                        }
                    }
                    using (RegistryKey k = Registry.CurrentUser.OpenSubKey(subKey))
                    {
                        if (k != null)
                        {
                            string val = k.GetValue(null) as string;
                            if (!string.IsNullOrEmpty(val))
                            {
                                string cleaned = val.Trim('"');
                                if (File.Exists(cleaned)) return cleaned;
                            }
                        }
                    }
                }
                catch { }
            }

            // Check PATH & System32
            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
            foreach (string dir in pathEnv.Split(';'))
            {
                if (string.IsNullOrWhiteSpace(dir)) continue;
                try
                {
                    string candidate = Path.Combine(dir.Trim(), exeName);
                    if (File.Exists(candidate)) return candidate;
                }
                catch { }
            }

            return t;
        }

        private static void CmdAppOp(Dictionary<string, object> req)
        {
            string op = GetString(req, "op");
            if (string.IsNullOrEmpty(op)) EmitError("Missing op", "ERR_INVALID_ARGS");

            switch (op)
            {
                case "launch":
                {
                    string target = GetString(req, "target", "");
                    bool activate = GetBool(req, "activate", false);
                    bool guardFg = !activate && GetBool(req, "guardForeground", true);
                    string resolved = ResolveWindowsExecutable(target);
                    if (string.IsNullOrEmpty(resolved)) EmitError("Application not found: " + target, "ERR_APP_NOT_FOUND");

                    string expectedBase = Path.GetFileNameWithoutExtension(resolved);

                    IntPtr prevFg = guardFg ? NativeMethods.GetForegroundWindow() : IntPtr.Zero;

                    // Snapshot existing window HWNDs & PIDs before launch (handles Win11 MSIX stub redirection like Notepad.exe)
                    var beforeWindows = new HashSet<long>();
                    foreach (var w in EnumerateTopLevelWindows(true)) beforeWindows.Add(w.WindowId);

                    Process proc;
                    try
                    {
                        var psi = new ProcessStartInfo(resolved)
                        {
                            UseShellExecute = true,
                            WindowStyle = ProcessWindowStyle.Normal
                        };
                        proc = Process.Start(psi);
                    }
                    catch (Exception ex)
                    {
                        EmitError("Failed to launch " + target + ": " + ex.Message, "ERR_LAUNCH");
                        return;
                    }

                    int finalPid = proc != null ? proc.Id : 0;
                    long newHwnd = 0;

                    // Wait up to 3 seconds for a real top-level window to appear
                    var sw = Stopwatch.StartNew();
                    while (sw.ElapsedMilliseconds < 3000)
                    {
                        Thread.Sleep(120);
                        var nowWins = EnumerateTopLevelWindows(false);
                        // 1. Prefer window owned by launched PID
                        if (finalPid > 0)
                        {
                            foreach (var w in nowWins)
                            {
                                if (w.Pid == finalPid) { newHwnd = w.WindowId; break; }
                            }
                            if (newHwnd != 0) break;
                        }
                        // 2. Prefer newly appeared window matching expected process name
                        foreach (var w in nowWins)
                        {
                            if (!beforeWindows.Contains(w.WindowId) &&
                                (w.Owner.Equals(expectedBase, StringComparison.OrdinalIgnoreCase) ||
                                 w.Owner.IndexOf(expectedBase, StringComparison.OrdinalIgnoreCase) >= 0))
                            {
                                finalPid = w.Pid;
                                newHwnd = w.WindowId;
                                break;
                            }
                        }
                        if (newHwnd != 0) break;
                    }

                    // 3. Single-instance fallback (e.g. Win11 Notepad opened a new tab in existing process)
                    if (newHwnd == 0)
                    {
                        foreach (var w in EnumerateTopLevelWindows(false))
                        {
                            if (w.Owner.Equals(expectedBase, StringComparison.OrdinalIgnoreCase) ||
                                w.Owner.IndexOf(expectedBase, StringComparison.OrdinalIgnoreCase) >= 0)
                            {
                                finalPid = w.Pid;
                                newHwnd = w.WindowId;
                                break;
                            }
                        }
                    }

                    bool launchSelfActivated = false;
                    bool launchFocusRestored = false;
                    if (guardFg && prevFg != IntPtr.Zero && NativeMethods.IsWindow(prevFg) && !NativeMethods.IsIconic(prevFg))
                    {
                        if (newHwnd != 0)
                        {
                            IntPtr launchedHwnd = new IntPtr(newHwnd);
                            if (launchedHwnd != prevFg && NativeMethods.IsWindow(launchedHwnd))
                            {
                                NativeMethods.SetWindowPos(
                                    launchedHwnd,
                                    prevFg,
                                    0, 0, 0, 0,
                                    NativeMethods.SWP_NOMOVE | NativeMethods.SWP_NOSIZE | NativeMethods.SWP_NOACTIVATE
                                );
                            }
                        }
                        IntPtr nowFg = NativeMethods.GetForegroundWindow();
                        if (nowFg != IntPtr.Zero && nowFg != prevFg)
                        {
                            uint nowPid;
                            NativeMethods.GetWindowThreadProcessId(nowFg, out nowPid);
                            if (finalPid <= 0 || (int)nowPid == finalPid)
                            {
                                launchSelfActivated = true;
                                launchFocusRestored = ActivateWindowReliably(prevFg);
                            }
                        }
                    }

                    string finalPath = finalPid > 0 ? GetProcessPath(finalPid) : resolved;
                    string finalName = finalPid > 0 ? GetProcessNameSafe(finalPid, finalPath) : expectedBase;
                    string bundleId = !string.IsNullOrEmpty(finalPath) ? Path.GetFileName(finalPath) : (finalName + ".exe");

                    var launchPayload = new Dictionary<string, object>
                    {
                        { "ok", true },
                        { "pid", finalPid },
                        { "name", finalName },
                        { "bundleId", bundleId },
                        { "path", finalPath }
                    };
                    if (launchSelfActivated)
                    {
                        launchPayload["appSelfActivated"] = true;
                        launchPayload["focusRestored"] = launchFocusRestored;
                    }
                    EmitJson(launchPayload);
                    break;
                }

                case "activate":
                {
                    int? pid = GetNullableInt(req, "pid");
                    if (!pid.HasValue) EmitError("Missing pid", "ERR_INVALID_ARGS");
                    var win = SelectWindow(pid.Value, null, null, null);
                    if (win == null) EmitError("App not running for pid", "ERR_NOT_FOUND");
                    bool ok = ActivateWindowReliably(win.Hwnd);
                    EmitJson(new Dictionary<string, object> { { "ok", ok }, { "pid", pid.Value } });
                    break;
                }

                case "hide":
                {
                    int? pid = GetNullableInt(req, "pid");
                    if (!pid.HasValue) EmitError("Missing pid", "ERR_INVALID_ARGS");
                    var wins = GetAppWindows(pid.Value);
                    if (wins.Count == 0) EmitError("App not running for pid", "ERR_NOT_FOUND");
                    foreach (var w in wins) NativeMethods.ShowWindow(w.Hwnd, NativeMethods.SW_MINIMIZE);
                    EmitJson(new Dictionary<string, object> { { "ok", true }, { "pid", pid.Value } });
                    break;
                }

                case "quit":
                {
                    int? pid = GetNullableInt(req, "pid");
                    if (!pid.HasValue) EmitError("Missing pid", "ERR_INVALID_ARGS");
                    bool ok = false;
                    var wins = GetAppWindows(pid.Value);
                    foreach (var w in wins)
                    {
                        NativeMethods.PostMessage(w.Hwnd, NativeMethods.WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
                        ok = true;
                    }
                    if (!ok)
                    {
                        try
                        {
                            using (Process p = Process.GetProcessById(pid.Value))
                            {
                                ok = p.CloseMainWindow();
                            }
                        }
                        catch { }
                    }
                    EmitJson(new Dictionary<string, object> { { "ok", ok }, { "pid", pid.Value } });
                    break;
                }

                case "open":
                {
                    string target = GetString(req, "target");
                    bool activate = GetBool(req, "activate", false);
                    bool guardFg = !activate && GetBool(req, "guardForeground", true);
                    if (string.IsNullOrEmpty(target)) EmitError("Missing target", "ERR_INVALID_ARGS");
                    IntPtr prevFg = guardFg ? NativeMethods.GetForegroundWindow() : IntPtr.Zero;
                    Process opened = Process.Start(new ProcessStartInfo(target) { UseShellExecute = true });
                    var openPayload = new Dictionary<string, object> { { "ok", true }, { "target", target }, { "activate", activate } };
                    if (guardFg && prevFg != IntPtr.Zero && NativeMethods.IsWindow(prevFg) && !NativeMethods.IsIconic(prevFg))
                    {
                        Thread.Sleep(250);
                        IntPtr nowFg = NativeMethods.GetForegroundWindow();
                        if (nowFg != IntPtr.Zero && nowFg != prevFg)
                        {
                            bool shouldRestore = true;
                            if (opened != null)
                            {
                                try
                                {
                                    uint nowPid;
                                    NativeMethods.GetWindowThreadProcessId(nowFg, out nowPid);
                                    if (!opened.HasExited && (int)nowPid != opened.Id)
                                    {
                                        // Only avoid restoring if opened is alive with its own window elsewhere; single-instance reuse still switches foreground
                                        shouldRestore = true;
                                    }
                                }
                                catch { }
                            }
                            if (shouldRestore)
                            {
                                openPayload["appSelfActivated"] = true;
                                openPayload["focusRestored"] = ActivateWindowReliably(prevFg);
                            }
                        }
                    }
                    EmitJson(openPayload);
                    break;
                }

                default:
                    EmitError("Unknown app-op: " + op, "ERR_INVALID_ARGS");
                    break;
            }
        }

        private static bool OpenClipboardWithRetry()
        {
            for (int i = 0; i < 12; i++)
            {
                if (NativeMethods.OpenClipboard(IntPtr.Zero)) return true;
                Thread.Sleep(15);
            }
            return false;
        }

        private static void CmdClipboard(Dictionary<string, object> req)
        {
            string op = GetString(req, "op", "read");
            if (op == "write")
            {
                string text = GetString(req, "text", "");
                if (!OpenClipboardWithRetry()) EmitError("Failed to open Windows clipboard", "ERR_CLIPBOARD");
                try
                {
                    NativeMethods.EmptyClipboard();
                    byte[] bytes = Encoding.Unicode.GetBytes(text + "\0");
                    IntPtr hGlobal = NativeMethods.GlobalAlloc(NativeMethods.GMEM_MOVEABLE, new UIntPtr((uint)bytes.Length));
                    if (hGlobal == IntPtr.Zero) EmitError("GlobalAlloc failed for clipboard", "ERR_CLIPBOARD");
                    IntPtr ptr = NativeMethods.GlobalLock(hGlobal);
                    if (ptr == IntPtr.Zero)
                    {
                        NativeMethods.GlobalFree(hGlobal);
                        EmitError("GlobalLock failed for clipboard", "ERR_CLIPBOARD");
                    }
                    try
                    {
                        Marshal.Copy(bytes, 0, ptr, bytes.Length);
                    }
                    finally
                    {
                        NativeMethods.GlobalUnlock(hGlobal);
                    }
                    if (NativeMethods.SetClipboardData(NativeMethods.CF_UNICODETEXT, hGlobal) == IntPtr.Zero)
                    {
                        NativeMethods.GlobalFree(hGlobal);
                        EmitError("SetClipboardData failed", "ERR_CLIPBOARD");
                    }
                    EmitJson(new Dictionary<string, object> { { "ok", true }, { "length", text.Length } });
                }
                finally
                {
                    NativeMethods.CloseClipboard();
                }
            }
            else
            {
                string text = "";
                if (OpenClipboardWithRetry())
                {
                    try
                    {
                        IntPtr hData = NativeMethods.GetClipboardData(NativeMethods.CF_UNICODETEXT);
                        if (hData != IntPtr.Zero)
                        {
                            IntPtr ptr = NativeMethods.GlobalLock(hData);
                            if (ptr != IntPtr.Zero)
                            {
                                try { text = Marshal.PtrToStringUni(ptr) ?? ""; }
                                finally { NativeMethods.GlobalUnlock(hData); }
                            }
                        }
                    }
                    finally
                    {
                        NativeMethods.CloseClipboard();
                    }
                }
                EmitJson(new Dictionary<string, object> { { "ok", true }, { "text", text } });
            }
        }
    }
}
