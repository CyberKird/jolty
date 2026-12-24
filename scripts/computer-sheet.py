# Puts the pictures of test/computer-look.ts on a desktop and next to each other.
# computer-sheet.py scene <dir> <theme> <desk dark|light> <out.png> <scene names...>   one picture per scene, 2 per row
# computer-sheet.py compare <before dir> <after dir> <out.png>                        the comparison sheet
import json, os, sys
from PIL import Image, ImageDraw, ImageFont

FONT = 'C:/Windows/Fonts/segoeui.ttf'
def scenes(d): return {s['name']: s for s in json.load(open(os.path.join(d, 'scenes.json')))}
def lay(img, d, sc, name):
    s = sc.get(name)
    if s:
        o = Image.open(os.path.join(d, name + '.png')).convert('RGBA')
        img.alpha_composite(o, (max(0, s['x']), max(0, s['y'])))
    return bool(s)
def scene(d, theme, desk, name):
    sc = scenes(d); img = Image.open(os.path.join(d, 'desk-%s.png' % desk)).convert('RGBA')
    if '+' in name: # only the bar
        lay(img, d, sc, theme + '-' + name); return img
    if not lay(img, d, sc, theme + '-' + name): return None
    lay(img, d, sc, theme + '-' + name + '+bar'); return img

def crop(img, box): return img.crop(box) if box else img
def strip(cells, h, gap=6):
    cells = [c.resize((round(c.width * h / c.height), h), Image.LANCZOS) for c in cells if c]
    out = Image.new('RGB', (sum(c.width for c in cells) + gap * (len(cells) - 1), h), '#fff'); x = 0
    for c in cells: out.paste(c.convert('RGB'), (x, 0)); x += c.width + gap
    return out

if sys.argv[1] == 'scene':
    _, _, d, theme, desk, out, *names = sys.argv
    pics = [(n, scene(d, theme, desk, n.split('@')[0])) for n in names]
    pics = [(n, crop(p, tuple(map(int, n.split('@')[1].split(','))) if '@' in n else None)) for n, p in pics if p]
    W = 1000; rows = []
    for i in range(0, len(pics), 2):
        r = [p.resize((W, round(p.height * W / p.width)), Image.LANCZOS) for _, p in pics[i:i + 2]]
        row = Image.new('RGB', (W * 2 + 6, max(p.height for p in r)), '#fff')
        for j, p in enumerate(r): row.paste(p.convert('RGB'), (j * (W + 6), 0))
        rows.append(row)
    s = Image.new('RGB', (W * 2 + 6, sum(r.height + 6 for r in rows)), '#fff'); y = 0
    for r in rows: s.paste(r, (0, y)); y += r.height + 6
    s.save(out)

if sys.argv[1] == 'compare':
    _, _, old, new, out, *card = sys.argv
    T = [('volt', 'dark'), ('glass', 'dark'), ('frost', 'light')]
    # title, scene of 0.43, scene now, crop of the screen
    R = [('Lucrează', '4-work', '5-work', (0, 0, 1584, 800)), ('Pe drum spre buton', '2-move-130', '3-move-2', (640, 440, 1360, 790)), ('Click', '3-click-130', '4-click-120', (1080, 610, 1400, 790)),
         ('Cele 3 secunde dinainte', '1-warn', '1-warn', (400, 0, 1200, 110)), ('Ai pus mâna pe mouse', '7-paused', 'a-paused', (400, 0, 1200, 110)),
         ('Skydive, cu semne pe ecran', '9-marks', 'c-marks', (400, 0, 1400, 760)), ('Întreabă', 'a-ask+bar', 'd-ask+bar', (500, 0, 1100, 150)), ('Trimite', 'b-send+bar', 'e-send+bar', (500, 0, 1100, 150)), ('Șterge', 'c-delete+bar', 'f-delete+bar', (500, 0, 1100, 150)),
         ('Caseta de pornire', 'd-box-full', 'g-box-full', None)]
    W, G, H0 = 620, 10, 46
    f, fb = ImageFont.truetype(FONT, 24), ImageFont.truetype('C:/Windows/Fonts/segoeuib.ttf', 26)
    rows = []
    for title, a, b, box in R:
        cells = []
        for t, desk in T:
            for d, n in ((old, a), (new, b)):
                p = scene(d, t, desk, n)
                bx = box
                if p and bx is None:
                    s = scenes(d)[t + '-' + n]; i = Image.open(os.path.join(d, t + '-' + n + '.png')); bx = (s['x'] - 10, s['y'] - 10, s['x'] + i.width + 10, s['y'] + 210)
                c = p.crop(bx) if p else Image.new('RGBA', (600, 100), '#fff')
                cells.append(c.resize((W, round(c.height * W / c.width)), Image.LANCZOS))
        rows.append((title, cells))
    if card:
        cells = []
        for t, _ in T:
            for d in card:
                c = Image.open(os.path.join(d, 'settings-%s-1320.png' % t)).convert('RGBA'); c = c.crop((300, 0, c.width - 260, c.height)); cells.append(c.resize((W, round(c.height * W / c.width)), Image.LANCZOS))
        rows.append(('Setări', cells))
    S = Image.new('RGB', (6 * (W + G) + 3 * G, 70 + sum(max(c.height for c in r) + H0 + G for _, r in rows)), '#f4f4f2'); g = ImageDraw.Draw(S)
    for i in range(6): g.text((G + i * (W + G) + i // 2 * G, 20), ['Volt', 'Glass', 'Frost'][i // 2] + (', acum (0.44)' if i % 2 else ', înainte (0.43)'), font=fb, fill='#111')
    y = 70
    for title, cells in rows:
        g.text((G, y + 8), title, font=f, fill='#444'); y += H0
        for i, c in enumerate(cells): S.paste(c.convert('RGB'), (G + i * (W + G) + i // 2 * G, y))
        y += max(c.height for c in cells) + G
    S.save(out)
