// The helper's eyes, as C# source joined to helper-source.ts: a GDI picture of a part of the desktop, shrunk, with the
// pointer painted in and encoded to JPEG in one go, plus cheap block signatures of it. The signatures answer "did
// anything change", "is it still" and "does this spot look like it did in the picture the model has" without keeping
// pictures around. Windows Jolty excludes from capture (its own overlay) are left out by Windows here as well.
// C# 5, no backticks and no dollar-brace sequences (see helper-source.ts).
export const CAPTURE_SOURCE = String.raw`
static class Gdi
{
    [StructLayout(LayoutKind.Sequential)] public struct BITMAPINFO { public int size, w, h; public short planes, bpp; public int comp, img, xp, yp, used, imp, pad; }
    [StructLayout(LayoutKind.Sequential)] public struct CURSORINFO { public int size, flags; public IntPtr cursor; public int x, y; }
    [DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr h);
    [DllImport("user32.dll")] public static extern int ReleaseDC(IntPtr h, IntPtr dc);
    [DllImport("user32.dll")] public static extern bool GetCursorInfo(ref CURSORINFO c);
    [DllImport("user32.dll")] public static extern IntPtr LoadCursor(IntPtr inst, IntPtr id);
    [DllImport("gdi32.dll")] public static extern IntPtr CreateCompatibleDC(IntPtr dc);
    [DllImport("gdi32.dll")] public static extern IntPtr SelectObject(IntPtr dc, IntPtr o);
    [DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr o);
    [DllImport("gdi32.dll")] public static extern bool DeleteDC(IntPtr dc);
    [DllImport("gdi32.dll")] public static extern bool BitBlt(IntPtr d, int x, int y, int w, int h, IntPtr s, int sx, int sy, uint rop);
    [DllImport("gdi32.dll")] public static extern IntPtr CreateDIBSection(IntPtr dc, ref BITMAPINFO b, uint usage, out IntPtr bits, IntPtr section, uint offset);
}

/// Mean colour and exact hash of every 8 x 8 block of a region of the desktop.
class Sig
{
    public const int B = 8;
    public int x, y, w, h, bw, bh;
    public uint[] hash;
    public byte[] mean;
    public bool SameRegion(Sig o) { return o != null && x == o.x && y == o.y && w == o.w && h == o.h; }
}

static unsafe class Cap
{
    static readonly object Lock = new object();
    /// [0] is the display or window being watched, [1] a small spot of it: both stay allocated while in use
    class Buf { public IntPtr dc = IntPtr.Zero, dib = IntPtr.Zero, bits = IntPtr.Zero; public int w, h; }
    static readonly Buf[] bufs = { new Buf(), new Buf() };
    static long usedAt;
    // the last look at a whole region, while its pixels are still in the buffer: a caller that says so may use it again instead of looking twice
    static Sig recent;
    static byte* recentPx;
    static long recentAt;
    static Timer sweep;
    // the picture of the monitor "recent" was made from: while no newer one came, nothing on it changed
    static Dup.Screen recentOf;
    static long recentN;
    // what moved by itself while nobody acted (a spinner, a video, a blinking caret), per chat: waiting for that to rest is no use
    static readonly Dictionary<string, bool[]> restless = new Dictionary<string, bool[]>();
    static readonly HashSet<string> looked = new HashSet<string>();
    // chats whose screen was moving nearly everywhere before the action: a game, a video that fills it
    static readonly HashSet<string> alive = new HashSet<string>();
    // what each chat's model saw last, and the screen just before its latest action
    static readonly Dictionary<string, Sig> kept = new Dictionary<string, Sig>();
    static readonly Dictionary<string, Sig> marks = new Dictionary<string, Sig>();

    static void Free(Buf b)
    {
        if (b.dc != IntPtr.Zero) { Gdi.DeleteDC(b.dc); Gdi.DeleteObject(b.dib); }
        b.dc = b.dib = b.bits = IntPtr.Zero;
        b.w = b.h = 0;
    }

    /// The pixels of a desktop rectangle, top row first, BGRA with a stride of w * 4. Valid until the next call.
    static byte* Pixels(int x, int y, int w, int h)
    {
        if (w < 1 || h < 1 || w > 16384 || h > 16384) throw new Exception("bad capture size");
        Dup.Screen f = Dup.Frame(x, y, w, h);
        usedAt = Stopwatch.GetTimestamp();
        Sweep();
        // "recent" may point into the picture of a monitor: over when a newer one was written there, or the monitor was let go
        if (recentOf != null && (recentOf.px == null || recentN != recentOf.n)) { recent = null; recentOf = null; }
        // the whole monitor: its picture as it lies there
        if (f != null && w == f.w && h == f.h) return f.px;
        Buf buf = bufs[(long)w * h < 262144 ? 1 : 0];
        if (recent != null && (byte*)buf.bits == recentPx) recent = null;
        IntPtr screen = Gdi.GetDC(IntPtr.Zero);
        try
        {
            if (w != buf.w || h != buf.h)
            {
                Free(buf);
                var b = new Gdi.BITMAPINFO();
                b.size = 40; b.w = w; b.h = -h; b.planes = 1; b.bpp = 32;
                buf.dc = Gdi.CreateCompatibleDC(screen);
                buf.dib = Gdi.CreateDIBSection(screen, ref b, 0, out buf.bits, IntPtr.Zero, 0);
                if (buf.dib == IntPtr.Zero) { Gdi.DeleteDC(buf.dc); buf.dc = IntPtr.Zero; throw new Exception("no memory for the picture"); }
                Gdi.SelectObject(buf.dc, buf.dib);
                buf.w = w; buf.h = h;
            }
            if (f != null) for (int yy = 0; yy < h; yy++) Dup.Row((byte*)buf.bits + (long)yy * w * 4, f, x, y + yy, w);
            else if (!Gdi.BitBlt(buf.dc, 0, 0, w, h, screen, x, y, 0x00CC0020)) throw new Exception("the screen could not be read");
        }
        finally { Gdi.ReleaseDC(IntPtr.Zero, screen); }
        return (byte*)buf.bits;
    }

    static void Sweep()
    {
        // the buffer of a 4K screen is 33 MB: give it back when nobody has looked for a while
        if (sweep == null) sweep = new Timer(delegate (object o)
        {
            lock (Lock) { if ((Stopwatch.GetTimestamp() - usedAt) / (double)Stopwatch.Frequency > 12) { recent = null; recentOf = null; Dup.CloseAll(); foreach (var b in bufs) Free(b); } }
        }, null, 6000, 6000);
    }

    static Sig Sign(byte* px, int x, int y, int w, int h)
    {
        var s = new Sig();
        s.x = x; s.y = y; s.w = w; s.h = h;
        s.bw = (w + Sig.B - 1) / Sig.B; s.bh = (h + Sig.B - 1) / Sig.B;
        s.hash = new uint[s.bw * s.bh];
        s.mean = new byte[s.bw * s.bh * 3];
        Parallel.For(0, s.bh, delegate (int by)
        {
            int y0 = by * Sig.B, y1 = Math.Min(h, y0 + Sig.B);
            for (int bx = 0; bx < s.bw; bx++)
            {
                int x0 = bx * Sig.B, x1 = Math.Min(w, x0 + Sig.B);
                uint hv = 2166136261, bl = 0, gr = 0, re = 0;
                for (int yy = y0; yy < y1; yy++)
                {
                    uint* p = (uint*)(px + (long)yy * w * 4) + x0;
                    for (int xx = x0; xx < x1; xx++)
                    {
                        uint v = *p++ & 0xFFFFFF;
                        hv = (hv ^ v) * 16777619;
                        bl += v & 255; gr += (v >> 8) & 255; re += v >> 16;
                    }
                }
                int i = by * s.bw + bx;
                uint n = (uint)((y1 - y0) * (x1 - x0));
                s.hash[i] = hv;
                s.mean[i * 3] = (byte)(bl / n); s.mean[i * 3 + 1] = (byte)(gr / n); s.mean[i * 3 + 2] = (byte)(re / n);
            }
        });
        return s;
    }

    /// The pixels of a region and their signature; a look no older than reuseMs at the very same region counts.
    static byte* Look(int x, int y, int w, int h, double reuseMs, out Sig s)
    {
        if (recent != null && reuseMs > 0 && recent.x == x && recent.y == y && recent.w == w && recent.h == h
            && (Stopwatch.GetTimestamp() - recentAt) * 1000.0 / Stopwatch.Frequency <= reuseMs) { s = recent; return recentPx; }
        // no newer picture of this monitor came since: the same look, however old it is
        Dup.Screen f = Dup.Frame(x, y, w, h);
        if (f != null && recent != null && recentOf == f && recentN == f.n && recent.x == x && recent.y == y && recent.w == w && recent.h == h)
        {
            recentAt = usedAt = Stopwatch.GetTimestamp();
            s = recent;
            return recentPx;
        }
        byte* px = Pixels(x, y, w, h);
        long at = usedAt;
        s = Sign(px, x, y, w, h);
        recent = s; recentPx = px; recentAt = at;
        // Pixels may have found a newer one still, so what is known is the monitor as it is now
        recentOf = f; recentN = f == null ? 0 : f.n;
        return px;
    }

    static bool Far(Sig a, int i, Sig b, int j, int tol)
    {
        i *= 3; j *= 3;
        return Math.Abs(a.mean[i] - b.mean[j]) > tol || Math.Abs(a.mean[i + 1] - b.mean[j + 1]) > tol || Math.Abs(a.mean[i + 2] - b.mean[j + 2]) > tol;
    }

    /// Whether two looks at one region differ to the eye (a shimmer of a few levels does not count).
    static bool Moved(Sig a, Sig b, bool[] skip)
    {
        if (!a.SameRegion(b)) return true;
        for (int i = 0; i < a.hash.Length; i++) if (a.hash[i] != b.hash[i] && (skip == null || !skip[Tile(a, i)]) && Far(a, i, b, i, 2)) return true;
        return false;
    }

    /// Movement is remembered in tiles of 8 x 8 blocks (64 pixels), with the tiles around them.
    const int T = 8;
    static int Tile(Sig s, int i) { return i / s.bw / T * ((s.bw + T - 1) / T) + i % s.bw / T; }

    /// Where the screen changed between two looks with no action in between. Null when that is much of it ("most"): then it was not a detail that moves.
    static bool[] Restless(Sig a, Sig b, out bool most)
    {
        most = false;
        if (!a.SameRegion(b)) return null;
        int tw = (a.bw + T - 1) / T, th = (a.bh + T - 1) / T, n = 0;
        var hit = new bool[tw * th];
        for (int i = 0; i < a.hash.Length; i++) if (a.hash[i] != b.hash[i]) hit[Tile(a, i)] = true;
        var wide = new bool[hit.Length];
        for (int y = 0; y < th; y++)
            for (int x = 0; x < tw; x++)
            {
                if (!hit[y * tw + x]) continue;
                for (int yy = Math.Max(0, y - 1); yy <= Math.Min(th - 1, y + 1); yy++)
                    for (int xx = Math.Max(0, x - 1); xx <= Math.Min(tw - 1, x + 1); xx++) wide[yy * tw + xx] = true;
            }
        foreach (bool v in wide) if (v) n++;
        most = n * 5 > wide.Length * 2;
        return n == 0 || most ? null : wide;
    }

    static Dictionary<string, object> Changed(Sig old, Sig now)
    {
        int x0 = int.MaxValue, y0 = int.MaxValue, x1 = -1, y1 = -1, n = 0;
        for (int i = 0; i < now.hash.Length; i++)
        {
            if (old.hash[i] == now.hash[i]) continue;
            int bx = i % now.bw, by = i / now.bw;
            n++;
            if (bx < x0) x0 = bx; if (bx > x1) x1 = bx;
            if (by < y0) y0 = by; if (by > y1) y1 = by;
        }
        var d = new Dictionary<string, object>();
        d["share"] = Math.Round(n / (double)now.hash.Length, 4);
        if (n > 0)
        {
            d["x"] = now.x + x0 * Sig.B; d["y"] = now.y + y0 * Sig.B;
            d["w"] = Math.Min(now.w, (x1 + 1) * Sig.B) - x0 * Sig.B; d["h"] = Math.Min(now.h, (y1 + 1) * Sig.B) - y0 * Sig.B;
        }
        return d;
    }

    // ------------------------------------------------------------ scaling (Lanczos, 3 lobes)
    static double Lanczos(double x)
    {
        x = Math.Abs(x);
        if (x < 1e-9) return 1;
        if (x >= 3) return 0;
        double p = Math.PI * x;
        return 3 * Math.Sin(p) * Math.Sin(p / 3) / (p * p);
    }

    static void Kernel(int src, int dst, out int[] start, out short[][] weights)
    {
        start = new int[dst];
        weights = new short[dst][];
        double ratio = (double)src / dst, f = Math.Max(1, ratio), support = f * 3;
        for (int i = 0; i < dst; i++)
        {
            double c = (i + 0.5) * ratio, total = 0;
            int a = Math.Max(0, (int)Math.Floor(c - support)), b = Math.Min(src, (int)Math.Ceiling(c + support));
            var w = new double[b - a];
            for (int j = 0; j < w.Length; j++) { w[j] = Lanczos((a + j + 0.5 - c) / f); total += w[j]; }
            var q = new short[w.Length];
            int sum = 0, top = 0;
            for (int j = 0; j < q.Length; j++) { q[j] = (short)Math.Round(w[j] / total * 16384); sum += q[j]; if (q[j] > q[top]) top = j; }
            q[top] += (short)(16384 - sum);
            start[i] = a;
            weights[i] = q;
        }
    }

    static byte Clip(int v) { return (byte)(v < 0 ? 0 : v > 255 ? 255 : v); }

    static byte[] Resize(byte* src, int sw, int sh, int dw, int dh)
    {
        int stride = dw * 4;
        var res = new byte[stride * dh];
        if (sw == dw && sh == dh)
        {
            Marshal.Copy((IntPtr)src, res, 0, res.Length);
            return res;
        }
        int[] sx, sy;
        short[][] kx, ky;
        Kernel(sw, dw, out sx, out kx);
        Kernel(sh, dh, out sy, out ky);
        var mid = new byte[stride * sh];
        Parallel.For(0, sh, delegate (int y)
        {
            fixed (byte* m = mid)
            {
                byte* s = src + (long)y * sw * 4;
                byte* d = m + (long)y * stride;
                for (int i = 0; i < dw; i++, d += 4)
                {
                    byte* p = s + sx[i] * 4;
                    int b = 8192, g = 8192, r = 8192, n = kx[i].Length;
                    fixed (short* k = kx[i])
                        for (int j = 0; j < n; j++, p += 4) { int w = k[j]; b += p[0] * w; g += p[1] * w; r += p[2] * w; }
                    d[0] = Clip(b >> 14); d[1] = Clip(g >> 14); d[2] = Clip(r >> 14); d[3] = 255;
                }
            }
        });
        Parallel.For(0, dh, delegate (int y)
        {
            var acc = new int[stride];
            fixed (byte* m = mid) fixed (byte* o = res) fixed (int* a = acc)
            {
                for (int i = 0; i < stride; i++) a[i] = 8192;
                for (int j = 0; j < ky[y].Length; j++)
                {
                    byte* p = m + (long)(sy[y] + j) * stride;
                    int w = ky[y][j];
                    for (int i = 0; i < stride; i++) a[i] += p[i] * w;
                }
                byte* d = o + (long)y * stride;
                for (int i = 0; i < stride; i++) d[i] = Clip(a[i] >> 14);
            }
        });
        return res;
    }

    // ------------------------------------------------------------ the pointer: a white arrow with a dark outline, tip at (px, py)
    static readonly double[] AX = { 0, 0, 4, 7, 9.4, 6.6, 11.5 };
    static readonly double[] AY = { 0, 16, 12.5, 19, 18, 11.6, 11.6 };

    static void Pointer(byte[] bgra, int width, int height, double px, double py, double size)
    {
        double k = size / 19;
        int x0 = Math.Max(0, (int)Math.Floor(px - 2)), y0 = Math.Max(0, (int)Math.Floor(py - 2));
        int x1 = Math.Min(width, (int)Math.Ceiling(px + 13 * k + 2)), y1 = Math.Min(height, (int)Math.Ceiling(py + size + 2));
        for (int y = y0; y < y1; y++)
            for (int x = x0; x < x1; x++)
            {
                double lx = (x + 0.5 - px) / k, ly = (y + 0.5 - py) / k, edge = double.MaxValue;
                bool inside = false;
                for (int i = 0, j = AX.Length - 1; i < AX.Length; j = i++)
                {
                    if (AY[i] > ly != AY[j] > ly && lx < (AX[j] - AX[i]) * (ly - AY[i]) / (AY[j] - AY[i]) + AX[i]) inside = !inside;
                    double dx = AX[i] - AX[j], dy = AY[i] - AY[j];
                    double t = Math.Max(0, Math.Min(1, ((lx - AX[j]) * dx + (ly - AY[j]) * dy) / (dx * dx + dy * dy)));
                    double ex = lx - (AX[j] + t * dx), ey = ly - (AY[j] + t * dy);
                    edge = Math.Min(edge, Math.Sqrt(ex * ex + ey * ey) * k);
                }
                if (!inside && edge > 1.3) continue;
                int o = (y * width + x) * 4;
                bgra[o] = bgra[o + 1] = bgra[o + 2] = (byte)(inside && edge > 0.9 ? 255 : 20);
                bgra[o + 3] = 255;
            }
    }

    static System.Drawing.Imaging.ImageCodecInfo jpeg;
    static byte[] Jpeg(byte[] bgra, int w, int h, long quality)
    {
        if (jpeg == null) foreach (var c in System.Drawing.Imaging.ImageCodecInfo.GetImageEncoders()) if (c.MimeType == "image/jpeg") jpeg = c;
        fixed (byte* p = bgra)
        using (var bmp = new System.Drawing.Bitmap(w, h, w * 4, System.Drawing.Imaging.PixelFormat.Format32bppRgb, (IntPtr)p))
        using (var ms = new MemoryStream())
        using (var ps = new System.Drawing.Imaging.EncoderParameters(1))
        {
            ps.Param[0] = new System.Drawing.Imaging.EncoderParameter(System.Drawing.Imaging.Encoder.Quality, quality);
            bmp.Save(ms, jpeg, ps);
            return ms.ToArray();
        }
    }

    // ------------------------------------------------------------ commands
    static int I(Dictionary<string, object> r, string k) { return r.ContainsKey(k) && r[k] != null ? (int)Math.Round(Convert.ToDouble(r[k])) : 0; }
    static double F(Dictionary<string, object> r, string k) { return r.ContainsKey(k) && r[k] != null ? Convert.ToDouble(r[k]) : 0; }
    static string Key(Dictionary<string, object> r) { return r.ContainsKey("key") && r["key"] != null ? r["key"].ToString() : ""; }

    static void Remember(Dictionary<string, Sig> map, string key, Sig s)
    {
        if (key.Length == 0) return;
        if (map.Count > 8 && !map.ContainsKey(key)) map.Clear();
        map[key] = s;
    }

    /// x y w h -> a JPEG of ow x oh. With a key the look is remembered as what that chat's model has seen, and "changed" says what is
    /// different from the look before it; with skipSame no picture is made when nothing at all changed.
    public static Dictionary<string, object> Grab(Dictionary<string, object> r)
    {
        lock (Lock)
        {
            int x = I(r, "x"), y = I(r, "y"), w = I(r, "w"), h = I(r, "h"), ow = I(r, "ow"), oh = I(r, "oh");
            string key = Key(r);
            Sig now = null;
            byte* px = key.Length > 0 ? Look(x, y, w, h, F(r, "reuseMs"), out now) : Pixels(x, y, w, h);
            var res = new Dictionary<string, object>();
            // a screen this GDI path cannot see (some full screen games) comes out black: say so, the caller has another way
            int black = 0, seen = 0;
            for (int yy = h / 72; yy < h; yy += Math.Max(1, h / 36))
                for (int xx = w / 128; xx < w; xx += Math.Max(1, w / 64)) { seen++; if ((*(uint*)(px + ((long)yy * w + xx) * 4) & 0xFFFFFF) == 0) black++; }
            res["black"] = Math.Round(black / (double)Math.Max(1, seen), 3);
            if (I(r, "maxBlackPct") > 0 && black * 100 > seen * I(r, "maxBlackPct")) { kept.Remove(key); return res; }
            if (key.Length > 0)
            {
                Sig old;
                if (kept.TryGetValue(key, out old) && old.SameRegion(now))
                {
                    var diff = Changed(old, now);
                    res["changed"] = diff;
                    if (I(r, "skipSame") != 0 && !diff.ContainsKey("w")) { res["same"] = true; return res; }
                }
                Remember(kept, key, now);
                looked.Add(key);
            }
            byte[] img = Resize(px, w, h, ow, oh);
            if (F(r, "cursorSize") > 0) Pointer(img, ow, oh, F(r, "cursorX"), F(r, "cursorY"), F(r, "cursorSize"));
            res["jpeg"] = Convert.ToBase64String(Jpeg(img, ow, oh, Math.Max(1, I(r, "quality"))));
            return res;
        }
    }

    /// The screen just before an action, so that "settle" can tell whether the action did anything yet.
    public static Dictionary<string, object> Mark(Dictionary<string, object> r)
    {
        lock (Lock)
        {
            int x = I(r, "x"), y = I(r, "y"), w = I(r, "w"), h = I(r, "h");
            Sig s;
            Look(x, y, w, h, F(r, "reuseMs"), out s);
            string key = Key(r);
            Remember(marks, key, s);
            // the first action after a picture: what changed since then did so by itself. Later ones of the same call know nothing new
            Sig was;
            if (looked.Remove(key))
            {
                bool most = false;
                bool[] own = kept.TryGetValue(key, out was) ? Restless(was, s, out most) : null;
                restless.Remove(key); alive.Remove(key);
                if (own != null) restless[key] = own;
                if (most) alive.Add(key);
            }
            return new Dictionary<string, object>();
        }
    }

    static bool Busy()
    {
        var c = new Gdi.CURSORINFO();
        c.size = Marshal.SizeOf(typeof(Gdi.CURSORINFO));
        return Gdi.GetCursorInfo(ref c) && c.cursor != IntPtr.Zero && c.cursor == Gdi.LoadCursor(IntPtr.Zero, (IntPtr)32514);
    }

    /// Waits until the region stopped changing for quietMs: at least minMs, up to hopeMs for a first change, maxMs in all.
    public static Dictionary<string, object> Settle(Dictionary<string, object> r, Func<bool> stop)
    {
        int x = I(r, "x"), y = I(r, "y"), w = I(r, "w"), h = I(r, "h");
        double min = F(r, "minMs"), quiet = F(r, "quietMs"), hope = F(r, "hopeMs"), max = F(r, "maxMs"), poll = r.ContainsKey("pollMs") ? F(r, "pollMs") : 35;
        Sig mark, last = null;
        bool[] own;
        double videoMs = 600;
        lock (Lock) { marks.TryGetValue(Key(r), out mark); restless.TryGetValue(Key(r), out own); if (alive.Contains(Key(r))) videoMs = 250; }
        if (own != null && (mark == null || mark.x != x || mark.y != y || mark.w != w || mark.h != h)) own = null;
        var sw = Stopwatch.StartNew();
        double lastMove = 0;
        int looks = 0, moves = 0;
        bool changed = false, still = false;
        while (!stop())
        {
            Sig now;
            double t = sw.Elapsed.TotalMilliseconds;
            lock (Lock) Look(x, y, w, h, 0, out now);
            looks++;
            if (last != null && Moved(last, now, own)) { lastMove = t; changed = true; moves++; }
            if (!changed && mark != null && Moved(mark, now, own)) changed = true;
            last = now;
            t = sw.Elapsed.TotalMilliseconds;
            still = t - lastMove >= quiet && !Busy();
            if (still && t >= min && (changed || t >= hope)) break;
            // a video, a game: it moved at every single look, waiting for it to rest is no use
            if (t >= max || (looks > 4 && t >= videoMs && moves >= looks - 1)) break;
            Thread.Sleep((int)Math.Max(1, Math.Min(poll, max - t)));
        }
        var d = new Dictionary<string, object>();
        d["changed"] = changed; d["still"] = still; d["ms"] = Math.Round(sw.Elapsed.TotalMilliseconds);
        return d;
    }

    /// The share of blocks around a spot that no longer look like the picture the chat's model has; -1 when there is none of that spot.
    public static Dictionary<string, object> Spot(Dictionary<string, object> r)
    {
        var d = new Dictionary<string, object>();
        d["differs"] = -1.0;
        Sig old;
        lock (Lock)
        {
            if (!kept.TryGetValue(Key(r), out old)) return d;
            int bx0 = Math.Max(0, (I(r, "x") - old.x) / Sig.B), by0 = Math.Max(0, (I(r, "y") - old.y) / Sig.B);
            int bx1 = Math.Min(old.w / Sig.B, (I(r, "x") + I(r, "w") - old.x + Sig.B - 1) / Sig.B), by1 = Math.Min(old.h / Sig.B, (I(r, "y") + I(r, "h") - old.y + Sig.B - 1) / Sig.B);
            if (bx1 <= bx0 || by1 <= by0) return d;
            int x = old.x + bx0 * Sig.B, y = old.y + by0 * Sig.B, w = (bx1 - bx0) * Sig.B, h = (by1 - by0) * Sig.B, n = 0;
            Sig now = Sign(Pixels(x, y, w, h), x, y, w, h);
            for (int by = 0; by < now.bh; by++)
                for (int bx = 0; bx < now.bw; bx++) if (Far(now, by * now.bw + bx, old, (by + by0) * old.bw + bx + bx0, 10)) n++;
            d["differs"] = Math.Round(n / (double)now.hash.Length, 3);
        }
        return d;
    }

    /// Everything a first picture needs, made ready on a small corner of the screen that is not kept.
    public static void Warm()
    {
        lock (Lock)
        {
            byte* px = Pixels(0, 0, 640, 480);
            Sig a = Sign(px, 0, 0, 640, 480), b = Sign(px, 0, 0, 640, 480);
            Moved(a, b, null); Changed(a, b); bool most; Restless(a, b, out most);
            byte[] img = Resize(px, 640, 480, 320, 240);
            Pointer(img, 320, 240, 10, 10, 19);
            Convert.ToBase64String(Jpeg(img, 320, 240, 82));
        }
    }

    public static void Forget(string key) { lock (Lock) { kept.Remove(key); marks.Remove(key); restless.Remove(key); looked.Remove(key); alive.Remove(key); } }
}
`
