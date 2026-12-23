# For edge-strip-ui.mjs. Says how much of its monitor the page of a window covers and how many pixels of the monitor's last two rows (or
# columns) show the test's magenta, as they really are on the screen.
param([long]$Hwnd)
Add-Type -ReferencedAssemblies System.Drawing @'
using System; using System.Drawing; using System.Runtime.InteropServices;
public static class Rows {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct MI { public int cb; public RECT mon, work; public uint flags; }
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr c);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint f);
  [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr m, ref MI i);
  static int Bright(int x, int y, int w, int t) {
    int n = 0;
    using (var b = new Bitmap(w, t)) {
      using (var g = Graphics.FromImage(b)) g.CopyFromScreen(x, y, 0, 0, b.Size);
      for (int i = 0; i < w; i++) for (int j = 0; j < t; j++) { var q = b.GetPixel(i, j); if (q.R > 200 && q.B > 200 && q.G < 60) n++; }
    }
    return n;
  }
  public static string Go(long of) {
    SetProcessDpiAwarenessContext(new IntPtr(-4));
    var h = new IntPtr(of); RECT c; var m = new MI(); m.cb = Marshal.SizeOf(m); GetMonitorInfo(MonitorFromWindow(h, 2), ref m);
    GetClientRect(h, out c); var d = m.mon; int W = d.R - d.L, H = d.B - d.T;
    return "open " + (W - c.R) + "x" + (H - c.B) + " bright below " + Bright(d.L, d.B - 2, W, 2) + " right " + Bright(d.R - 2, d.T, 2, H);
  }
}
'@
[Rows]::Go($Hwnd)
