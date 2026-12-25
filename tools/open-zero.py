"""Atkinson Hyperlegible Next draws every zero with a slash. Good in code, noise in prose ("$0.000", "10 replies"), and the font has no
other zero to ask for. This joins the two halves of the counter into one, in the two woff2 files Volt uses (the mono keeps its slash).
OFL 1.1, no reserved font name. Run once on fresh files from Google Fonts / Fontsource:  python tools/open-zero.py <file.woff2>..."""
import sys
from fontTools.ttLib import TTFont
from fontTools.ttLib.tables._g_l_y_f import GlyphCoordinates
from fontTools.varLib.iup import iup_delta

for path in sys.argv[1:]:
    f = TTFont(path)
    g = f['glyf']['zero']
    ends = list(g.endPtsOfContours)
    assert len(ends) == 3, 'already open'
    pts = list(g.coordinates)
    a, b = list(range(ends[0] + 1, ends[1] + 1)), list(range(ends[1] + 1, ends[2] + 1))
    # each half has one long straight side, the slash: cut both there and join the open ends
    def cut(c):
        n = len(c)
        i = max(range(n), key=lambda k: (pts[c[k]][0] - pts[c[(k + 1) % n]][0]) ** 2 + (pts[c[k]][1] - pts[c[(k + 1) % n]][1]) ** 2)
        return c[i + 1:] + c[:i + 1]
    order = list(range(ends[0] + 1)) + cut(a) + cut(b)
    total = len(pts)
    old = [*pts, (0, 0), (f['hmtx']['zero'][0], 0), (0, 0), (0, 0)]
    for v in f['gvar'].variations['zero']:
        full = iup_delta(v.coordinates, old, ends)
        v.coordinates = [full[i] for i in order] + list(full[total:])
    g.coordinates = GlyphCoordinates([pts[i] for i in order])
    g.flags = type(g.flags)(g.flags[i] for i in order)
    g.endPtsOfContours = [ends[0], total - 1]
    g.numberOfContours = 2
    g.recalcBounds(f['glyf'])
    f.save(path)
    print('open zero:', path)
