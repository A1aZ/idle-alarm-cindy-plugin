using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

internal static class Native
{
    internal const uint Layered = 0x80000, Transparent = 0x20, Topmost = 8, ToolWindow = 0x80,
        NoActivate = 0x08000000, Popup = 0x80000000, NoActivateMove = 0x0013, ShowWindowFlag = 0x0040;
    internal const uint WmFrame = 0x0113, WmDisplayChange = 0x007e, WmDpiChanged = 0x02e0,
        WmHitTest = 0x0084, WmMouseActivate = 0x0021, WmCommand = 0x8001, WmRefresh = 0x8002, WmShutdown = 0x8003;

    [StructLayout(LayoutKind.Sequential)]
    internal struct Point { internal int X, Y; }
    [StructLayout(LayoutKind.Sequential)]
    internal struct Size { internal int Width, Height; }
    [StructLayout(LayoutKind.Sequential)]
    internal struct Rect
    {
        internal int Left, Top, Right, Bottom;
        internal int Width { get { return Right - Left; } }
        internal int Height { get { return Bottom - Top; } }
        internal long Area { get { return (long)Width * Height; } }
    }
    [StructLayout(LayoutKind.Sequential)]
    internal struct Placement
    {
        internal uint Length, Flags, ShowCmd;
        internal Point MinPosition, MaxPosition;
        internal Rect NormalPosition;
    }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    internal struct MonitorInfo
    {
        internal uint Size;
        internal Rect Bounds, Work;
        internal uint Flags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
        internal string Device;
    }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    internal struct WindowClass
    {
        internal uint Size, Style;
        internal WindowProc Proc;
        internal int ClassExtra, WindowExtra;
        internal IntPtr Instance, Icon, Cursor, Background;
        internal string MenuName, ClassName;
        internal IntPtr SmallIcon;
    }
    [StructLayout(LayoutKind.Sequential)]
    internal struct Message
    {
        internal IntPtr Window;
        internal uint Id;
        internal UIntPtr WParam;
        internal IntPtr LParam;
        internal uint Time;
        internal Point Point;
        internal uint Private;
    }
    [StructLayout(LayoutKind.Sequential)]
    internal struct BitmapInfo
    {
        internal uint Size;
        internal int Width, Height;
        internal ushort Planes, BitCount;
        internal uint Compression, SizeImage;
        internal int XPelsPerMeter, YPelsPerMeter;
        internal uint ColorsUsed, ColorsImportant;
    }
    [StructLayout(LayoutKind.Sequential)]
    internal struct Blend { internal byte Op, Flags, Alpha, Format; }

    internal delegate IntPtr WindowProc(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
    internal delegate bool EnumWindowProc(IntPtr window, IntPtr param);
    internal delegate bool EnumMonitorProc(IntPtr monitor, IntPtr dc, ref Rect bounds, IntPtr param);

    [DllImport("user32.dll")] internal static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("shcore.dll")] internal static extern int SetProcessDpiAwareness(int awareness);
    [DllImport("user32.dll")] internal static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] internal static extern uint GetDpiForWindow(IntPtr window);
    [DllImport("shcore.dll")] internal static extern int GetDpiForMonitor(IntPtr monitor, int type, out uint dpiX, out uint dpiY);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] internal static extern IntPtr GetModuleHandle(string name);
    [DllImport("kernel32.dll")] internal static extern IntPtr OpenProcess(uint access, bool inherit, int id);
    [DllImport("kernel32.dll")] internal static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
    [DllImport("kernel32.dll")] internal static extern bool CloseHandle(IntPtr handle);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] internal static extern ushort RegisterClassEx(ref WindowClass cls);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    internal static extern IntPtr CreateWindowEx(uint exStyle, string cls, string title, uint style,
        int x, int y, int w, int h, IntPtr parent, IntPtr menu, IntPtr instance, IntPtr param);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] internal static extern IntPtr DefWindowProc(IntPtr hwnd, uint msg, IntPtr wp, IntPtr lp);
    [DllImport("user32.dll")] internal static extern bool DestroyWindow(IntPtr hwnd);
    [DllImport("user32.dll")] internal static extern bool ShowWindow(IntPtr hwnd, int command);
    [DllImport("user32.dll")] internal static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int w, int h, uint flags);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] internal static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr wp, IntPtr lp);
    [DllImport("user32.dll")] internal static extern void PostQuitMessage(int exitCode);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] internal static extern int GetMessage(out Message msg, IntPtr hwnd, uint min, uint max);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] internal static extern IntPtr DispatchMessage(ref Message msg);
    [DllImport("user32.dll")] internal static extern UIntPtr SetTimer(IntPtr hwnd, UIntPtr id, uint interval, IntPtr callback);
    [DllImport("user32.dll")] internal static extern bool KillTimer(IntPtr hwnd, UIntPtr id);
    [DllImport("user32.dll")] internal static extern bool EnumWindows(EnumWindowProc callback, IntPtr param);
    [DllImport("user32.dll")] internal static extern bool EnumDisplayMonitors(IntPtr dc, IntPtr clip, EnumMonitorProc callback, IntPtr param);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] internal static extern bool GetMonitorInfo(IntPtr monitor, ref MonitorInfo info);
    [DllImport("user32.dll")] internal static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] internal static extern IntPtr MonitorFromRect(ref Rect rect, uint flags);
    [DllImport("user32.dll")] internal static extern uint GetWindowThreadProcessId(IntPtr hwnd, out int processId);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] internal static extern int GetClassName(IntPtr hwnd, StringBuilder name, int maximum);
    [DllImport("user32.dll")] internal static extern IntPtr GetWindow(IntPtr hwnd, uint command);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongW")] internal static extern int GetWindowLong(IntPtr hwnd, int index);
    [DllImport("user32.dll")] internal static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] internal static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] internal static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
    [DllImport("user32.dll")] internal static extern bool GetWindowPlacement(IntPtr hwnd, ref Placement placement);
    [DllImport("user32.dll")] internal static extern IntPtr GetDC(IntPtr hwnd);
    [DllImport("user32.dll")] internal static extern int ReleaseDC(IntPtr hwnd, IntPtr dc);
    [DllImport("user32.dll", SetLastError = true)]
    internal static extern bool UpdateLayeredWindow(IntPtr hwnd, IntPtr destDc, ref Point dest, ref Size size,
        IntPtr srcDc, ref Point source, uint key, ref Blend blend, uint flags);
    [DllImport("gdi32.dll")] internal static extern IntPtr CreateCompatibleDC(IntPtr screen);
    [DllImport("gdi32.dll")] internal static extern bool DeleteDC(IntPtr dc);
    [DllImport("gdi32.dll")] internal static extern IntPtr CreateDIBSection(IntPtr dc, ref BitmapInfo info,
        uint usage, out IntPtr bits, IntPtr section, uint offset);
    [DllImport("gdi32.dll")] internal static extern IntPtr SelectObject(IntPtr dc, IntPtr obj);
    [DllImport("gdi32.dll")] internal static extern bool DeleteObject(IntPtr obj);

    internal static void EnableDpi()
    {
        try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return; }
        catch (EntryPointNotFoundException) {}
        try { if (SetProcessDpiAwareness(2) == 0) return; }
        catch (EntryPointNotFoundException) {}
        catch (DllNotFoundException) {}
        SetProcessDPIAware();
    }
}

internal static class OverlayMath
{
    internal static double Peak(bool fullscreen, int intensity)
    {
        double unit = (Math.Min(100, Math.Max(10, intensity)) - 10) / 90.0;
        return fullscreen ? Math.Min(0.42, 0.08 + 0.34 * unit) : 0.22 + 0.63 * unit;
    }

    internal static byte FrameAlpha(bool fullscreen, int intensity, double period, double elapsed)
    {
        double max = Peak(fullscreen, intensity);
        double min = max * (fullscreen ? 0.16 : 0.14);
        double wave = 0.5 - 0.5 * Math.Cos(2 * Math.PI * elapsed / period);
        int scaled = (int)Math.Round((min + (max - min) * wave) * 255);
        // Rounding 0.42 to a byte would exceed the effective opacity cap.
        return (byte)(fullscreen ? Math.Min(scaled, (int)(0.42 * 255)) : scaled);
    }

    internal static double PixelAlpha(double qx, double qy, int band, int radius, bool rim)
    {
        double distance = Math.Max(0, Math.Sqrt(qx * qx + qy * qy) - radius);
        double alpha = Math.Pow(Math.Min(1.0, distance / band), 2.2);
        return Math.Min(1.0, alpha + (rim ? 0.22 : 0));
    }
}

internal sealed class Display
{
    internal IntPtr Handle;
    internal Native.MonitorInfo Info;
    internal double Scale;
    internal object ToJson()
    {
        return new { id = Info.Device, name = Info.Device.Replace(@"\\.\", ""), width = Info.Bounds.Width,
            height = Info.Bounds.Height, scale = Scale, isPrimary = (Info.Flags & 1) != 0 };
    }
}

internal sealed class Surface : IDisposable
{
    internal IntPtr Window;
    internal readonly Display Display;
    internal readonly bool Fullscreen;
    private IntPtr dc, bitmap, oldBitmap;

    internal Surface(Display display, bool fullscreen, IntPtr module)
    {
        Display = display;
        Fullscreen = fullscreen;
        Native.Rect rect = display.Info.Bounds;
        Window = Native.CreateWindowEx(Native.Layered | Native.Transparent | Native.Topmost | Native.ToolWindow | Native.NoActivate,
            OverlayHost.VisualClass, "Cindy Idle Alarm Overlay", Native.Popup, rect.Left, rect.Top, rect.Width, rect.Height,
            IntPtr.Zero, IntPtr.Zero, module, IntPtr.Zero);
        if (Window == IntPtr.Zero) throw new InvalidOperationException("Could not create a layered desktop window.");
        try
        {
            dc = Native.CreateCompatibleDC(IntPtr.Zero);
            if (dc == IntPtr.Zero) throw new InvalidOperationException("Could not create the overlay device context.");
            Native.BitmapInfo format = new Native.BitmapInfo {
                Size = (uint)Marshal.SizeOf(typeof(Native.BitmapInfo)),
                Width = rect.Width, Height = -rect.Height, Planes = 1, BitCount = 32
            };
            IntPtr bits;
            bitmap = Native.CreateDIBSection(dc, ref format, 0, out bits, IntPtr.Zero, 0);
            if (bitmap == IntPtr.Zero || bits == IntPtr.Zero) throw new InvalidOperationException("Could not allocate overlay pixels.");
            oldBitmap = Native.SelectObject(dc, bitmap);
            if (oldBitmap == IntPtr.Zero || oldBitmap == new IntPtr(-1)) throw new InvalidOperationException("Could not select overlay pixels.");
            Render(bits, rect.Width, rect.Height, fullscreen);
        }
        catch { Dispose(); throw; }
    }

    private static unsafe void Render(IntPtr bits, int width, int height, bool fullscreen)
    {
        int* pixels = (int*)bits;
        int smaller = Math.Min(width, height);
        int band = Math.Max(1, Math.Min(Math.Max(56, Math.Min(140, (int)Math.Round(smaller * 0.085))), smaller / 3));
        int radius = (int)Math.Round(band * 0.65);
        double cx = width / 2.0, cy = height / 2.0;
        double hx = Math.Max(0, cx - band - radius), hy = Math.Max(0, cy - band - radius);
        double[] xDistances = new double[width];
        for (int x = 0; x < width; x++) xDistances[x] = Math.Max(0, Math.Abs(x + 0.5 - cx) - hx);
        for (int y = 0; y < height; y++)
        {
            double qy = Math.Max(0, Math.Abs(y + 0.5 - cy) - hy);
            for (int x = 0; x < width; x++)
            {
                if (fullscreen) { *pixels++ = unchecked((int)0xffff1e2d); continue; }
                double qx = xDistances[x];
                if (qx <= 0 && qy <= 0) { *pixels++ = 0; continue; }
                bool rim = x < 3 || width - x <= 3 || y < 3 || height - y <= 3;
                double alpha = OverlayMath.PixelAlpha(qx, qy, band, radius, rim);
                int a = (int)Math.Round(255 * alpha), g = (int)Math.Round((rim ? 59 : 36) * alpha);
                int b = (int)Math.Round((rim ? 69 : 48) * alpha);
                *pixels++ = (a << 24) | (a << 16) | (g << 8) | b;
            }
        }
    }

    internal void Present(IntPtr screen, byte alpha)
    {
        Native.Rect rect = Display.Info.Bounds;
        Native.Point dest = new Native.Point { X = rect.Left, Y = rect.Top }, origin = new Native.Point();
        Native.Size size = new Native.Size { Width = rect.Width, Height = rect.Height };
        Native.Blend blend = new Native.Blend { Alpha = alpha, Format = 1 };
        if (!Native.UpdateLayeredWindow(Window, screen, ref dest, ref size, dc, ref origin, 0, ref blend, 2))
            throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error(), "Could not present the layered window.");
    }

    internal void Show()
    {
        Native.ShowWindow(Window, 4); // SW_SHOWNOACTIVATE
        Raise();
    }

    internal void Raise()
    {
        Native.SetWindowPos(Window, new IntPtr(-1), 0, 0, 0, 0, Native.NoActivateMove | Native.ShowWindowFlag);
    }

    public void Dispose()
    {
        if (Window != IntPtr.Zero) { Native.DestroyWindow(Window); Window = IntPtr.Zero; }
        if (oldBitmap != IntPtr.Zero && oldBitmap != new IntPtr(-1)) Native.SelectObject(dc, oldBitmap);
        if (bitmap != IntPtr.Zero) Native.DeleteObject(bitmap);
        if (dc != IntPtr.Zero) Native.DeleteDC(dc);
        oldBitmap = bitmap = dc = IntPtr.Zero;
    }
}

internal sealed class MonitorTracker
{
    private readonly int hostPid;
    private string lastDevice;
    internal string WindowState { get; private set; }

    internal MonitorTracker(int hostPid) { this.hostPid = hostPid; }

    internal static List<Display> Enumerate()
    {
        List<Display> displays = new List<Display>();
        bool ok = Native.EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero,
            delegate(IntPtr handle, IntPtr dc, ref Native.Rect area, IntPtr param)
            {
                Native.MonitorInfo info = new Native.MonitorInfo { Size = (uint)Marshal.SizeOf(typeof(Native.MonitorInfo)) };
                if (!Native.GetMonitorInfo(handle, ref info) || area.Width <= 0 || area.Height <= 0) return true;
                double scale = 1;
                try
                {
                    uint dpiX, dpiY;
                    if (Native.GetDpiForMonitor(handle, 0, out dpiX, out dpiY) == 0) scale = dpiX / 96.0;
                }
                catch (EntryPointNotFoundException) {}
                catch (DllNotFoundException) {}
                displays.Add(new Display { Handle = handle, Info = info, Scale = scale });
                return true;
            }, IntPtr.Zero);
        if (!ok || displays.Count == 0) throw new InvalidOperationException("No desktop displays were returned by Win32.");
        return displays;
    }

    private sealed class Candidate
    {
        internal IntPtr Window;
        internal Native.Rect Area;
        internal int Priority;
    }

    private static bool IsCindy(int id)
    {
        if (id <= 0) return false;
        try { using (Process p = Process.GetProcessById(id)) return p.ProcessName.IndexOf("Cindy", StringComparison.OrdinalIgnoreCase) >= 0; }
        catch (ArgumentException) { return false; }
        catch (InvalidOperationException) { return false; }
    }

    private static Candidate Find(HashSet<int> pids)
    {
        Candidate best = null;
        Native.EnumWindows(delegate(IntPtr hwnd, IntPtr unused)
        {
            int pid;
            Native.GetWindowThreadProcessId(hwnd, out pid);
            if (!pids.Contains(pid) || Native.GetWindow(hwnd, 4) != IntPtr.Zero ||
                (Native.GetWindowLong(hwnd, -20) & Native.ToolWindow) != 0) return true;
            StringBuilder name = new StringBuilder(64);
            Native.GetClassName(hwnd, name, name.Capacity);
            if (name.ToString() != "Chrome_WidgetWin_1") return true;
            bool visible = Native.IsWindowVisible(hwnd);
            bool normal = visible && !Native.IsIconic(hwnd);
            int priority = normal ? 3 : visible ? 2 : 1;
            Native.Rect area;
            if (normal)
            {
                if (!Native.GetWindowRect(hwnd, out area)) return true;
            }
            else
            {
                Native.Placement placement = new Native.Placement { Length = (uint)Marshal.SizeOf(typeof(Native.Placement)) };
                if (!Native.GetWindowPlacement(hwnd, ref placement)) return true;
                area = placement.NormalPosition;
            }
            double scale = 1;
            try
            {
                uint dpi = Native.GetDpiForWindow(hwnd);
                if (dpi > 0) scale = dpi / 96.0;
            }
            catch (EntryPointNotFoundException) {}
            if (area.Width < (visible ? 500 : 600) * scale || area.Height < (visible ? 400 : 450) * scale) return true;
            if (best == null || priority > best.Priority || (priority == best.Priority && area.Area > best.Area.Area))
                best = new Candidate { Window = hwnd, Area = area, Priority = priority };
            return true;
        }, IntPtr.Zero);
        return best;
    }

    internal Display Follow(List<Display> displays)
    {
        Display last = displays.Find(d => d.Info.Device == lastDevice);
        bool knownHost = IsCindy(hostPid);
        Candidate window = knownHost ? Find(new HashSet<int> { hostPid }) : null;
        if (!knownHost)
        {
            HashSet<int> pids = new HashSet<int>();
            foreach (Process p in Process.GetProcessesByName("Cindy")) { using (p) pids.Add(p.Id); }
            window = Find(pids);
        }
        if (window != null)
        {
            WindowState = window.Priority == 3 ? "visible" : window.Priority == 2 ? "minimized" : "hidden";
            IntPtr handle = window.Priority == 3 ? Native.MonitorFromWindow(window.Window, 2)
                : Native.MonitorFromRect(ref window.Area, 2);
            Display match = window.Priority == 1 && last != null ? last : displays.Find(d => d.Handle == handle);
            if (match != null) { lastDevice = match.Info.Device; return match; }
        }
        else WindowState = "unavailable";
        return last ?? displays.Find(d => (d.Info.Flags & 1) != 0) ?? displays[0];
    }
}

internal sealed class OverlayHost
{
    internal const string VisualClass = "CindyIdleAlarmVisual";
    private const string ControlClass = "CindyIdleAlarmControl";
    private static readonly UIntPtr FrameTimer = new UIntPtr(1);
    private readonly Stopwatch clock = Stopwatch.StartNew();
    private readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 65536, RecursionLimit = 16 };
    private readonly JavaScriptSerializer inputJson = new JavaScriptSerializer { MaxJsonLength = 65536, RecursionLimit = 16 };
    private readonly ConcurrentQueue<Dictionary<string, object>> commands = new ConcurrentQueue<Dictionary<string, object>>();
    private readonly List<Surface> surfaces = new List<Surface>();
    private readonly ManualResetEvent finished = new ManualResetEvent(false);
    private readonly MonitorTracker tracker;
    private readonly int parentPid, ttl;
    private long lastMessage, frameStart, nextMonitor, nextRaise;
    private int stopping, errorCode, lastAlpha = -1;
    private IntPtr control, module;
    private bool visible, fullscreen, allDisplays;
    private int intensity = 65;
    private double period = 2.2;
    private Native.WindowProc visualProc, controlProc;

    private OverlayHost(int parentPid, int hostPid, int ttl)
    {
        this.parentPid = parentPid;
        this.ttl = ttl;
        tracker = new MonitorTracker(hostPid);
    }

    private static string Text(Dictionary<string, object> message, string key)
    {
        object value;
        return message.TryGetValue(key, out value) ? value as string : null;
    }

    private static double Number(Dictionary<string, object> message, string key, double fallback)
    {
        object value;
        if (!message.TryGetValue(key, out value) ||
            !(value is int || value is long || value is double || value is decimal)) return fallback;
        double number = Convert.ToDouble(value);
        return double.IsNaN(number) || double.IsInfinity(number) ? fallback : number;
    }

    private static void Background(ThreadStart run)
    {
        Thread thread = new Thread(run) { IsBackground = true };
        thread.Start();
    }

    private void Shutdown()
    {
        if (Interlocked.Exchange(ref stopping, 1) != 0) return;
        Native.PostMessage(control, Native.WmShutdown, IntPtr.Zero, IntPtr.Zero);
        // Terminating the process also destroys the HWNDs if the UI thread stalls.
        if (!finished.WaitOne(120)) Environment.Exit(errorCode);
    }

    private void ReadCommands()
    {
        try
        {
            using (StreamReader input = new StreamReader(Console.OpenStandardInput(), Encoding.UTF8))
            {
                string line;
                while ((line = input.ReadLine()) != null)
                {
                    if (line.Length > 65536) continue;
                    Dictionary<string, object> message;
                    try { message = inputJson.Deserialize<Dictionary<string, object>>(line); }
                    catch (ArgumentException) { continue; }
                    catch (InvalidOperationException) { continue; }
                    if (message == null) continue;
                    string type = Text(message, "type");
                    if (type == "shutdown") break;
                    if (type == "heartbeat")
                    {
                        Interlocked.Exchange(ref lastMessage, clock.ElapsedMilliseconds);
                        continue;
                    }
                    object show;
                    if (type != "apply" || !message.TryGetValue("visible", out show) || !(show is bool)) continue;
                    Interlocked.Exchange(ref lastMessage, clock.ElapsedMilliseconds);
                    commands.Enqueue(message);
                    Native.PostMessage(control, Native.WmCommand, IntPtr.Zero, IntPtr.Zero);
                }
            }
        }
        catch (IOException) {}
        catch (ObjectDisposedException) {}
        finally { Shutdown(); }
    }

    private bool WatchParent()
    {
        const uint synchronize = 0x00100000;
        IntPtr parent = Native.OpenProcess(synchronize, false, parentPid);
        if (parent == IntPtr.Zero) return false;
        if (Native.WaitForSingleObject(parent, 0) != 258) // WAIT_TIMEOUT
        {
            Native.CloseHandle(parent);
            return false;
        }
        Background(delegate {
            Native.WaitForSingleObject(parent, 0xffffffff);
            Native.CloseHandle(parent);
            Shutdown();
        });
        return true;
    }

    private void WatchHeartbeat()
    {
        while (!finished.WaitOne(40))
        {
            if (clock.ElapsedMilliseconds - Interlocked.Read(ref lastMessage) < ttl) continue;
            Shutdown();
            break;
        }
    }

    private void Write(object data)
    {
        Console.Out.WriteLine(json.Serialize(data));
        Console.Out.Flush();
    }

    private void Error(string code, string message)
    {
        errorCode = 1;
        try { Write(new { type = "error", code = code, message = message }); }
        catch (IOException) {}
    }

    private void SendState(long timestamp)
    {
        Write(new { type = "state", visible = visible, displayScope = allDisplays ? "all-displays" : "follow-cindy",
            lockedDisplays = visible ? surfaces.Select(s => s.Display.ToJson()).ToArray() : new object[0],
            cindyWindowState = tracker.WindowState, ts = timestamp });
    }

    private bool RefreshDisplays()
    {
        List<Display> displays = MonitorTracker.Enumerate();
        string previousState = tracker.WindowState;
        Display selected = tracker.Follow(displays);
        if (!allDisplays) displays = new List<Display> { selected };
        bool changed = previousState != tracker.WindowState;
        for (int index = surfaces.Count - 1; index >= 0; index--)
        {
            Surface surface = surfaces[index];
            Display matching = displays.Find(d => d.Info.Device == surface.Display.Info.Device);
            if (matching != null && matching.Info.Bounds.Equals(surface.Display.Info.Bounds) &&
                matching.Scale == surface.Display.Scale && matching.Info.Flags == surface.Display.Info.Flags &&
                fullscreen == surface.Fullscreen) continue;
            surface.Dispose();
            surfaces.RemoveAt(index);
            changed = true;
        }
        foreach (Display display in displays)
        {
            if (surfaces.Any(s => s.Display.Info.Device == display.Info.Device)) continue;
            surfaces.Add(new Surface(display, fullscreen, module));
            changed = true;
        }
        if (changed)
        {
            lastAlpha = -1;
            Frame();
            foreach (Surface surface in surfaces) surface.Show();
        }
        return changed;
    }

    private void Frame()
    {
        byte alpha = OverlayMath.FrameAlpha(fullscreen, intensity, period, (clock.ElapsedMilliseconds - frameStart) / 1000.0);
        if (lastAlpha == alpha) return;
        IntPtr screen = Native.GetDC(IntPtr.Zero);
        try { foreach (Surface surface in surfaces) surface.Present(screen, alpha); }
        finally { if (screen != IntPtr.Zero) Native.ReleaseDC(IntPtr.Zero, screen); }
        lastAlpha = alpha;
    }

    private void Apply(Dictionary<string, object> message)
    {
        bool wasVisible = visible;
        visible = (bool)message["visible"];
        fullscreen = Text(message, "visualMode") == "fullscreen";
        allDisplays = Text(message, "displayScope") == "all-displays";
        intensity = (int)Math.Round(Math.Min(100, Math.Max(10, Number(message, "intensity", 65))));
        double nextPeriod = Math.Min(6, Math.Max(0.8, Number(message, "breathPeriodSec", 2.2)));
        long now = clock.ElapsedMilliseconds;
        if (!wasVisible) frameStart = now;
        else if (period != nextPeriod) frameStart = now - (long)((now - frameStart) % (period * 1000) * (nextPeriod / period));
        period = nextPeriod;
        if (visible)
        {
            RefreshDisplays();
            Frame();
            foreach (Surface surface in surfaces) surface.Show();
            if (!wasVisible && Native.SetTimer(control, FrameTimer, 16, IntPtr.Zero) == UIntPtr.Zero)
                throw new InvalidOperationException("Could not start the overlay frame timer.");
            nextMonitor = now + 500;
            nextRaise = now + 2000;
        }
        else
        {
            Native.KillTimer(control, FrameTimer);
            foreach (Surface surface in surfaces) Native.ShowWindow(surface.Window, 0);
        }
        SendState((long)Number(message, "ts", 0));
    }

    private IntPtr OnVisual(IntPtr hwnd, uint message, IntPtr wParam, IntPtr lParam)
    {
        if (message == Native.WmHitTest) return new IntPtr(-1); // HTTRANSPARENT
        if (message == Native.WmMouseActivate) return new IntPtr(3); // MA_NOACTIVATE
        if (message == Native.WmDpiChanged && control != IntPtr.Zero)
            Native.PostMessage(control, Native.WmRefresh, IntPtr.Zero, IntPtr.Zero);
        return Native.DefWindowProc(hwnd, message, wParam, lParam);
    }

    private IntPtr OnControl(IntPtr hwnd, uint message, IntPtr wParam, IntPtr lParam)
    {
        try
        {
            if (message == Native.WmShutdown)
            {
                Native.PostQuitMessage(errorCode);
                return IntPtr.Zero;
            }
            if (message == Native.WmCommand)
            {
                Dictionary<string, object> command;
                while (Volatile.Read(ref stopping) == 0 && commands.TryDequeue(out command)) Apply(command);
                return IntPtr.Zero;
            }
            if (visible && (message == Native.WmFrame || message == Native.WmRefresh || message == Native.WmDisplayChange))
            {
                long now = clock.ElapsedMilliseconds;
                if (message != Native.WmFrame || now >= nextMonitor)
                {
                    if (RefreshDisplays()) SendState(0);
                    nextMonitor = now + 500;
                }
                Frame();
                if (now >= nextRaise)
                {
                    foreach (Surface surface in surfaces) surface.Raise();
                    nextRaise = now + 2000;
                }
                return IntPtr.Zero;
            }
        }
        catch (Exception error)
        {
            Error("OVERLAY_RENDER_FAILED", error.Message);
            Native.PostQuitMessage(errorCode);
            return IntPtr.Zero;
        }
        return Native.DefWindowProc(hwnd, message, wParam, lParam);
    }

    private void Register(string name, Native.WindowProc proc)
    {
        Native.WindowClass cls = new Native.WindowClass {
            Size = (uint)Marshal.SizeOf(typeof(Native.WindowClass)), ClassName = name, Instance = module, Proc = proc
        };
        if (Native.RegisterClassEx(ref cls) == 0) throw new InvalidOperationException("Could not register the overlay window class.");
    }

    private int Run()
    {
        try
        {
            module = Native.GetModuleHandle(null);
            visualProc = OnVisual;
            controlProc = OnControl;
            Register(VisualClass, visualProc);
            Register(ControlClass, controlProc);
            control = Native.CreateWindowEx(Native.ToolWindow | Native.NoActivate, ControlClass, "", Native.Popup,
                0, 0, 0, 0, IntPtr.Zero, IntPtr.Zero, module, IntPtr.Zero);
            if (control == IntPtr.Zero) throw new InvalidOperationException("Could not create the overlay controller.");
            if (!WatchParent()) return 0;
            Interlocked.Exchange(ref lastMessage, clock.ElapsedMilliseconds);
            Background(ReadCommands);
            Background(WatchHeartbeat);
            List<Display> displays = MonitorTracker.Enumerate();
            Write(new { type = "ready", pid = Process.GetCurrentProcess().Id, platform = "win32",
                displays = displays.Select(d => d.ToJson()).ToArray() });
            Native.Message message;
            while (Native.GetMessage(out message, IntPtr.Zero, 0, 0) > 0) Native.DispatchMessage(ref message);
        }
        catch (Exception error) { Error("OVERLAY_START_FAILED", error.Message); }
        finally
        {
            foreach (Surface surface in surfaces) surface.Dispose();
            if (control != IntPtr.Zero) Native.DestroyWindow(control);
            finished.Set();
        }
        return errorCode;
    }

    private static string Argument(string[] args, string name)
    {
        int index = Array.IndexOf(args, name);
        return index >= 0 && index + 1 < args.Length ? args[index + 1] : null;
    }

    private static int Main(string[] args)
    {
        Native.EnableDpi();
        int parent, host, ttl;
        string key = Argument(args, "--instance-key");
        if (!int.TryParse(Argument(args, "--parent-pid"), out parent) || parent <= 0 ||
            string.IsNullOrEmpty(key) || key.Length > 64 || !key.All(c => char.IsLetterOrDigit(c) || c == '-' || c == '_'))
            return 2;
        int.TryParse(Argument(args, "--host-pid"), out host);
        if (!int.TryParse(Argument(args, "--heartbeat-ttl-ms"), out ttl)) ttl = 6000;
        using (Mutex mutex = new Mutex(false, @"Local\idle-alarm-cindy-plugin-overlay-" + key))
        {
            bool acquired;
            try { acquired = mutex.WaitOne(300); }
            catch (AbandonedMutexException) { acquired = true; }
            if (!acquired)
            {
                Console.WriteLine("{\"type\":\"error\",\"code\":\"OVERLAY_ALREADY_RUNNING\",\"message\":\"An overlay is already running for this desktop.\"}");
                return 3;
            }
            try { return new OverlayHost(parent, host, Math.Max(1000, Math.Min(6000, ttl))).Run(); }
            finally { mutex.ReleaseMutex(); }
        }
    }
}
