// 計測・確認用: node scripts/measure-ribbon-canvas.mjs <shots|diff|motion|verify> ...
// 依頼シート(2026-12-15-ribbon-canvas)の確認用。
// playwright-core / sharp は既存の一時利用で、package.json の依存には追加しない。
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4392/';
const EDGE =
  process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const WIDTHS = [
  [1440, 900],
  [1920, 1080],
  [2560, 1300],
  [390, 844],
];
const SECTIONS = ['model', 'pillars'];

async function launch() {
  return chromium.launch({ executablePath: EDGE, headless: true, args: ['--enable-gpu'] });
}

async function openPage(browser, width, height, opts = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: opts.dsf ?? 1,
    reducedMotion: opts.reducedMotion ?? 'no-preference',
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto(BASE, { waitUntil: 'load' });
  await page.evaluate(() => (document.fonts ? document.fonts.ready : Promise.resolve()));
  if (opts.prewarm !== false) {
    await page.evaluate(async () => {
      const h = document.documentElement.scrollHeight;
      for (let y = 0; y < h; y += 600) {
        scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 30));
      }
      scrollTo(0, 0);
    });
  }
  await page.waitForTimeout(opts.settle ?? 1200);
  return { context, page, errors };
}

// 帯の SVG（いま画面に出ている方）を文書内で上から 80px の位置に置く
async function scrollBandTo(page, section) {
  return page.evaluate((sectionSel) => {
    const sec = document.querySelector(sectionSel);
    if (!sec) return { ok: false };
    const pc = matchMedia('(min-width: 761px)').matches;
    const svg = sec.querySelector(pc ? '.zband-svg-pc' : '.zband-svg-sp');
    if (!svg) return { ok: false };
    const docTop = svg.getBoundingClientRect().top + scrollY;
    scrollTo(0, Math.max(0, Math.round(docTop - 80)));
    return { ok: true };
  }, section);
}

async function clipFor(page, section) {
  return page.evaluate((sectionSel) => {
    const sec = document.querySelector(sectionSel);
    const pc = matchMedia('(min-width: 761px)').matches;
    const svg = sec.querySelector(pc ? '.zband-svg-pc' : '.zband-svg-sp');
    const r = svg.getBoundingClientRect();
    const top = Math.max(0, Math.floor(r.top));
    const bottom = Math.min(innerHeight, Math.ceil(r.bottom));
    return {
      x: 0,
      y: top,
      width: innerWidth,
      height: Math.max(1, bottom - top),
      svgRect: { top: +r.top.toFixed(2), left: +r.left.toFixed(2), width: +r.width.toFixed(2), height: +r.height.toFixed(2) },
      scrollY: +scrollY.toFixed(2),
      pageHeight: document.documentElement.scrollHeight,
      clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
    };
  }, section);
}

async function measureMetrics(page) {
  return page.evaluate(() => ({
    pageHeight: document.documentElement.scrollHeight,
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
    bands: [...document.querySelectorAll('.zband')].map((b) => {
      const sec = b.closest('.zsec');
      const cnt = {};
      for (const el of b.querySelectorAll('svg, canvas, path, text, textPath')) {
        const key = el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.baseVal ?? el.className : '');
        cnt[el.tagName.toLowerCase()] = (cnt[el.tagName.toLowerCase()] || 0) + 1;
      }
      const canvases = [...b.querySelectorAll('canvas')].map((c) => ({
        cls: c.className,
        w: c.width,
        h: c.height,
        cssW: +c.getBoundingClientRect().width.toFixed(2),
        cssH: +c.getBoundingClientRect().height.toFixed(2),
      }));
      return { section: sec?.id, counts: cnt, canvases };
    }),
    rects: [...document.querySelectorAll('.zsec')].map((s) => {
      const r = s.getBoundingClientRect();
      return { id: s.id, top: +(r.top + scrollY).toFixed(2), height: +r.height.toFixed(2) };
    }),
  }));
}

async function shots(outDir, prefix) {
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await launch();
  const meta = { base: BASE, items: [] };
  for (const [w, h] of WIDTHS) {
    for (const section of SECTIONS) {
      const { context, page, errors } = await openPage(browser, w, h, {
        reducedMotion: 'reduce',
        settle: 1600,
      });
      await scrollBandTo(page, `#${section}`);
      await page.waitForTimeout(250);
      const clipInfo = await clipFor(page, `#${section}`);
      const file = path.join(outDir, `${prefix}-${w}-${section}.png`);
      await page.screenshot({
        path: file,
        type: 'png',
        clip: { x: clipInfo.x, y: clipInfo.y, width: clipInfo.width, height: clipInfo.height },
      });
      const metrics = await measureMetrics(page);
      meta.items.push({ width: w, height: h, section, file: path.basename(file), clipInfo, metrics, errors });
      console.log('shot', path.basename(file), 'errors', errors.length);
      await context.close();
    }
  }
  await browser.close();
  fs.writeFileSync(path.join(outDir, `${prefix}-meta.json`), JSON.stringify(meta, null, 2));
}

async function diff(beforeDir, afterDir, beforePrefix, afterPrefix) {
  const rows = [];
  for (const [w] of WIDTHS) {
    for (const section of SECTIONS) {
      const fa = path.join(beforeDir, `${beforePrefix}-${w}-${section}.png`);
      const fb = path.join(afterDir, `${afterPrefix}-${w}-${section}.png`);
      const A = await sharp(fa).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const B = await sharp(fb).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      if (A.info.width !== B.info.width || A.info.height !== B.info.height) {
        rows.push({ width: w, section, error: `size differs ${A.info.width}x${A.info.height} vs ${B.info.width}x${B.info.height}` });
        continue;
      }
      const n = A.info.width * A.info.height;
      let sum = 0;
      let max = 0;
      let pixOver2 = 0;
      let chOver2 = 0;
      let pixDiff = 0;
      for (let i = 0; i < n; i++) {
        let pd = 0;
        for (let c = 0; c < 3; c++) {
          const d = Math.abs(A.data[i * 3 + c] - B.data[i * 3 + c]);
          sum += d;
          if (d > max) max = d;
          if (d > pd) pd = d;
          if (d > 2) chOver2++;
        }
        if (pd > 0) pixDiff++;
        if (pd > 2) pixOver2++;
      }
      rows.push({
        width: w,
        section,
        pixels: n,
        avg: +(sum / (n * 3)).toFixed(4),
        max,
        pixOver2Pct: +((pixOver2 / n) * 100).toFixed(3),
        chOver2Pct: +((chOver2 / (n * 3)) * 100).toFixed(3),
        pixDiffPct: +((pixDiff / n) * 100).toFixed(3),
      });
    }
  }
  console.log('| 幅 | 区切り | 平均 | 最大 | 差>2の画素 | 差>2のチャンネル | 差のある画素 |');
  console.log('| --- | --- | --- | --- | --- | --- | --- |');
  for (const r of rows) {
    if (r.error) {
      console.log(`| ${r.width}px | ${r.section} | ERR ${r.error} |`);
    } else {
      console.log(`| ${r.width}px | ${r.section} | ${r.avg} | ${r.max} | ${r.pixOver2Pct}% | ${r.chOver2Pct}% | ${r.pixDiffPct}% |`);
    }
  }
  if (beforeDir && afterDir) {
    fs.writeFileSync(path.join(afterDir, `${afterPrefix}-diff.json`), JSON.stringify(rows, null, 2));
  }
}

async function bandState(page) {
  return page.evaluate(() => {
    const info = window.__bandCanvas;
    if (!Array.isArray(info)) return null;
    return info.map((it, i) => ({
      i,
      isPc: it.isPc,
      near: it.near,
      draws: it.draws,
      offset: typeof it.offset === 'number' ? +it.offset.toFixed(2) : null,
      chars: it.chars ? it.chars.length : null,
      w: it.canvas.width,
      h: it.canvas.height,
    }));
  });
}

async function motion(outDir, prefix) {
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await launch();
  const result = { items: [] };
  for (const [w, h] of [
    [1440, 900],
    [390, 844],
  ]) {
    const { context, page, errors } = await openPage(browser, w, h, { settle: 1800 });
    await scrollBandTo(page, '#model');
    await page.waitForTimeout(400);
    const clipInfo = await clipFor(page, '#model');
    const frames = [];
    for (let k = 0; k < 3; k++) {
      if (k > 0) await sleep(2000);
      const file = path.join(outDir, `${prefix}-${w}-motion-${k + 1}.png`);
      await page.screenshot({
        path: file,
        type: 'png',
        clip: { x: clipInfo.x, y: clipInfo.y, width: clipInfo.width, height: clipInfo.height },
      });
      const st = await bandState(page);
      frames.push({ file: path.basename(file), t: Date.now(), state: st });
    }
    result.items.push({ width: w, section: 'model', clipInfo, frames, errors });
    console.log('motion', w, 'state', JSON.stringify(frames.map((f) => f.state?.filter((s) => s.near && s.isPc === (w >= 761))))); 
    await context.close();
  }
  await browser.close();
  fs.writeFileSync(path.join(outDir, `${prefix}-motion.json`), JSON.stringify(result, null, 2));
}

async function verify(outDir, prefix) {
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await launch();
  const result = {};
  // 1) reduced motion: 1回だけ描かれて止まる
  {
    const { context, page, errors } = await openPage(browser, 1440, 900, {
      reducedMotion: 'reduce',
      settle: 1800,
    });
    await scrollBandTo(page, '#model');
    await page.waitForTimeout(300);
    const a = await bandState(page);
    await page.waitForTimeout(2000);
    const b = await bandState(page);
    result.reducedMotion = { a, b, errors };
    await context.close();
  }
  // 2) 画面外で描いていないこと
  {
    const { context, page, errors } = await openPage(browser, 2560, 1300, { settle: 1800 });
    await page.evaluate(() => scrollTo(0, 0));
    await page.waitForTimeout(500);
    const a = await bandState(page);
    await page.waitForTimeout(3000);
    const b = await bandState(page);
    const offDelta = a && b ? b.map((x, i) => x.draws - a[i].draws) : null;
    await scrollBandTo(page, '#model');
    await page.waitForTimeout(500);
    const c = await bandState(page);
    await page.waitForTimeout(3000);
    const d = await bandState(page);
    const onDelta = c && d ? d.map((x, i) => x.draws - c[i].draws) : null;
    result.offscreen = { atTop: a, atTop3s: b, offDelta, onStart: c, on3s: d, onDelta, errors };
    await context.close();
  }
  // 3) resize 1440 -> 2560 -> 390
  {
    const { context, page, errors } = await openPage(browser, 1440, 900, { settle: 1800 });
    await scrollBandTo(page, '#model');
    await page.waitForTimeout(300);
    const steps = [];
    for (const [w, h] of [
      [1440, 900],
      [2560, 1300],
      [1440, 900],
      [390, 844],
      [1440, 900],
    ]) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(500);
      await scrollBandTo(page, '#model');
      await page.waitForTimeout(250);
      const clipInfo = await clipFor(page, '#model');
      const metrics = await measureMetrics(page);
      const st = await bandState(page);
      const file = path.join(outDir, `${prefix}-resize-${steps.length + 1}-${w}.png`);
      await page.screenshot({
        path: file,
        type: 'png',
        clip: { x: clipInfo.x, y: clipInfo.y, width: clipInfo.width, height: clipInfo.height },
      });
      steps.push({ width: w, clipInfo, metrics, state: st, file: path.basename(file) });
    }
    result.resize = { steps, errors };
    await context.close();
  }
  await browser.close();
  fs.writeFileSync(path.join(outDir, `${prefix}-verify.json`), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
}

const [mode, ...rest] = process.argv.slice(2);
if (mode === 'shots') {
  await shots(path.resolve(rest[0]), rest[1] || 'shot');
} else if (mode === 'diff') {
  await diff(path.resolve(rest[0]), path.resolve(rest[1]), rest[2] || 'before', rest[3] || 'after');
} else if (mode === 'motion') {
  await motion(path.resolve(rest[0]), rest[1] || 'motion');
} else if (mode === 'verify') {
  await verify(path.resolve(rest[0]), rest[1] || 'verify');
} else {
  console.log('usage: shots <dir> <prefix> | diff <beforeDir> <afterDir> <bp> <ap> | motion <dir> <prefix> | verify <dir> <prefix>');
}
