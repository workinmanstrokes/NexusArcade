using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

namespace NexusArcadeDocker
{
    static class StageDocker
    {
        private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool IsWindow(IntPtr hWnd);

        [DllImport("user32.dll", EntryPoint = "GetWindowLongPtr")]
        private static extern IntPtr GetWindowLongPtr64(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll", EntryPoint = "SetWindowLongPtr")]
        private static extern IntPtr SetWindowLongPtr64(IntPtr hWnd, int nIndex, IntPtr dwNewLong);

        [DllImport("user32.dll")]
        private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        private static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

        private const int GWL_STYLE = -16;
        private const int GWL_HWNDPARENT = -8;
        private const long WS_CAPTION = 0x00C00000L;
        private const long WS_THICKFRAME = 0x00040000L;
        private const long WS_MINIMIZEBOX = 0x00020000L;
        private const long WS_MAXIMIZEBOX = 0x00010000L;
        private const long WS_POPUP = unchecked((long)0x80000000L);

        private const uint SWP_NOZORDER = 0x0004;
        private const uint SWP_NOACTIVATE = 0x0010;
        private const uint SWP_FRAMECHANGED = 0x0020;
        private const uint SWP_SHOWWINDOW = 0x0040;
        private const uint WM_CLOSE = 0x0010;

        static IntPtr FindGameWindow(uint targetPid, string procNameHint)
        {
            IntPtr found = IntPtr.Zero;
            EnumWindows((hWnd, lParam) =>
            {
                if (!IsWindowVisible(hWnd)) return true;
                uint pid;
                GetWindowThreadProcessId(hWnd, out pid);
                if (pid == targetPid)
                {
                    found = hWnd;
                    return false;
                }
                if (!string.IsNullOrEmpty(procNameHint))
                {
                    try
                    {
                        var p = Process.GetProcessById((int)pid);
                        if (string.Equals(p.ProcessName, procNameHint, StringComparison.OrdinalIgnoreCase))
                        {
                            found = hWnd;
                            return false;
                        }
                    }
                    catch { }
                }
                return true;
            }, IntPtr.Zero);
            return found;
        }

        static int Main(string[] args)
        {
            if (args.Length < 2) return 1;
            string mode = args[0].ToLowerInvariant();

            if (mode == "dock" && args.Length >= 7)
            {
                uint pid = uint.Parse(args[1]);
                IntPtr ownerHwnd = new IntPtr(long.Parse(args[2]));
                int x = int.Parse(args[3]);
                int y = int.Parse(args[4]);
                int w = int.Parse(args[5]);
                int h = int.Parse(args[6]);

                string procName = "";
                try { procName = Process.GetProcessById((int)pid).ProcessName; } catch { }

                IntPtr gameHwnd = IntPtr.Zero;
                for (int attempt = 0; attempt < 85; attempt++)
                {
                    gameHwnd = FindGameWindow(pid, procName);
                    if (gameHwnd != IntPtr.Zero) break;
                    Thread.Sleep(120);
                }

                if (gameHwnd == IntPtr.Zero) return 2;

                long style = GetWindowLongPtr64(gameHwnd, GWL_STYLE).ToInt64();
                style &= ~(WS_CAPTION | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX);
                style |= WS_POPUP;
                SetWindowLongPtr64(gameHwnd, GWL_STYLE, new IntPtr(style));

                if (ownerHwnd != IntPtr.Zero)
                {
                    SetWindowLongPtr64(gameHwnd, GWL_HWNDPARENT, ownerHwnd);
                }

                SetWindowPos(gameHwnd, IntPtr.Zero, x, y, w, h, SWP_FRAMECHANGED | SWP_SHOWWINDOW);
                Console.WriteLine(gameHwnd.ToInt64().ToString());
                return 0;
            }

            if (mode == "move" && args.Length >= 6)
            {
                IntPtr hwnd = new IntPtr(long.Parse(args[1]));
                if (!IsWindow(hwnd)) return 3;
                int x = int.Parse(args[2]);
                int y = int.Parse(args[3]);
                int w = int.Parse(args[4]);
                int h = int.Parse(args[5]);
                SetWindowPos(hwnd, IntPtr.Zero, x, y, w, h, SWP_NOZORDER | SWP_NOACTIVATE | SWP_SHOWWINDOW);
                return 0;
            }

            if (mode == "hide" && args.Length >= 2)
            {
                IntPtr hwnd = new IntPtr(long.Parse(args[1]));
                if (IsWindow(hwnd)) ShowWindow(hwnd, 0);
                return 0;
            }

            if (mode == "show" && args.Length >= 2)
            {
                IntPtr hwnd = new IntPtr(long.Parse(args[1]));
                if (IsWindow(hwnd)) ShowWindow(hwnd, 8); // SW_SHOWNA
                return 0;
            }

            if (mode == "close" && args.Length >= 2)
            {
                IntPtr hwnd = new IntPtr(long.Parse(args[1]));
                if (IsWindow(hwnd)) PostMessage(hwnd, WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
                return 0;
            }

            return 1;
        }
    }
}
