// Z字レイアウトの形。design/z-layout/pc.js と sp.js の座標をそのまま使う。
// PC は 1000px 幅の座標系（TL / TR / L_ / R_ / RR）、
// スマホは 390px 幅の座標系（headA）。

export type Pt = readonly [number, number];
export type Side = 'L' | 'R';

// ---- PC（1000px 座標系） ----

// 青い帯。1番目・3番目は TL、2番目は TR。
const TL: Pt[] = [
  [-90, 0],
  [620, 50],
  [620, 118],
  [352, 540],
  [1090, 592],
  [1090, 690],
  [10, 690],
  [10, 511],
  [290, 215],
  [-90, 215],
];
const TR: Pt[] = [
  [-90, 0],
  [930, 55],
  [930, 108],
  [622, 540],
  [1090, 580],
  [1090, 690],
  [350, 690],
  [350, 511],
  [650, 215],
  [-90, 215],
];
// 帯の角の丸み（pc.js の RR）。外側の曲がり角だけ。
const RR = [0, 34, 34, 0, 0, 0, 120, 120, 0, 0];

// 白い面。
const L_FACE: Pt[] = [
  [480, 215],
  [1090, 215],
  [1090, 592],
  [352, 540],
  [192, 540],
];
const L_FACE_R = [34, 0, 0, 0, 34];

const R_FACE: Pt[] = [
  [-90, 215],
  [690, 215],
  [458, 540],
  [-90, 470],
];
const R_FACE_R = [0, 34, 34, 0];

export const PC = {
  base: 760, // 1区切りの基準の高さ（次の区切りまでの間隔 70 を含む）
  bandBottom: 690,
  faceTop: 215,
  contentTop: 260,
  // 白い面の下端（e=0）を、中身の左端 x で見た値。
  faceLeft: {
    L: { x: 470, y: 540 + ((470 - 352) / (1090 - 352)) * 52 },
    R: { x: 30, y: 470 + ((30 + 90) / (458 + 90)) * 70 },
  },
  contentLeft: { L: 470, R: 30 },
  contentWidth: { L: 420, R: 480 },
};

export type PcLayout = {
  width: number;
  scale: number;
  offset: number;
  extra: number;
  height: number;
  band: string;
  face: string;
  shadow: { dy: number; blur: number };
  ears: { cx: number; cy: number; rx: number; ry: number; rot: number; ox: number; oy: number }[];
};

type PxPoint = { x: number; y: number; r: number };

const px = (n: number) => Math.round(n * 1000) / 1000;

function mapPoints(
  pts: Pt[],
  radii: number[],
  layout: { width: number; scale: number; offset: number; extra: number },
  opts: { stretch: boolean; leftBar?: boolean },
): PxPoint[] {
  const { width, scale, offset, extra } = layout;
  const wide = width > 2560;
  const out: PxPoint[] = [];
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i];
    const y = (y0 + (opts.stretch && y0 >= 470 ? extra : 0)) * scale;
    const r = (radii[i] ?? 0) * scale;
    if (opts.leftBar && wide && x0 === 10) {
      // 2560px より広いときは、左下の横棒を画面の左端まで伸ばす。
      // 斜めの内側の線は中央の 2560px の位置に残すため、角のところだけ横に足す。
      out.push({ x: -10, y, r });
      if (y0 === 511) out.push({ x: offset + 10 * scale, y, r: 0 });
      continue;
    }
    let x: number;
    if (x0 <= -40) x = -10;
    else if (x0 >= 1040) x = width + 10;
    else x = offset + x0 * scale;
    out.push({ x, y, r });
  }
  return out;
}

function pathFromPx(points: PxPoint[]): string {
  const n = points.length;
  return (
    points
      .map((c, i) => {
        const a = points[(i + n - 1) % n];
        const b = points[(i + 1) % n];
        const cut = (t: PxPoint) => {
          const len = Math.hypot(t.x - c.x, t.y - c.y);
          const k = c.r > 0 ? Math.min(c.r, len * 0.5) / (len || 1) : 0;
          return [c.x + (t.x - c.x) * k, c.y + (t.y - c.y) * k];
        };
        const p1 = cut(a);
        const p2 = cut(b);
        return `${i ? 'L' : 'M'}${px(p1[0])},${px(p1[1])}Q${px(c.x)},${px(c.y)} ${px(p2[0])},${px(p2[1])}`;
      })
      .join('') + 'Z'
  );
}

export function pcLayout(width: number, side: Side, extra: number): PcLayout {
  const scale = Math.min(width, 2560) / 1000;
  const offset = Math.max(0, (width - 2560) / 2);
  const layout = { width, scale, offset, extra };
  const bandPts = side === 'L' ? TL : TR;
  const band = pathFromPx(
    mapPoints(bandPts, RR, layout, { stretch: true, leftBar: side === 'L' }),
  );
  const facePts = side === 'L' ? L_FACE : R_FACE;
  const faceR = side === 'L' ? L_FACE_R : R_FACE_R;
  const face = pathFromPx(
    mapPoints(facePts, faceR, layout, { stretch: true }),
  );
  const ears = [
    { x: 430, rot: -12 },
    { x: 505, rot: 14 },
  ].map(({ x, rot }) => ({
    cx: offset + x * scale,
    // pc.js: ellipse cy = y-60, 回転の中心は y（帯の上端 +44）
    cy: -16 * scale,
    rx: 30 * scale,
    ry: 85 * scale,
    rot,
    ox: offset + x * scale,
    oy: 44 * scale,
  }));
  return {
    width,
    scale,
    offset,
    extra,
    height: (PC.base + extra) * scale,
    band,
    face,
    shadow: { dy: 40 * scale, blur: 50 * scale },
    ears,
  };
}

export function pcSvg(
  layout: PcLayout,
  side: Side,
  uid: string,
  first: boolean,
): string {
  const { width, height, shadow, ears } = layout;
  const earMarkup = first
    ? ears
        .map(
            (e) =>
              `<ellipse cx="${px(e.cx)}" cy="${px(e.cy)}" rx="${px(e.rx)}" ry="${px(e.ry)}" transform="rotate(${e.rot} ${px(e.ox)} ${px(e.oy)})" fill="#0D4F8C"/>`,
          )
          .join('')
      : '';
  return `<svg class="zsvg" width="${px(width)}" height="${px(height)}" viewBox="0 0 ${px(width)} ${px(height)}" fill="none" aria-hidden="true" focusable="false" overflow="visible">
<defs><filter id="zsh-${uid}" x="-40%" y="-40%" width="180%" height="200%"><feDropShadow dx="0" dy="${px(shadow.dy)}" stdDeviation="${px(shadow.blur)}" flood-color="#000" flood-opacity="0.25"/></filter></defs>
<g filter="url(#zsh-${uid})"><path d="${layout.band}" fill="#0D4F8C"/>${earMarkup}</g>
<path d="${layout.face}" fill="#FFFFFF"/>
</svg>`;
}

// 最初の区切りの耳だけを枠線より手前に重ねるための、影なしの同じ形。
// 元の耳は帯と同じ SVG（影つき）に残したままなので、影は二重にならない。
export function pcEarsSvg(layout: PcLayout, first: boolean): string {
  if (!first) return '';
  const { width, height, ears } = layout;
  const earMarkup = ears
    .map(
      (e) =>
        `<ellipse cx="${px(e.cx)}" cy="${px(e.cy)}" rx="${px(e.rx)}" ry="${px(e.ry)}" transform="rotate(${e.rot} ${px(e.ox)} ${px(e.oy)})" fill="#0D4F8C"/>`,
    )
    .join('');
  return `<svg class="zsvg zsvg-ears" width="${px(width)}" height="${px(height)}" viewBox="0 0 ${px(width)} ${px(height)}" fill="none" aria-hidden="true" focusable="false" overflow="visible">${earMarkup}</svg>`;
}

// ---- スマホ（390px 座標系、headA） ----

const SP_Z_L: Pt[] = [
  [-40, 0],
  [330, 14],
  [330, 40],
  [200, 170],
  [430, 184],
  [430, 232],
  [50, 232],
  [50, 180],
  [170, 66],
  [-40, 66],
];
const SP_Z_R: Pt[] = [
  [-40, 0],
  [360, 16],
  [360, 40],
  [240, 170],
  [430, 182],
  [430, 232],
  [110, 232],
  [110, 180],
  [210, 66],
  [-40, 66],
];
const SP_Z_RR = [0, 14, 14, 0, 0, 0, 40, 40, 0, 0];
const SP_OVER_L: Pt[] = [
  [236, 66],
  [430, 66],
  [430, 184],
  [200, 170],
  [136, 170],
];
const SP_OVER_R: Pt[] = [
  [-40, 66],
  [250, 66],
  [156, 170],
  [-40, 152],
];

function spPath(pts: Pt[], radii: number[] = []): string {
  // 390px 座標系のまま（viewBox で拡大縮小する）。
  const n = pts.length;
  return (
    pts
      .map((c, i) => {
        const a = pts[(i + n - 1) % n];
        const b = pts[(i + 1) % n];
        const r = radii[i] ?? 0;
        const cut = (t: Pt) => {
          const len = Math.hypot(t[0] - c[0], t[1] - c[1]);
          const k = r > 0 ? Math.min(r, len * 0.5) / (len || 1) : 0;
          return [c[0] + (t[0] - c[0]) * k, c[1] + (t[1] - c[1]) * k];
        };
        const p1 = cut(a);
        const p2 = cut(b);
        return `${i ? 'L' : 'M'}${px(p1[0])},${px(p1[1])}Q${px(c[0])},${px(c[1])} ${px(p2[0])},${px(p2[1])}`;
      })
      .join('') + 'Z'
  );
}

export function spHeadSvg(side: Side, first: boolean, uid: string): string {
  const z = side === 'L' ? SP_Z_L : SP_Z_R;
  const over = side === 'L' ? SP_OVER_L : SP_OVER_R;
  const overR = side === 'L' ? [12, 0, 0, 0, 12] : [0, 12, 12, 0];
  // sp.js ears(232, y+16): cy = y+16-22, 回転中心は y+16
  const ears = first
    ? [
        { x: 232, rot: -12 },
        { x: 260, rot: 14 },
      ]
        .map(
          ({ x, rot }) =>
            `<ellipse cx="${x}" cy="-6" rx="11" ry="32" transform="rotate(${rot} ${x} 16)" fill="#0D4F8C"/>`,
        )
        .join('')
    : '';
  return `<svg class="zm-svg" viewBox="0 0 390 232" fill="none" aria-hidden="true" focusable="false" overflow="visible">
<defs><filter id="zmsh-${uid}" x="-40%" y="-40%" width="180%" height="200%"><feDropShadow dx="0" dy="14" stdDeviation="18" flood-color="#000" flood-opacity="0.25"/></filter></defs>
<g filter="url(#zmsh-${uid})"><path d="${spPath(z, SP_Z_RR)}" fill="#0D4F8C"/>${ears}</g>
<path d="${spPath(over, overR)}" fill="#FFFFFF"/>
</svg>`;
}

// スマホも PC と同じく、最初の耳だけを白い枠線より手前に重ねる（影は元の SVG 側だけ）。
export function spEarsSvg(first: boolean): string {
  if (!first) return '';
  const ears = [
    { x: 232, rot: -12 },
    { x: 260, rot: 14 },
  ]
    .map(
      ({ x, rot }) =>
        `<ellipse cx="${x}" cy="-6" rx="11" ry="32" transform="rotate(${rot} ${x} 16)" fill="#0D4F8C"/>`,
    )
    .join('');
  return `<svg class="zm-svg zsv-ears" viewBox="0 0 390 232" fill="none" aria-hidden="true" focusable="false" overflow="visible">${ears}</svg>`;
}
