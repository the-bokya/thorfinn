"""Draws the logo: a round shield with the rune thurs (th), the first of the name, and the name in runes around it: ᚦᚢᚱᚠᛁᚾ.
The runes are drawn as lines, so no font is needed. Run: python3 docs/brand/make.py"""
import math, os
HERE = os.path.dirname(os.path.abspath(__file__))
# Strokes in a box that is 1 high, as (x, y) from the top left. Younger Futhark.
RUNES = {
    "th": [[(0, 0), (0, 1)], [(0, .22), (.42, .5), (0, .78)]],
    "u": [[(0, 1), (0, 0), (.44, .34), (.44, 1)]],
    "r": [[(0, 1), (0, 0), (.42, .24), (.06, .5), (.46, 1)]],
    "f": [[(0, 0), (0, 1)], [(0, .42), (.44, .04)], [(0, .72), (.44, .34)]],
    "i": [[(0, 0), (0, 1)]],
    "n": [[(.21, 0), (.21, 1)], [(0, .36), (.42, .62)]],
}
WIDE = {"th": .42, "u": .44, "r": .46, "f": .44, "i": 0, "n": .42}
MARK = '<path fill="none" stroke="{ink}" stroke-width="3.1" stroke-linejoin="miter" stroke-miterlimit="6" d="M12 5.6v20.8M12 9.6 21.6 16 12 22.4"/>'


def small(face, ink, css=""):
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">{css}<circle cx="16" cy="16" r="16" fill="{face}"/>{MARK.format(ink=ink)}</svg>\n'


def ring(names, r, h, width, ink):
    """Runes on a circle, with their feet to the middle."""
    out, n = [], len(names)
    for k, name in enumerate(names):
        a = 360 * k / n
        if name == "x":     # the cross that rune carvers put between words
            s = h * .17
            out.append(f'<g transform="rotate({a:.2f})"><path d="M{-s:.1f} {-r-s:.1f}L{s:.1f} {-r+s:.1f}M{s:.1f} {-r-s:.1f}L{-s:.1f} {-r+s:.1f}"/></g>')
            continue
        d = "".join("M" + "L".join(f"{(x - WIDE[name] / 2) * h:.1f} {-r - h / 2 + y * h:.1f}" for x, y in line) for line in RUNES[name])
        out.append(f'<g transform="rotate({a:.2f})"><path d="{d}"/></g>')
    return f'<g fill="none" stroke="{ink}" stroke-width="{width}" stroke-linejoin="miter">{"".join(out)}</g>'


def shield(face, ink):
    word = ["th", "u", "r", "f", "i", "n", "x"]
    nails = "".join(f'<circle cx="{236 * math.sin(math.radians(a)):.1f}" cy="{-236 * math.cos(math.radians(a)):.1f}" r="4.5"/>' for a in range(0, 360, 30))
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="-256 -256 512 512">
<circle r="256" fill="{face}"/>
<circle r="222" fill="none" stroke="{ink}" stroke-width="4"/><circle r="140" fill="none" stroke="{ink}" stroke-width="4"/>
<g fill="{ink}">{nails}</g>
{ring(word * 3, 181, 46, 6, ink)}
<path fill="none" stroke="{ink}" stroke-width="22" stroke-miterlimit="6" d="M-32 -98V98M-32 -56L38 0L-32 56"/>
</svg>
'''


def save(name, text):
    with open(os.path.join(HERE, name), "w") as f:
        f.write(text)


BLACK, WHITE = "#0a0a0a", "#ffffff"
save("shield-light.svg", shield(BLACK, WHITE))
save("shield-dark.svg", shield(WHITE, BLACK))
save("mark.svg", small(BLACK, WHITE))
css = "<style>@media (prefers-color-scheme:dark){circle{fill:#fff}path{stroke:#0a0a0a}}</style>"
save("../../web/public/favicon.svg", small(BLACK, WHITE, css))
