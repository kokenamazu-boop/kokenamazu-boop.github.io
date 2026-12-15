// 計測用: node scripts/measure-heavy-layers.mjs <perf|shots|verify> [outDir] [prefix]
// 依頼シート(2026-12-15-fix-heavy-layers)の測定条件:
// 2560x1300、deviceScaleFactor 1、CPU 4倍遅く、40回ホイールスクロール(90ms間隔)、
// 静止4秒(新着記事の区切りを表示)。playwright-core は一時的に使う
// (package.json の依存には追加しない)。
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4392/';
const EDGE =
  process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const TRACE_TARGETS = new Set(['Layout', 'UpdateLayoutTree', 'Paint', 'RasterTask', 'GPUTask']);
const TRACE_CATS =
  'devtools.timeline,disabled-by-default-devtools.timeline,blink,cc,gpu,toplevel,disabled-by-default-gpu.service,viz,compositor';

const args = process.argv.slice(2);
const mode = args[0];
const outDir = args[1] ? path.resolve(args[1]) : null;
const prefix = args[2] || 'run';
const runsArg = process.env.RUNS ? parseInt(process.env.RUNS, 10) : 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  // 条件比較用（例: 3Dの影を外したときの測定）に CSS を足せる
  if (process.env.EXTRA_CSS) await page.addStyleTag({ content: process.env.EXTRA_CSS });
  await page.waitForTimeout(opts.settle ?? 3000);
  return { context, page, errors };
}

function summarizeTrace() {
  const sums = {};
  return {
    add(events) {
      for (const e of events) {
        if (e.ph === 'X' && e.dur && TRACE_TARGETS.has(e.name)) {
          sums[e.name] = (sums[e.name] || 0) + e.dur / 1000;
        }
      }
    },
    result() {
      const layout = +(sums.Layout || 0).toFixed(1);
      const style = +(sums.UpdateLayoutTree || 0).toFixed(1);
      const paint = +(sums.Paint || 0).toFixed(1);
      return {
        layout,
        style,
        paint,
        layoutStylePaint: +(layout + style + paint).toFixed(1),
        raster: +(sums.RasterTask || 0).toFixed(1),
        gpu: +(sums.GPUTask || 0).toFixed(1),
      };
    },
  };
}

async function traceFor(page, fn) {
  const client = await page.context().newCDPSession(page);
  const sum = summarizeTrace();
  client.on('Tracing.dataCollected', (e) => sum.add(e.value));
  const done = new Promise((resolve) => client.once('Tracing.tracingComplete', resolve));
  await client.send('Tracing.start', { categories: TRACE_CATS, transferMode: 'ReportEvents' });
  const value = await fn(client);
  await client.send('Tracing.end');
  await done;
  await client.detach();
  return { ...sum.result(), value };
}

function pct(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[idx];
}

function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

async function prewarm(page) {
  if (process.env.PREWARM === '0') return;
  await page.evaluate(async () => {
    const h = document.documentElement.scrollHeight;
    for (let y = 0; y < h; y += 600) {
      scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 60));
    }
    scrollTo(0, 0);
  });
  await page.waitForTimeout(1200);
}

async function measureScroll(browser) {
  const width = 2560;
  const height = 1300;
  const results = [];
  for (let run = 0; run < runsArg; run++) {
    const { context, page, errors } = await openPage(browser, width, height);
    await prewarm(page);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await page.evaluate(() => scrollTo(0, 0));
    await page.waitForTimeout(250);
    const out = await traceFor(page, async (client) => {
      await page.evaluate(() => {
        window.__frames = [];
        window.__rec = true;
        let last = 0;
        const loop = (t) => {
          if (!window.__rec) return;
          if (last) window.__frames.push(t - last);
          last = t;
          requestAnimationFrame(loop);
        };
        requestAnimationFrame(loop);
      });
      await client.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: width / 2,
        y: height / 2,
      });
      const start = Date.now();
      for (let i = 0; i < 40; i++) {
        const wait = start + i * 90 - Date.now();
        if (wait > 0) await sleep(wait);
        await client.send('Input.dispatchMouseEvent', {
          type: 'mouseWheel',
          x: width / 2,
          y: height / 2,
          deltaX: 0,
          deltaY: 260,
        });
      }
      const elapsed = Date.now() - start;
      await sleep(350);
      const frames = await page.evaluate(() => {
        window.__rec = false;
        return window.__frames;
      });
      const sorted = [...frames].sort((a, b) => a - b);
      const avg = frames.reduce((a, b) => a + b, 0) / Math.max(1, frames.length);
      return {
        frames: frames.length,
        avg: +avg.toFixed(1),
        p95: +pct(sorted, 0.95).toFixed(1),
        max: +(sorted[sorted.length - 1] || 0).toFixed(1),
        scrollMs: elapsed,
        scrollY: await page.evaluate(() => scrollY),
      };
    });
    out.errors = errors;
    results.push(out);
    await context.close();
  }
  return results;
}

async function measureStatic(browser, target, ms) {
  const width = 2560;
  const height = 1300;
  const results = [];
  for (let run = 0; run < runsArg; run++) {
    const { context, page, errors } = await openPage(browser, width, height);
    await prewarm(page);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      const y = el.getBoundingClientRect().top + scrollY - 80;
      scrollTo(0, Math.max(0, y));
    }, target);
    await page.waitForTimeout(700);
    const beforeDraws = await page.evaluate(
      () => window.__mimi3d?.map((i) => i.draws) ?? null,
    );
    const out = await traceFor(page, async () => {
      await sleep(ms);
      return null;
    });
    const afterDraws = await page.evaluate(
      () => window.__mimi3d?.map((i) => i.draws) ?? null,
    );
    out.errors = errors;
    out.scrollY = await page.evaluate(() => +scrollY.toFixed(1));
    out.drawsDelta =
      beforeDraws && afterDraws ? afterDraws.map((d, i) => d - beforeDraws[i]) : null;
    results.push(out);
    await context.close();
  }
  return results;
}

function medians(rows) {
  if (!rows.length) return null;
  const keys = ['avg', 'p95', 'max', 'layout', 'style', 'paint', 'layoutStylePaint', 'raster', 'gpu'];
  const out = {};
  for (const k of keys) {
    const vals = rows.map((r) => r[k]).filter((v) => typeof v === 'number');
    if (vals.length) out[k] = +median(vals).toFixed(1);
  }
  out.frames = median(rows.map((r) => r.frames));
  if (rows[0].value && typeof rows[0].value.frames === 'number') {
    for (const k of ['avg', 'p95', 'max']) {
      out[k] = +median(rows.map((r) => r.value[k])).toFixed(1);
    }
    out.frames = median(rows.map((r) => r.value.frames));
  }
  return out;
}

async function perf() {
  const browser = await launch();
  const scroll = await measureScroll(browser);
  const staticPosts = await measureStatic(browser, '#posts', 4000);
  const staticModel = await measureStatic(browser, '#model', 4000);
  await browser.close();
  const out = {
    base: BASE,
    scroll,
    staticPosts,
    staticModel,
    medians: {
      scroll: medians(scroll),
      staticPosts: medians(staticPosts),
      staticModel: medians(staticModel),
    },
  };
  if (outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, `${prefix}.json`), JSON.stringify(out, null, 2));
  }
  console.log(prefix, JSON.stringify(out.medians, null, 2));
}

// ---- 見た目・動作の確認用 ----
async function fixedShot(browser, width, height, file) {
  const { context, page, errors } = await openPage(browser, width, height, {
    reducedMotion: 'reduce',
    settle: 2500,
  });
  // 画像を全部読み込んでから、アニメーションを止めた状態で撮る
  await page.evaluate(async () => {
    const h = document.documentElement.scrollHeight;
    for (let y = 0; y < h; y += 600) {
      scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 30));
    }
    scrollTo(0, 0);
  });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: file, type: 'png', fullPage: true });
  await context.close();
  return errors;
}

// 浮かぶ絵と帯の各要素だけを同じ位置関係で撮る (スクロール位置は固定)
async function elementShots(browser, width, height, dir, tag) {
  const { context, page, errors } = await openPage(browser, width, height, {
    reducedMotion: 'reduce',
    settle: 2500,
  });
  await page.evaluate(async () => {
    const h = document.documentElement.scrollHeight;
    for (let y = 0; y < h; y += 600) {
      scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 30));
    }
    scrollTo(0, 0);
  });
  await page.waitForTimeout(1200);
  // 固定位置で、画面全体 (幅×高さ) をページ先頭から区切りごとに撮る
  const total = await page.evaluate(() => document.documentElement.scrollHeight);
  const shots = [];
  const step = height;
  for (let y = 0; y < total; y += step) {
    await page.evaluate((yy) => scrollTo(0, yy), y);
    await page.waitForTimeout(120);
    const file = path.join(dir, `${tag}-${width}-y${String(y).padStart(5, '0')}.png`);
    await page.screenshot({ path: file, type: 'png' });
    shots.push(file);
  }
  await context.close();
  return { shots, errors };
}

// 浮かぶ絵が動いているか (2秒間隔 3枚) と、画面外で止まっているか
async function verify() {
  const browser = await launch();
  const result = {};
  {
    const { context, page } = await openPage(browser, 1440, 900, { settle: 2500 });
    // 新着記事の区切りへ
    await page.evaluate(() => {
      const el = document.querySelector('#posts');
      scrollTo(0, el.getBoundingClientRect().top + scrollY - 80);
    });
    await page.waitForTimeout(600);
    const sample = () =>
      page.evaluate(() =>
        [...document.querySelectorAll('.zfl')].map((el, i) => {
          const img = el.querySelector('img');
          const cs = getComputedStyle(img);
          const r = img.getBoundingClientRect();
          const sr = el.getBoundingClientRect();
          return {
            i,
            cls: el.className,
            top: +r.top.toFixed(2),
            left: +r.left.toFixed(2),
            w: +r.width.toFixed(2),
            h: +r.height.toFixed(2),
            spanTop: +sr.top.toFixed(2),
            play: cs.animationPlayState,
            name: cs.animationName,
            willChange: cs.willChange,
            filter: cs.filter,
            transform: cs.transform,
          };
        }),
      );
    const a = await sample();
    await sleep(2000);
    const b = await sample();
    await sleep(2000);
    const c = await sample();
    result.motion = {
      visible: a.filter((x) => x.play === 'running').length,
      frames: [a, b, c],
      moved: a.map((x, i) => ({
        i,
        dY: [
          +(b[i].top - a[i].top).toFixed(2),
          +(c[i].top - b[i].top).toFixed(2),
        ],
      })),
    };
    await context.close();
  }
  {
    const { context, page } = await openPage(browser, 2560, 1300, { settle: 2500 });
    // 画面外(一番上)にいるときの状態
    await page.evaluate(() => scrollTo(0, 0));
    await page.waitForTimeout(600);
    result.offscreen = await page.evaluate(() =>
      [...document.querySelectorAll('.zfl img')].map((img) => {
        const cs = getComputedStyle(img);
        const r = img.getBoundingClientRect();
        const shown = cs.display !== 'none' && r.width > 0 && r.height > 0;
        return {
          inView: shown && r.bottom > -200 && r.top < innerHeight + 200,
          shown,
          play: cs.animationPlayState,
          willChange: cs.willChange,
        };
      }),
    );
    await context.close();
  }
  result.errors = [];
  await browser.close();
  if (outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, `${prefix}-verify.json`), JSON.stringify(result, null, 2));
  }
  console.log(JSON.stringify(result, null, 2));
}

if (mode === 'perf') {
  await perf();
} else if (mode === 'fixed-shot') {
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await launch();
  for (const [w, h] of [
    [1440, 900],
    [2560, 1300],
    [390, 844],
  ]) {
    await fixedShot(browser, w, h, path.join(outDir, `${prefix}-${w}.png`));
  }
  await browser.close();
  console.log('fixed shots done', outDir, prefix);
} else if (mode === 'elements') {
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await launch();
  for (const [w, h] of [
    [1440, 900],
    [1920, 1080],
    [2560, 1300],
    [390, 844],
  ]) {
    const r = await elementShots(browser, w, h, outDir, prefix);
    console.log('elements', w, r.shots.length, 'errors', r.errors);
  }
  await browser.close();
} else if (mode === 'verify') {
  await verify();
}
