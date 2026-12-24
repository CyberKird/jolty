// The helper's quick way to read the screen, as C# source joined to helper-source.ts: DXGI desktop duplication. Windows hands over the
// picture of a monitor only when it changed, straight from the graphics card, where the old way (BitBlt) reads the whole screen again
// each time, 55 ms of it at 4K. Windows excluded from capture are left out here as well. Whatever goes wrong here (another graphics
// card, a turned monitor, the lock screen, too many programs recording) makes Frame return null, and the caller reads the old way.
// The interfaces are called by their place in the vtable: C# 5 without any library.
// C# 5, no backticks and no dollar-brace sequences (see helper-source.ts).
export const SCREEN_SOURCE = String.raw`
static unsafe class Dup
{
    [DllImport("dxgi.dll")] static extern int CreateDXGIFactory1(ref Guid id, out IntPtr f);
    [DllImport("d3d11.dll")] static extern int D3D11CreateDevice(IntPtr adapter, int driver, IntPtr sw, uint flags, IntPtr levels, uint n, uint sdk, out IntPtr dev, IntPtr level, out IntPtr ctx);
    [DllImport("kernel32.dll", EntryPoint = "RtlMoveMemory")] static extern void Copy(byte* d, byte* s, IntPtr n);

    [UnmanagedFunctionPointer(CallingConvention.StdCall)] public delegate uint FRelease(IntPtr o);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] public delegate int FQuery(IntPtr o, ref Guid id, out IntPtr r);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] public delegate int FEnum(IntPtr o, uint i, out IntPtr r);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] public delegate int FDesc(IntPtr o, byte* d);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] public delegate int FDuplicate(IntPtr o, IntPtr dev, out IntPtr r);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] public delegate int FAcquire(IntPtr o, uint ms, long* info, out IntPtr res);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] public delegate int FPlain(IntPtr o);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] public delegate int FTexture(IntPtr o, uint* desc, IntPtr init, out IntPtr r);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] public delegate void FCopy(IntPtr o, IntPtr dst, IntPtr src);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] public delegate int FMap(IntPtr o, IntPtr res, uint sub, int type, uint flags, out Mapped m);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] public delegate void FUnmap(IntPtr o, IntPtr res, uint sub);
    [StructLayout(LayoutKind.Sequential)] public struct Mapped { public IntPtr data; public uint row, depth; }

    static T At<T>(IntPtr o, int slot) where T : class
    {
        return (T)(object)Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(Marshal.ReadIntPtr(o), slot * IntPtr.Size), typeof(T));
    }
    static void Drop(ref IntPtr o) { if (o != IntPtr.Zero) At<FRelease>(o, 2)(o); o = IntPtr.Zero; }

    /// One monitor being read, with its picture as it was at the last change.
    public class Screen
    {
        public int x, y, w, h;
        public byte* px;
        /// goes up with every new picture
        public long n;
        internal IntPtr mem = IntPtr.Zero, dev = IntPtr.Zero, ctx = IntPtr.Zero, dup = IntPtr.Zero, stage = IntPtr.Zero;
        internal FAcquire acquire; internal FPlain release; internal FCopy copy; internal FMap map; internal FUnmap unmap;
    }
    static readonly List<Screen> open = new List<Screen>();
    static long failedAt = 0;
    /// The last run of the helper ended badly: only the old way from now on.
    public static bool off = false;
    static long frames = 0;

    static bool Lately(long at, double seconds) { return at != 0 && (Stopwatch.GetTimestamp() - at) / (double)Stopwatch.Frequency < seconds; }

    static void Close(Screen s)
    {
        Drop(ref s.stage); Drop(ref s.dup); Drop(ref s.ctx); Drop(ref s.dev);
        if (s.mem != IntPtr.Zero) Marshal.FreeHGlobal(s.mem);
        s.mem = IntPtr.Zero; s.px = null;
        open.Remove(s);
    }

    /// Nobody has looked for a while: Windows stops making the copies.
    public static void CloseAll() { while (open.Count > 0) Close(open[0]); }

    static Screen Open(int x, int y, int w, int h)
    {
        IntPtr factory = IntPtr.Zero;
        var fid = new Guid("770aae78-f26f-4dba-a829-253c83d1b387");
        if (CreateDXGIFactory1(ref fid, out factory) < 0) return null;
        try
        {
            IntPtr adapter;
            for (uint a = 0; At<FEnum>(factory, 7)(factory, a, out adapter) >= 0; a++)
            {
                try
                {
                    IntPtr output;
                    for (uint o = 0; At<FEnum>(adapter, 7)(adapter, o, out output) >= 0; o++)
                    {
                        try
                        {
                            byte* d = stackalloc byte[96];
                            if (At<FDesc>(output, 7)(output, d) < 0) continue;
                            int* r = (int*)(d + 64);
                            if (r[4] == 0 || x < r[0] || y < r[1] || x + w > r[2] || y + h > r[3]) continue;
                            // a turned monitor comes unturned: the old way knows how
                            if (r[5] > 1) return null;
                            var s = new Screen();
                            s.x = r[0]; s.y = r[1]; s.w = r[2] - r[0]; s.h = r[3] - r[1];
                            if (!Start(s, adapter, output)) { Close(s); return null; }
                            open.Add(s);
                            return s;
                        }
                        finally { Drop(ref output); }
                    }
                }
                finally { Drop(ref adapter); }
            }
        }
        finally { Drop(ref factory); }
        return null;
    }

    static bool Start(Screen s, IntPtr adapter, IntPtr output)
    {
        if (D3D11CreateDevice(adapter, 0, IntPtr.Zero, 0x20, IntPtr.Zero, 0, 7, out s.dev, IntPtr.Zero, out s.ctx) < 0) return false;
        IntPtr out1;
        var oid = new Guid("00cddea8-939b-4b83-a340-a685226666cc");
        if (At<FQuery>(output, 0)(output, ref oid, out out1) < 0) return false;
        try { if (At<FDuplicate>(out1, 22)(out1, s.dev, out s.dup) < 0) return false; } finally { Drop(ref out1); }
        uint* t = stackalloc uint[11];
        t[0] = (uint)s.w; t[1] = (uint)s.h; t[2] = 1; t[3] = 1; t[4] = 87; t[5] = 1; t[6] = 0; t[7] = 3; t[8] = 0; t[9] = 0x20000; t[10] = 0;
        if (At<FTexture>(s.dev, 5)(s.dev, t, IntPtr.Zero, out s.stage) < 0) return false;
        s.acquire = At<FAcquire>(s.dup, 8); s.release = At<FPlain>(s.dup, 14);
        s.copy = At<FCopy>(s.ctx, 47); s.map = At<FMap>(s.ctx, 14); s.unmap = At<FUnmap>(s.ctx, 15);
        s.mem = Marshal.AllocHGlobal((IntPtr)((long)s.w * s.h * 4));
        // the first picture is the whole screen; without one there is nothing to work with
        return Read(s, 250) == 1;
    }

    /// 1: a new picture, 0: the screen is as it was, -1: this monitor has to be opened again.
    static int Read(Screen s, uint ms)
    {
        long* info = stackalloc long[6];
        for (int tries = 0; tries < 12; tries++)
        {
            IntPtr res;
            int hr = s.acquire(s.dup, ms, info, out res);
            if (hr == unchecked((int)0x887A0027)) return 0;
            if (hr < 0) return -1;
            try
            {
                // only the pointer moved: no picture in this one
                if (info[0] == 0) continue;
                IntPtr tex;
                var tid = new Guid("6f15aaf2-d208-4e89-9ab4-489535d34f9c");
                if (At<FQuery>(res, 0)(res, ref tid, out tex) < 0) return -1;
                try
                {
                    uint* d = stackalloc uint[11];
                    At<FTexDesc>(tex, 10)(tex, d);
                    if (d[0] != s.w || d[1] != s.h || d[4] != 87) return -1;
                    s.copy(s.ctx, s.stage, tex);
                }
                finally { Drop(ref tex); }
            }
            finally { Drop(ref res); s.release(s.dup); }
            Mapped m;
            if (s.map(s.ctx, s.stage, 0, 1, 0, out m) < 0) return -1;
            byte* from = (byte*)m.data, to = (byte*)s.mem;
            long row = m.row, own = (long)s.w * 4;
            Parallel.For(0, (s.h + 63) / 64, delegate (int b) { for (int y = b * 64; y < Math.Min(s.h, b * 64 + 64); y++) Copy(to + y * own, from + y * row, (IntPtr)own); });
            s.unmap(s.ctx, s.stage, 0);
            s.px = to;
            s.n = ++frames;
            return 1;
        }
        return 0;
    }
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] public delegate void FTexDesc(IntPtr o, uint* d);

    public static void Row(byte* to, Screen s, int x, int y, int w) { Copy(to, s.px + ((long)(y - s.y) * s.w + x - s.x) * 4, (IntPtr)((long)w * 4)); }

    /// The monitor that shows the whole of this rectangle, its picture as it is now; null: read it the old way.
    public static Screen Frame(int x, int y, int w, int h)
    {
        if (off) return null;
        for (int tries = 0; tries < 2; tries++)
        {
            Screen s = null;
            foreach (var o in open) if (x >= o.x && y >= o.y && x + w <= o.x + o.w && y + h <= o.y + o.h) s = o;
            if (s != null)
            {
                if (Read(s, 0) >= 0) return s;
                Close(s);
            }
            if (Lately(failedAt, 20)) return null;
            try { s = Open(x, y, w, h); } catch { s = null; }
            if (s != null) return s;
        }
        failedAt = Stopwatch.GetTimestamp();
        return null;
    }
}
`
