# For edge-strip-ui.mjs: tells Windows that a bar which hides itself lives at the right edge of a monitor (an invisible window of this
# process), so Chromium leaves two open columns there, as it leaves two rows over a real taskbar. The right edge, because Chromium asks
# for one bar per edge and the person's own taskbar may hold the bottom one: that is not touched. Undone at the end.
param([long]$Hwnd, [int]$Seconds = 60)
Add-Type -ReferencedAssemblies System.Windows.Forms @'
using System; using System.Runtime.InteropServices; using System.Windows.Forms;
public static class Bar {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct ABD { public uint cb; public IntPtr h; public uint msg; public uint edge; public RECT rc; public IntPtr lp; }
  [DllImport("shell32.dll")] static extern UIntPtr SHAppBarMessage(uint m, ref ABD d);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr c);
  [StructLayout(LayoutKind.Sequential)] public struct MI { public int cb; public RECT mon, work; public uint flags; }
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint f);
  [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr m, ref MI i);
  public static void Run(long of, int seconds) {
    SetProcessDpiAwarenessContext(new IntPtr(-4));
    // the monitor that window is on, in real pixels
    var m = new MI(); m.cb = Marshal.SizeOf(m); GetMonitorInfo(MonitorFromWindow(new IntPtr(of), 2), ref m);
    if ((m.flags & 1) != 0) { Console.WriteLine("primary monitor: left alone"); return; }
    // Chromium believes a bar that is always on top, on that monitor: made so from the start (a hidden window does not take it later), never shown
    var f = new NativeWindow();
    f.CreateHandle(new CreateParams { X = m.mon.R - 2, Y = m.mon.T + 10, Width = 2, Height = 2, Style = unchecked((int)0x80000000), ExStyle = 0x08000088 });
    var d = new ABD { h = f.Handle, msg = 0x8001, edge = 2, rc = m.mon }; d.cb = (uint)Marshal.SizeOf(d);
    SHAppBarMessage(0, ref d);
    d.lp = new IntPtr(1);
    Console.WriteLine("registered " + SHAppBarMessage(8, ref d)); Console.Out.Flush();
    try { var end = DateTime.Now.AddSeconds(seconds); while (DateTime.Now < end) { Application.DoEvents(); System.Threading.Thread.Sleep(50); } }
    finally { d.lp = IntPtr.Zero; SHAppBarMessage(8, ref d); SHAppBarMessage(1, ref d); f.DestroyHandle(); Console.WriteLine("removed"); }
  }
}
'@
[Bar]::Run($Hwnd, $Seconds)
