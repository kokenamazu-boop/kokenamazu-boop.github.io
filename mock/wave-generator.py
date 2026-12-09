# wave mock generator (wave21 = medium slant version)
# Usage: python3 wave-generator.py  -> writes dist/mock-wave.html
# Requires dist/index.html to exist (run `npm run build` first if needed).
# Serve dist/ on port 8933 and open /mock-wave.html.
import math, urllib.parse, os

BASE = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')

P = 1400  # wave tile period (px)
TILE_H = 36

def dev(x):
    # two-sine composite: always curving, no straight segments
    return 17 * math.sin(2 * math.pi * x / P) + 5 * math.sin(4 * math.pi * x / P + 1.3)

xs = list(range(0, P + 1, 50))
pts = [(x, 22 + dev(x)) for x in xs]  # curve y within ~[0.2, 35.5]

def curve_d(points):
    n = len(points)
    def pt(i):
        if i < 0: return (points[i][0] - P, points[i][1])
        if i >= n: return (points[i - n + 1][0] + P, points[i - n + 1][1])
        return points[i]
    d = f"M{points[0][0]:.0f},{points[0][1]:.1f} "
    for i in range(n - 1):
        p0, p1, p2, p3 = pt(i - 1), pt(i), pt(i + 1), pt(i + 2)
        c1 = (p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6)
        c2 = (p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6)
        d += f"C{c1[0]:.1f},{c1[1]:.1f} {c2[0]:.1f},{c2[1]:.1f} {p2[0]:.1f},{p2[1]:.1f} "
    return d.strip()

# tile_top: fill BELOW the curve (for a band's top edge)
tile_top = curve_d(pts) + f" L{P},{TILE_H} L0,{TILE_H} Z"
# tile_bot: fill ABOVE the same curve (for a band's bottom edge) -- SAME curve, SAME phase
tile_bot = f"M0,0 L0,{pts[0][1]:.1f} " + curve_d(pts).split(' ', 1)[1] + f" L{P},0 Z"

def uri(path):
    svg = f"<svg xmlns='http://www.w3.org/2000/svg' width='{P}' height='{TILE_H}' viewBox='0 0 {P} {TILE_H}'><path d='{path}' fill='white'/></svg>"
    return "data:image/svg+xml," + urllib.parse.quote(svg, safe='')

uT, uB = uri(tile_top), uri(tile_bot)

# Mask recipes:
#  .maskband = both edges, .masktop = top edge only, .maskbot = bottom edge only.
#  All layers share var(--mx) so top/bottom edges stay IN PHASE (band keeps its
#  thickness and meanders as one body). Body layer starts at 35px and each edge
#  layer overlaps it by 1px to avoid seams.
inject = """
<style>
  @property --mx { syntax: '<length>'; inherits: false; initial-value: 0px; }
  @keyframes mxSlide { to { --mx: -1400px; } }
  .maskband {
    -webkit-mask-image: url("__T__"), url("__B__"), linear-gradient(#000, #000);
    mask-image: url("__T__"), url("__B__"), linear-gradient(#000, #000);
    -webkit-mask-size: 1400px 36px, 1400px 36px, 100% calc(100% - 70px);
    mask-size: 1400px 36px, 1400px 36px, 100% calc(100% - 70px);
    -webkit-mask-position: var(--mx) 0, var(--mx) 100%, 0 35px;
    mask-position: var(--mx) 0, var(--mx) 100%, 0 35px;
    -webkit-mask-repeat: repeat-x, repeat-x, no-repeat;
    mask-repeat: repeat-x, repeat-x, no-repeat;
    animation: mxSlide 40s linear infinite;
  }
  .masktop {
    -webkit-mask-image: url("__T__"), linear-gradient(#000, #000);
    mask-image: url("__T__"), linear-gradient(#000, #000);
    -webkit-mask-size: 1400px 36px, 100% calc(100% - 35px);
    mask-size: 1400px 36px, 100% calc(100% - 35px);
    -webkit-mask-position: var(--mx) 0, 0 35px;
    mask-position: var(--mx) 0, 0 35px;
    -webkit-mask-repeat: repeat-x, no-repeat;
    mask-repeat: repeat-x, no-repeat;
    animation: mxSlide 40s linear infinite;
  }
  .maskbot {
    -webkit-mask-image: linear-gradient(#000, #000), url("__B__");
    mask-image: linear-gradient(#000, #000), url("__B__");
    -webkit-mask-size: 100% calc(100% - 35px), 1400px 36px;
    mask-size: 100% calc(100% - 35px), 1400px 36px;
    -webkit-mask-position: 0 0, var(--mx) 100%;
    mask-position: 0 0, var(--mx) 100%;
    -webkit-mask-repeat: no-repeat, repeat-x;
    mask-repeat: no-repeat, repeat-x;
    animation: mxSlide 40s linear infinite;
  }
  @media (prefers-reduced-motion: reduce) { .maskband, .masktop, .maskbot { animation: none; } }
  /* flowing strip: strip itself stays rotated (production CSS); only its bg moves into .strip-clip */
  .strip { overflow: visible !important; background: transparent !important; padding: 0 !important; margin-top: -76px !important; }
  .strip-clip { position: relative; overflow: hidden; background: #0D4F8C; padding: 66px 0; }
  /* model band: nested-rotation construction (see handover doc) */
  .model-sec { clip-path: none !important; background: transparent !important; }
  .bandwrap { position: absolute; inset: 20px -14px -90px; z-index: 0; }
  .bandbot { position: absolute; left: -60px; right: -60px; top: -160px; height: calc(100% + 88px); background: #0D4F8C; }
  .model-sec > .wrap { position: relative; z-index: 2; }
  .model-sec-char { top: -170px !important; }
  /* footer */
  footer::before { display: none !important; }
  footer { position: relative; }
  .footwrap { position: absolute; inset: -36px -14px auto -14px; height: calc(100% + 36px); z-index: 0; }
  .rotin { position: absolute; inset: 0; background: #0D4F8C; }
  footer > *:not(.footwrap) { position: relative; z-index: 1; }
  /* hero right char lifted so its tongue clears the wave crests */
  .hero-bg img.char.right { bottom: 38px !important; }
</style>
<script>
window.addEventListener('DOMContentLoaded', () => {
  const strip = document.querySelector('.strip');
  if (strip) {
    const clip = document.createElement('div'); clip.className = 'strip-clip maskband';
    const slope = strip.querySelector('.strip-slope');
    strip.insertBefore(clip, strip.firstChild);
    if (slope) clip.appendChild(slope);
  }
  const model = document.querySelector('.model-sec');
  if (model) {
    const W = model.offsetWidth;
    const mob = window.innerWidth <= 760;
    // wave21 (medium): top drop 120, bottom rise 120 across full width.
    // wave18 (gentle): 84 / 64. wave20 (too steep, user rejected): 200 / 280.
    const a1 = Math.atan((mob ? 64 : 120) / W) * 180 / Math.PI;
    const a2 = Math.atan((mob ? 64 : 120) / W) * 180 / Math.PI;
    const wrap = document.createElement('div'); wrap.className = 'bandwrap masktop';
    wrap.style.transform = 'rotate(' + a1 + 'deg)';
    const inner = document.createElement('div'); inner.className = 'bandbot maskbot';
    inner.style.transform = 'rotate(' + (-(a1 + a2)) + 'deg)';
    wrap.appendChild(inner);
    model.insertBefore(wrap, model.firstChild);
  }
  const footer = document.querySelector('footer');
  if (footer) {
    const wrap = document.createElement('div'); wrap.className = 'footwrap';
    const bg = document.createElement('div'); bg.className = 'rotin masktop';
    wrap.appendChild(bg);
    const ang = Math.atan(64 / footer.offsetWidth) * 180 / Math.PI;
    wrap.style.transform = 'rotate(' + (-ang) + 'deg)';
    footer.insertBefore(wrap, footer.firstChild);
  }
});
</script>
</body>"""
inject = inject.replace('__T__', uT).replace('__B__', uB)
src = open(os.path.join(BASE, 'dist/index.html'), encoding='utf-8').read()
src = src.replace('</body>', inject, 1)
out = os.path.join(BASE, 'dist/mock-wave.html')
open(out, 'w', encoding='utf-8').write(src)
print('written', out)
