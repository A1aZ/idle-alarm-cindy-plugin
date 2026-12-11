using System;
using System.Diagnostics;
using System.Globalization;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;

internal static class WindowsProbe
{
    private delegate bool Visit(IntPtr hwnd, IntPtr state);

    [StructLayout(LayoutKind.Sequential)]
    private struct Rect { internal int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)]
    private struct Point { internal int X, Y; }

    [DllImport("user32.dll")] private static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] private static extern bool EnumWindows(Visit callback, IntPtr state);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr hwnd, StringBuilder name, int count);
    [DllImport("user32.dll")] private static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern int GetWindowThreadProcessId(IntPtr hwnd, out int pid);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongW")] private static extern int GetWindowLong(IntPtr hwnd, int index);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam,
        uint flags, uint timeout, out IntPtr result);
    [DllImport("user32.dll")] private static extern IntPtr GetDC(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern int ReleaseDC(IntPtr hwnd, IntPtr dc);
    [DllImport("gdi32.dll")] private static extern uint GetPixel(IntPtr dc, int x, int y);
    [DllImport("kernel32.dll")] private static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
    [DllImport("kernel32.dll")] private static extern uint WaitForSingleObject(IntPtr handle, uint timeout);
    [DllImport("kernel32.dll")] private static extern bool GetProcessTimes(IntPtr handle, out long created,
        out long exited, out long kernel, out long user);
    [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr handle);

    private static long ExitTime(IntPtr process)
    {
        long created, exited, kernel, user;
        if (WaitForSingleObject(process, 15000) != 0 || !GetProcessTimes(process, out created, out exited, out kernel, out user))
            throw new InvalidOperationException("No kernel exit timestamp was available.");
        return exited;
    }

    private static void WatchExit(int parent, int overlay)
    {
        IntPtr first = OpenProcess(0x00101000, false, parent), last = OpenProcess(0x00101000, false, overlay);
        try
        {
            if (first == IntPtr.Zero || last == IntPtr.Zero) throw new InvalidOperationException("Could not hold both process handles.");
            Console.WriteLine("{\"type\":\"watching\"}");
            long parentExit = ExitTime(first), overlayExit = ExitTime(last);
            Console.WriteLine("{{\"type\":\"elapsed\",\"ms\":{0}}}", ((overlayExit - parentExit) / 10000.0).ToString(CultureInfo.InvariantCulture));
        }
        finally
        {
            if (first != IntPtr.Zero) CloseHandle(first);
            if (last != IntPtr.Zero) CloseHandle(last);
        }
    }

    private static void SampleMath(string binary)
    {
        Type math = Assembly.LoadFrom(binary).GetType("OverlayMath", true);
        const BindingFlags method = BindingFlags.Static | BindingFlags.NonPublic;
        MethodInfo pixel = math.GetMethod("PixelAlpha", method);
        MethodInfo frame = math.GetMethod("FrameAlpha", method);
        MethodInfo peak = math.GetMethod("Peak", method);
        Func<double, double, double> alpha = (x, y) => (double)pixel.Invoke(null, new object[] { x, y, 80, 52, false });
        Func<double, byte> opacity = time => (byte)frame.Invoke(null, new object[] { true, 100, 2.2, time });
        double[] samples = { alpha(0, 0), alpha(52, 0), alpha(53, 0), alpha(70, 0), alpha(110, 0), alpha(132, 0),
            alpha(132 / Math.Sqrt(2), 132 / Math.Sqrt(2)), (double)peak.Invoke(null, new object[] { true, 100 }),
            opacity(0) / 255.0, opacity(1.1) / 255.0, opacity(2.2) / 255.0 };
        Console.WriteLine(string.Join(" ", Array.ConvertAll(samples, value => value.ToString("R", CultureInfo.InvariantCulture))));
    }

    private static int Owner(IntPtr window)
    {
        int pid;
        GetWindowThreadProcessId(window, out pid);
        return pid;
    }

    private static long Query(IntPtr hwnd, uint message)
    {
        IntPtr result;
        if (SendMessageTimeout(hwnd, message, IntPtr.Zero, IntPtr.Zero, 2, 500, out result) == IntPtr.Zero)
            throw new InvalidOperationException("Overlay did not answer a Win32 message.");
        return result.ToInt64();
    }

    public static int Main(string[] args)
    {
        SetProcessDpiAwarenessContext(new IntPtr(-4));
        string mode = args[0];
        if (mode == "watch") { WatchExit(int.Parse(args[1]), int.Parse(args[2])); return 0; }
        if (mode == "math") { SampleMath(args[1]); return 0; }
        if (mode == "focus")
        {
            Console.WriteLine(GetForegroundWindow().ToInt64());
            return 0;
        }
        if (mode == "sample")
        {
            int x = int.Parse(args[1]), y = int.Parse(args[2]);
            IntPtr dc = GetDC(IntPtr.Zero);
            try
            {
                uint rgb = GetPixel(dc, x, y);
                Console.WriteLine("{0} {1} {2}", rgb & 255, (rgb >> 8) & 255, (rgb >> 16) & 255);
            }
            finally { ReleaseDC(IntPtr.Zero, dc); }
            return 0;
        }
        int wanted = int.Parse(args[1]), count = 0;
        IntPtr window = IntPtr.Zero;
        EnumWindows(delegate(IntPtr candidate, IntPtr unused) {
            if (Owner(candidate) == wanted && IsWindowVisible(candidate))
            {
                StringBuilder name = new StringBuilder(64);
                GetClassName(candidate, name, name.Capacity);
                if (name.ToString() == "CindyIdleAlarmVisual") { window = candidate; count++; }
            }
            return true;
        }, IntPtr.Zero);
        if (window == IntPtr.Zero)
        {
            Console.WriteLine("{\"count\":0}");
            return 0;
        }
        Rect rect;
        GetWindowRect(window, out rect);
        int xMid = (rect.Left + rect.Right) / 2, yMid = (rect.Top + rect.Bottom) / 2, edgeX = rect.Left + 2;
        int centerOwner = Owner(WindowFromPoint(new Point { X = xMid, Y = yMid }));
        int edgeOwner = Owner(WindowFromPoint(new Point { X = edgeX, Y = yMid }));
        Console.WriteLine(string.Format(CultureInfo.InvariantCulture,
            "{{\"count\":{0},\"style\":{1},\"hitTest\":{2},\"mouseActivate\":{3},\"foreground\":{4}," +
            "\"centerX\":{5},\"y\":{6},\"edgeX\":{7},\"centerHitOwner\":{8},\"edgeHitOwner\":{9}}}",
            count, GetWindowLong(window, -20), Query(window, 0x0084), Query(window, 0x0021),
            GetForegroundWindow().ToInt64(), xMid, yMid, edgeX, centerOwner, edgeOwner));
        return 0;
    }
}
