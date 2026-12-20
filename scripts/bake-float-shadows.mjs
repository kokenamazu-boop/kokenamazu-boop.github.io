// 浮かぶ絵( .zfl img )の drop-shadow を画像に焼き込む一度きりの変換スクリプト。
// 元の影なし PNG は design/images-original/ にそのまま残し、public/images/ に
// 影つき WebP を書き出す。sharp は astro が使っているものを node_modules から使う。
//
//   node scripts/bake-float-shadows.mjs
//
// 影の割合は 1440px 表示 (ks = 1) の CSS
//   drop-shadow(0 10px 14px rgba(0, 0, 0, 0.4))
// に合わせる。元画像は 1440px 表示の 2 倍の画素なので、影のずれ 20px、
// ぼかし sigma 32px（Edge/Chromium で CSS の blur 14px を 1440px 表示で
// 撮った影と画素差が最小になる値）、黒 40%。
// 影が切れないよう、周囲に 80px の透明余白を足す（全画像で共通）。
// 入力は必ず影なしの元画像 (design/images-original/) から読み、public/images/
// の書き出し結果を入力にしない。何度実行しても同じ結果になる。
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const srcDir = process.argv[2] || 'design/images-original';
const outDir = process.argv[3] || 'public/images';
const PAD = 80;
const DY = 20;
const SIGMA = 32;

// 浮かぶ絵の元画像。トップで使う 5 枚（9 / 25 / 28_1 / 28_3 / 41）に加え、
// 以前使っていた絵も再生成できるよう残す。11 / 27 / 39 は絵のウィンドウ内の
// 画像で影がないため対象外（変えない）。
export const FLOAT_FILES = [
  '3.png',
  '5.png',
  '6.png',
  '7.png',
  '9.png',
  '14.png',
  '18.png',
  '25.png',
  '28_1.png',
  '28_2.png',
  '28_3.png',
  '29.png',
  '35.png',
  '36.png',
  '41.png',
  '44.png',
  '46.png',
];

fs.mkdirSync(outDir, { recursive: true });
for (const file of FLOAT_FILES) {
  const src = path.join(srcDir, file);
  const out = path.join(outDir, file.replace(/\.png$/, '.webp'));
  const meta = await sharp(src).metadata();
  const W = meta.width;
  const H = meta.height;
  const W2 = W + PAD * 2;
  const H2 = H + PAD * 2;
  const orig = await sharp(src).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const alpha = await sharp(src)
    .ensureAlpha()
    .extractChannel(3)
    .raw()
    .toBuffer({ resolveWithObject: true });

  // 影の元（元画像の不透明部分を下へ DY ずらして透明余白の中に置く）
  const sBuf = Buffer.alloc(W2 * H2, 0);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      sBuf[(y + PAD + DY) * W2 + (x + PAD)] = alpha.data[y * W + x];
    }
  }
  const bl = await sharp(sBuf, { raw: { width: W2, height: H2, channels: 1 } })
    .blur(SIGMA)
    .raw()
    .toBuffer({ resolveWithObject: true });
  const ch = bl.info.channels;
  const shadow = Buffer.alloc(W2 * H2 * 4, 0);
  for (let i = 0; i < W2 * H2; i++) {
    shadow[i * 4 + 3] = Math.round(bl.data[i * ch] * 0.4);
  }

  const padded = Buffer.alloc(W2 * H2 * 4, 0);
  for (let y = 0; y < H; y++) {
    orig.data.copy(padded, ((y + PAD) * W2 + PAD) * 4, y * W * 4, (y + 1) * W * 4);
  }

  const composed = await sharp(shadow, { raw: { width: W2, height: H2, channels: 4 } })
    .composite([{ input: padded, raw: { width: W2, height: H2, channels: 4 }, blend: 'over' }])
    .webp({ quality: 90, alphaQuality: 100, effort: 6, smartSubsample: true })
    .toFile(out);
  console.log(
    file.padEnd(12),
    `${W}x${H}`,
    '->',
    `${composed.width}x${composed.height}`,
    `${(composed.size / 1024).toFixed(1)}KB`,
  );
}
