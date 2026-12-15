// トップページで使う PNG を WebP にする一度きりの変換スクリプト。
// 依存は増やさず、astro が使っている sharp を node_modules から使う。
//
//   node scripts/convert-images.mjs [元のPNGのフォルダ] [出力先]
//
// 元の PNG は design/images-original/ に置いてある（公開サイトには出さない）。
// 大きさは、PC 2560px（ks=1.60）とスマホ 390〜760px で実際に表示する大きさの
// 2倍を上限にしたもの。元が小さい画像は拡大しない。
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const targets = {
  '11.png': [596, 335],
  '14.png': [280, 395],
  '18.png': [184, 213],
  '27.png': [352, 456],
  '28_2.png': [260, 345],
  '29.png': [440, 527],
  '3.png': [184, 231],
  '35.png': [280, 329],
  '36.png': [340, 439],
  '39.png': [486, 455],
  '41.png': [420, 584],
  '44.png': [400, 386],
  '46.png': [220, 255],
  '5.png': [256, 316],
  '6.png': [460, 470],
  '7.png': [300, 338],
  'deco-block-mad.png': [142, 168],
  'deco-block-sb.png': [125, 168],
  'deco-block-tech.png': [142, 168],
  'deco-footer.png': [160, 208],
  'deco-heading.png': [76, 88],
  'deco-hero-right.png': [390, 440],
  'hero-art.png': [1520, 279],
  'hero-side-left.png': [648, 748],
  'hero-side-right.png': [774, 753],
  'logo.png': [122, 152],
};

const srcDir = process.argv[2] || 'design/images-original';
const outDir = process.argv[3] || 'public/images';
fs.mkdirSync(outDir, { recursive: true });

let total = 0;
for (const [file, [tw, th]] of Object.entries(targets)) {
  const src = path.join(srcDir, file);
  const out = path.join(outDir, file.replace(/\.png$/, '.webp'));
  const img = sharp(src).rotate();
  const meta = await img.metadata();
  const resize =
    meta.width > tw || meta.height > th
      ? {
          width: Math.min(meta.width, tw),
          height: Math.min(meta.height, th),
          fit: 'inside',
          withoutEnlargement: true,
        }
      : undefined;
  let pipeline = img;
  if (resize) pipeline = pipeline.resize(resize);
  await pipeline
    .webp({ quality: 90, alphaQuality: 100, effort: 6, smartSubsample: true })
    .toFile(out);
  const stat = fs.statSync(out);
  const outMeta = await sharp(out).metadata();
  total += stat.size;
  console.log(
    file.padEnd(24),
    `${meta.width}x${meta.height}`,
    '->',
    `${outMeta.width}x${outMeta.height}`,
    `${(stat.size / 1024).toFixed(1)}KB`,
  );
}
console.log('TOTAL', (total / 1024).toFixed(1) + 'KB', 'files', Object.keys(targets).length);
