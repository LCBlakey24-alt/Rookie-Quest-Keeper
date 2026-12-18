"""Rookie Quest Keeper character sheet V8 drawing helpers: Slate and Ember for paper.

Replaces the V3 Neon Coast helpers (navy sky bands, pink/violet/blue gradient
rules and hexagon edges). This file has no side effects: it is executed into the
layout module's namespace by build_rqk_fillable_v6.py, exactly as V6/V7 executed
the V3 helpers, so palette globals set at build time reach every helper.

Paper adaptation of docs/DESIGN_SYSTEM.md "Slate and Ember":
- white page body; graphite header/footer bands (#111214 / #1A1B1F);
- one ember accent (#F2994A) used sparingly: header rule, section-title marks,
  ability-hex edges;
- neutral grey box edges, ink #1A1B1F text, muted #6B6B73 labels;
- Inter for headings and text; Cinzel only for the wordmark when a Cinzel
  TTF/OTF exists on the build machine (fonts are never committed).
"""
import math, os, glob
import fitz

PAGESIZE = fitz.paper_size('a4')
W, H = PAGESIZE

INTER_DIR = os.environ.get('RQK_INTER_DIR', '/usr/share/fonts/opentype/inter')
INTER = os.path.join(INTER_DIR, 'Inter-Regular.otf')
INTERB = os.path.join(INTER_DIR, 'Inter-SemiBold.otf')
INTERH = os.path.join(INTER_DIR, 'Inter-Bold.otf')
for _f in (INTER, INTERB, INTERH):
    assert os.path.isfile(_f), f'Inter font missing: {_f} (set RQK_INTER_DIR)'


def _find_cinzel():
    env = os.environ.get('RQK_CINZEL_FONT')
    if env and os.path.isfile(env):
        return env
    pats = ['/usr/share/texlive/texmf-dist/fonts/truetype/**/Cinzel-Bold.ttf',
            '/usr/share/fonts/**/Cinzel-Bold.[ot]tf', '/usr/share/fonts/**/Cinzel*.[ot]tf',
            os.path.expanduser('~/.fonts/**/Cinzel*.[ot]tf')]
    for pat in pats:
        hits = sorted(glob.glob(pat, recursive=True))
        if hits:
            return hits[0]
    return None


CINZEL = _find_cinzel()
# Wordmark font: Cinzel when installed, otherwise Inter Bold.
BRAND = CINZEL or INTERH
FONT_FILES = {'Inter': INTER, 'InterB': INTERB, 'InterH': INTERH, 'Brand': BRAND}


def hexrgb(h):
    h = h.lstrip('#')
    return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))


WHITE = (1, 1, 1)
# Slate and Ember paper palette (colour variant). create() swaps these for
# greyscale values in the BW variant.
COLOUR_PALETTE = dict(
    INK=hexrgb('#1A1B1F'), MUTED=hexrgb('#6B6B73'), LINE=hexrgb('#C9C9CE'),
    ACCENT=hexrgb('#F2994A'), ACCENT_BRIGHT=hexrgb('#F5AD6B'),
    CHECK=hexrgb('#8A8A92'), MARK=hexrgb('#8A8A92'),
    BAND=hexrgb('#111214'), BAND2=hexrgb('#1A1B1F'), BAND_RULE=hexrgb('#2A2B30'),
    BAND_TEXT=hexrgb('#EDEDEF'), BAND_MUTED=hexrgb('#9C9CA3'),
)
MONO_PALETTE = dict(
    INK=(.10, .10, .11), MUTED=(.40, .40, .40), LINE=(.72, .72, .72),
    ACCENT=(.30, .30, .30), ACCENT_BRIGHT=(.45, .45, .45),
    CHECK=(.45, .45, .45), MARK=(.50, .50, .50),
    # Light bands keep the greyscale print cheap on toner.
    BAND=(.94, .94, .94), BAND2=(.94, .94, .94), BAND_RULE=(.80, .80, .80),
    BAND_TEXT=(.10, .10, .11), BAND_MUTED=(.40, .40, .40),
)
INK = COLOUR_PALETTE['INK']; MUTED = COLOUR_PALETTE['MUTED']; LINE = COLOUR_PALETTE['LINE']
ACCENT = COLOUR_PALETTE['ACCENT']; ACCENT_BRIGHT = COLOUR_PALETTE['ACCENT_BRIGHT']
CHECK = COLOUR_PALETTE['CHECK']; MARK = COLOUR_PALETTE['MARK']
BAND = COLOUR_PALETTE['BAND']; BAND2 = COLOUR_PALETTE['BAND2']; BAND_RULE = COLOUR_PALETTE['BAND_RULE']
BAND_TEXT = COLOUR_PALETTE['BAND_TEXT']; BAND_MUTED = COLOUR_PALETTE['BAND_MUTED']


def apply_palette(ns, mono):
    """Set palette globals in namespace ns (the layout module's globals)."""
    ns.update(MONO_PALETTE if mono else COLOUR_PALETTE)


def rect(p, x, y, w, h, fill=None, stroke=None, sw=1, opacity=1):
    s = p.new_shape(); s.draw_rect(fitz.Rect(x, y, x + w, y + h))
    s.finish(color=stroke, fill=fill, width=sw, fill_opacity=opacity, stroke_opacity=opacity); s.commit()


def line(p, x1, y1, x2, y2, col=None, width=.7, opacity=1):
    s = p.new_shape(); s.draw_line(fitz.Point(x1, y1), fitz.Point(x2, y2))
    s.finish(color=col if col is not None else LINE, width=width, stroke_opacity=opacity); s.commit()


def text(p, x, y, s, size=8, col=None, font='Inter'):
    p.insert_text(fitz.Point(x, y), str(s), fontname=font, fontsize=size,
                  color=col if col is not None else INK)


_FONT_CACHE = {}


def text_width(s, size, font='Inter'):
    f = _FONT_CACHE.get(font)
    if f is None:
        f = _FONT_CACHE[font] = fitz.Font(fontfile=FONT_FILES[font])
    return f.text_length(str(s), fontsize=size)


def tcenter(p, x, y, s, size=8, col=None, font='Inter'):
    text(p, x - text_width(s, size, font) / 2, y, s, size, col, font)


def text_end(p, x, y, s, size=8, col=None, font='Inter'):
    text(p, x - text_width(s, size, font), y, s, size, col, font)


def accent_rule(p, x, y, length, height=2, mono=False):
    """Solid single-accent rule (replaces the old multi-colour gradient rule)."""
    rect(p, x, y, length, height, fill=ACCENT)


def hexpath(p, cx, cy, rx, ry, col=None, width=.9, fill=None, opacity=1):
    points = []
    for j in range(6):
        th = -math.pi / 2 + j * math.pi / 3
        points.append(fitz.Point(cx + rx * math.cos(th), cy + ry * math.sin(th)))
    s = p.new_shape(); s.draw_polyline(points + [points[0]])
    s.finish(color=col if col is not None else LINE, fill=fill, width=width,
             stroke_opacity=opacity, fill_opacity=opacity); s.commit()


def little_hex(p, x, y, r, mono=False, fill=False, col=None):
    """Small bullet hexagon. Neutral by default; pass col=ACCENT for a title mark."""
    c = col if col is not None else MARK
    hexpath(p, x, y, r, r, c, .9, c if fill else None, 1)


def poly_panel(p, x, y, w, h, col=None, fill=WHITE, mono=False, width=.6):
    # Cut-corner panel echoing the app's hexagonal shapes; neutral thin edge.
    k = 7
    pts = [fitz.Point(x + k, y), fitz.Point(x + w - k, y), fitz.Point(x + w, y + k),
           fitz.Point(x + w, y + h - k), fitz.Point(x + w - k, y + h), fitz.Point(x + k, y + h),
           fitz.Point(x, y + h - k), fitz.Point(x, y + k), fitz.Point(x + k, y)]
    s = p.new_shape(); s.draw_polyline(pts)
    s.finish(color=col if col is not None else LINE, fill=fill, width=width); s.commit()
