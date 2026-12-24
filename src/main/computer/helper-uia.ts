// The helper's UI Automation part, as C# source joined to helper-source.ts: the control list of a window, one control
// of it again at the moment of a click (where it is now, not where it was), a control by its name, and what is under a point.
// C# 5, no backticks and no dollar-brace sequences (see helper-source.ts).
export const UIA_SOURCE = String.raw`
static class Uia
{
    /// The controls of the last list each chat was given, by their number in it.
    class Listed { public List<AutomationElement> els = new List<AutomationElement>(); public long hwnd; }
    static readonly Dictionary<string, Listed> lists = new Dictionary<string, Listed>();

    public static void Forget(string key) { lock (lists) lists.Remove(key); }

    static CacheRequest Props(TreeScope scope)
    {
        var cr = new CacheRequest();
        cr.Add(AutomationElement.NameProperty);
        cr.Add(AutomationElement.ControlTypeProperty);
        cr.Add(AutomationElement.BoundingRectangleProperty);
        cr.Add(AutomationElement.IsPasswordProperty);
        cr.Add(AutomationElement.IsEnabledProperty);
        cr.Add(AutomationElement.IsOffscreenProperty);
        cr.Add(AutomationElement.AutomationIdProperty);
        cr.Add(AutomationElement.ClassNameProperty);
        cr.Add(AutomationElement.HasKeyboardFocusProperty);
        cr.Add(AutomationElement.ProcessIdProperty);
        cr.TreeScope = scope;
        return cr;
    }

    static string TypeName(AutomationElement e)
    {
        try { return e.Cached.ControlType.ProgrammaticName.Replace("ControlType.", ""); } catch { return ""; }
    }

    static Dictionary<string, object> Node(AutomationElement e, int depth)
    {
        var c = e.Cached;
        var r = c.BoundingRectangle;
        bool pwd = false;
        try { pwd = c.IsPassword; } catch { }
        return Helper.D("d", depth, "type", TypeName(e), "name", c.Name, "id", c.AutomationId, "cls", c.ClassName,
            "x", double.IsInfinity(r.X) ? 0 : (int)r.X, "y", double.IsInfinity(r.Y) ? 0 : (int)r.Y,
            "w", double.IsInfinity(r.Width) ? 0 : (int)r.Width, "h", double.IsInfinity(r.Height) ? 0 : (int)r.Height,
            "enabled", c.IsEnabled, "focus", c.HasKeyboardFocus, "offscreen", c.IsOffscreen, "password", pwd, "pid", c.ProcessId);
    }

    /// Runs on its own thread with a time limit: a program that hangs must not hang the helper. False = no answer in time.
    static bool Limited(int ms, ThreadStart work)
    {
        var t = new Thread(work);
        t.IsBackground = true;
        t.SetApartmentState(ApartmentState.MTA);
        t.Start();
        return t.Join(ms);
    }

    /// Loads what the first question about a control needs, from the desktop itself: no program is asked anything.
    public static void Warm()
    {
        Limited(3000, delegate () { try { using (Props(TreeScope.Element).Activate()) Node(AutomationElement.RootElement, 0); } catch { } });
    }

    public static object FocusedElement()
    {
        object result = null;
        bool done = Limited(2500, delegate ()
        {
            try
            {
                var e = AutomationElement.FocusedElement;
                if (e == null) return;
                var c = e.Current;
                var d = Helper.D("type", c.ControlType.ProgrammaticName.Replace("ControlType.", ""), "name", c.Name, "id", c.AutomationId, "cls", c.ClassName, "pid", c.ProcessId, "password", c.IsPassword);
                var box = c.BoundingRectangle;
                if (!box.IsEmpty && !double.IsInfinity(box.Width)) { d["x"] = (int)box.X; d["y"] = (int)box.Y; d["w"] = (int)box.Width; d["h"] = (int)box.Height; }
                result = d;
            }
            catch { }
        });
        if (!done) return Helper.D("element", null, "timeout", true);
        return Helper.D("element", result);
    }

    public static object Tree(IntPtr hwnd, int maxNodes, int maxDepth, string key)
    {
        var nodes = new ArrayList();
        var listed = new Listed();
        string error = null;
        bool cut = false;
        bool done = Limited(9000, delegate ()
        {
            try
            {
                if (hwnd == IntPtr.Zero) hwnd = Win.GetForegroundWindow();
                listed.hwnd = hwnd.ToInt64();
                var cr = Props(TreeScope.Element);
                // all children of a control in one question to the program, instead of one question per child
                var kids = Props(TreeScope.Children);
                kids.TreeFilter = Automation.ControlViewCondition;
                var sw = Stopwatch.StartNew();
                var q = new Queue<KeyValuePair<AutomationElement, int>>();
                using (cr.Activate())
                {
                    q.Enqueue(new KeyValuePair<AutomationElement, int>(AutomationElement.FromHandle(hwnd), 0));
                    int visited = 0;
                    while (q.Count > 0)
                    {
                        var cur = q.Dequeue();
                        visited++;
                        if (visited > 4000 || sw.ElapsedMilliseconds > 6000) { cut = true; break; }
                        AutomationElement el = cur.Key;
                        Dictionary<string, object> node = null;
                        try { node = Node(el, cur.Value); } catch { continue; }
                        string type = (string)node["type"];
                        string name = (string)node["name"];
                        bool off = (bool)node["offscreen"];
                        int w = (int)node["w"], h = (int)node["h"];
                        bool useful = !off && w > 0 && h > 0 && (name.Length > 0 || type == "Edit" || type == "Document" || type == "CheckBox" || type == "RadioButton" || type == "ComboBox" || type == "Button");
                        if (useful && !(bool)node["password"] && (type == "Edit" || type == "ComboBox" || type == "Document"))
                        {
                            try
                            {
                                object p;
                                if (el.TryGetCurrentPattern(ValuePattern.Pattern, out p))
                                {
                                    string v = ((ValuePattern)p).Current.Value;
                                    if (v != null) node["value"] = v.Length > 120 ? v.Substring(0, 120) : v;
                                }
                            }
                            catch { }
                        }
                        if (useful) { nodes.Add(node); listed.els.Add(el); if (nodes.Count >= maxNodes) { cut = true; break; } }
                        if (cur.Value >= maxDepth) continue;
                        try
                        {
                            foreach (AutomationElement ch in el.GetUpdatedCache(kids).CachedChildren)
                            {
                                q.Enqueue(new KeyValuePair<AutomationElement, int>(ch, cur.Value + 1));
                                if (q.Count > 6000) { cut = true; break; }
                            }
                        }
                        catch { }
                    }
                }
            }
            catch (Exception e) { error = e.Message; }
        });
        if (!done) { cut = true; error = "the application did not answer in time"; nodes = (ArrayList)nodes.Clone(); }
        if (key.Length > 0 && done) lock (lists) { if (lists.Count > 8 && !lists.ContainsKey(key)) lists.Clear(); lists[key] = listed; }
        return Helper.D("nodes", nodes, "truncated", cut, "error", error);
    }

    /// Control number "index" of the chat's last list, as it is right now.
    public static object Element(string key, int index)
    {
        Listed l;
        lock (lists) if (!lists.TryGetValue(key, out l) || index < 0 || index >= l.els.Count) return Helper.D("element", null, "listed", l == null ? 0 : l.els.Count);
        object node = null;
        bool done = Limited(3000, delegate ()
        {
            try { node = Node(l.els[index].GetUpdatedCache(Props(TreeScope.Element)), 0); } catch { }
        });
        return Helper.D("element", node, "listed", l.els.Count, "hwnd", l.hwnd, "timeout", !done);
    }

    /// Visible controls with this exact name (upper and lower case alike) in a window, or in the menus and lists its program has open.
    public static object Find(IntPtr hwnd, string name)
    {
        var found = new ArrayList();
        bool done = Limited(5000, delegate ()
        {
            var cr = Props(TreeScope.Element);
            var named = new AndCondition(new PropertyCondition(AutomationElement.NameProperty, name, PropertyConditionFlags.IgnoreCase), Automation.ControlViewCondition);
            using (cr.Activate())
            {
                var roots = new List<AutomationElement>();
                try
                {
                    var top = AutomationElement.FromHandle(hwnd);
                    uint pid;
                    Win.GetWindowThreadProcessId(hwnd, out pid);
                    // open menus and drop-down lists are windows of their own, and they are on top
                    foreach (AutomationElement w in AutomationElement.RootElement.FindAll(TreeScope.Children, new PropertyCondition(AutomationElement.ProcessIdProperty, (int)pid)))
                        if (w != top && (TypeName(w) == "Menu" || TypeName(w) == "List" || w.Cached.ClassName == "#32768" || w.Cached.ClassName == "ComboLBox")) roots.Add(w);
                    roots.Add(top);
                }
                catch { }
                foreach (var root in roots)
                {
                    try
                    {
                        foreach (AutomationElement e in root.FindAll(TreeScope.Descendants, named))
                        {
                            var n = Node(e, 0);
                            if (!(bool)n["offscreen"] && (int)n["w"] > 0 && (int)n["h"] > 0) lock (found) found.Add(n);
                            if (found.Count >= 40) break;
                        }
                    }
                    catch { }
                    if (found.Count > 0) break;
                }
            }
        });
        lock (found) return Helper.D("nodes", found.Clone(), "timeout", !done);
    }

    public static object At(double x, double y)
    {
        object node = null;
        Limited(400, delegate ()
        {
            try { using (Props(TreeScope.Element).Activate()) node = Node(AutomationElement.FromPoint(new System.Windows.Point(x, y)), 0); } catch { }
        });
        return Helper.D("element", node);
    }
}
`
