// 計測用: node scripts/measure-scroll-weight.mjs <perf|bands|3d|geom|smooth> [outDir] [prefix]
// playwright-core は一時的に使う（package.json の依存には追加しない）。
// 例: BASE_URL=http://127.0.0.1:4392/ node scripts/measure-scroll-weight.mjs perf out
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
  await page.waitForTimeout(opts.settle ?? 3500);
  return { context, page, errors };
}

function summarizeTrace() {
  const sums = {};
  const counts = {};
  return {
    add(events) {
      for (const e of events) {
        if (e.ph === 'X' && e.dur && TRACE_TARGETS.has(e.name)) {
          sums[e.name] = (sums[e.name] || 0) + e.dur / 1000;
          counts[e.name] = (counts[e.name] || 0) + 1;
        }
      }
    },
    result() {
      const layoutStyle = (sums.Layout || 0) + (sums.UpdateLayoutTree || 0);
      return {
        layoutStyle: +layoutStyle.toFixed(1),
        paint: +(sums.Paint || 0).toFixed(1),
        raster: +(sums.RasterTask || 0).toFixed(1),
        gpu: +(sums.GPUTask || 0).toFixed(1),
        layout: +(sums.Layout || 0).toFixed(1),
        updateLayoutTree: +(sums.UpdateLayoutTree || 0).toFixed(1),
        counts,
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

async function measureScroll(browser, width, height, runs) {
  const results = [];
  for (let run = 0; run < runs; run++) {
    const { context, page, errors } = await openPage(browser, width, height);
    if (process.env.PREWARM !== '0') {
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

async function measureStatic(browser, width, height, y, ms, runs) {
  const results = [];
  for (let run = 0; run < runs; run++) {
    const { context, page, errors } = await openPage(browser, width, height);
    await page.evaluate((yy) => scrollTo(0, yy), y);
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
    out.drawsDelta =
      beforeDraws && afterDraws ? afterDraws.map((d, i) => d - beforeDraws[i]) : null;
    results.push(out);
    await context.close();
  }
  return results;
}

async function measureBandsStopped(browser) {
  // verify startOffset changes only while visible and active
  const { context, page } = await openPage(browser, 1440, 900);
  await page.evaluate(() => scrollTo(0, 1000));
  await page.waitForTimeout(300);
  const sample = async () =>
    page.evaluate(() =>
      [...document.querySelectorAll('.zband-svg')].map((svg) => {
        const tp = svg.querySelector('textPath');
        const r = svg.getBoundingClientRect();
        return {
          cls: svg.getAttribute('class'),
          disp: getComputedStyle(svg).display,
          offset: tp.getAttribute('startOffset'),
          top: r.top,
          bottom: r.bottom,
          len: tp.textContent.trim().length,
        };
      }),
    );
  const a = await sample();
  await page.waitForTimeout(300);
  const b = await sample();
  await context.close();
  return { a, b };
}

async function bands(width, height, prefix, totalShots = 3) {
  const browser = await launch();
  const { context, page, errors } = await openPage(browser, width, height, { settle: 1500 });
  // scroll first band into view (with some context above/below)
  const band = await page.evaluate(() => {
    const svg = [...document.querySelectorAll('.zband-svg')].find(
      (s) => getComputedStyle(s).display !== 'none',
    );
    const r = svg.getBoundingClientRect();
    return {
      top: r.top + scrollY,
      height: r.height,
      width: r.width,
      left: r.left,
      viewBox: svg.getAttribute('viewBox'),
      speed: parseFloat(svg.querySelector('textPath').dataset.bandSpeed || '40'),
    };
  });
  const y = Math.max(0, Math.round(band.top - band.height * 0.15));
  await page.evaluate((yy) => scrollTo(0, yy), y);
  await page.waitForTimeout(500);
  const rect = await page.evaluate(() => {
    const svg = [...document.querySelectorAll('.zband-svg')].find(
      (s) => getComputedStyle(s).display !== 'none',
    );
    const r = svg.getBoundingClientRect();
    return { top: r.top, height: r.height };
  });
  const clip = {
    x: 0,
    y: Math.max(0, Math.floor(rect.top - Math.min(24, rect.height * 0.08))),
    width,
    height: Math.min(height - Math.max(0, Math.floor(rect.top - Math.min(24, rect.height * 0.08))), Math.ceil(rect.height * 1.16)),
  };
  // sync first shot to a fixed startOffset phase (for comparable before/after stills)
  const period = await page.evaluate(() => {
    const svg = [...document.querySelectorAll('.zband-svg')].find(
      (s) => getComputedStyle(s).display !== 'none',
    );
    const text = svg.querySelector('text');
    const probe = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    probe.setAttribute('font-family', text.getAttribute('font-family'));
    probe.setAttribute('font-size', text.getAttribute('font-size'));
    probe.textContent = 'M'.repeat(20);
    svg.appendChild(probe);
    const w = probe.getComputedTextLength();
    probe.remove();
    return w;
  });
  const target = period * 0.78;
  for (let i = 0; i < totalShots; i++) {
    if (i > 0) {
      await sleep(2000 - 0);
    } else {
      await page.waitForFunction(
        (tgt) => {
          const svg = [...document.querySelectorAll('.zband-svg')].find(
            (s) => getComputedStyle(s).display !== 'none',
          );
          const off = parseFloat(svg.querySelector('textPath').getAttribute('startOffset') || '0');
          return off <= tgt && off > tgt - 2;
        },
        target,
        { polling: 'raf', timeout: 15000 },
      );
    }
    const offset = await page.evaluate(() => {
      const svg = [...document.querySelectorAll('.zband-svg')].find(
        (s) => getComputedStyle(s).display !== 'none',
      );
      return svg.querySelector('textPath').getAttribute('startOffset');
    });
    await page.screenshot({
      path: path.join(outDir, `${prefix}-${width}-${i + 1}.jpg`),
      type: 'jpeg',
      quality: 88,
      clip,
    });
    console.log('band shot', width, i + 1, 'offset', offset, 'clip', JSON.stringify(clip));
  }
  console.log('band', width, 'band', band, 'period', period, 'errors', errors);
  await context.close();
  await browser.close();
}

async function shots3d(width, height, prefix, dsf) {
  const browser = await launch();
  const { context, page, errors } = await openPage(browser, width, height, {
    dsf,
    reducedMotion: 'reduce',
    settle: 2500,
  });
  const items = await page.evaluate(() => {
    const wraps = [...document.querySelectorAll('.z3d')];
    return wraps.map((w, i) => ({ i, model: w.dataset.model }));
  });
  for (const it of items) {
    const y = await page.evaluate((i) => {
      const w = document.querySelectorAll('.z3d')[i];
      const r = w.getBoundingClientRect();
      return Math.max(0, r.top + scrollY - innerHeight * 0.3);
    }, it.i);
    await page.evaluate((yy) => scrollTo(0, yy), y);
    await page.waitForTimeout(500);
    const loc = page.locator('.z3d').nth(it.i);
    const box = await loc.boundingBox();
    if (!box) {
      console.log('no box', width, it.i);
      continue;
    }
    await loc.screenshot({
      path: path.join(outDir, `${prefix}-${width}-${it.model.includes('wii') ? 'wii' : '3ds'}-dsf${dsf}.png`),
      type: 'png',
    });
  }
  const extra = await page.evaluate(() => ({
    ratios: window.__mimi3d?.map((i) => i.renderer.getPixelRatio()),
    canvas: [...document.querySelectorAll('.z3d canvas')].map((c) => ({ w: c.width, h: c.height })),
  }));
  console.log('3d shots', width, dsf, extra, errors);
  await context.close();
  await browser.close();
}

async function geom(width, height, outFile) {
  const browser = await launch();
  const { context, page, errors } = await openPage(browser, width, height, { settle: 1500 });
  const data = await page.evaluate(() => {
    const out = {};
    out.pageHeight = document.documentElement.scrollHeight;
    out.scrollWidth = document.documentElement.scrollWidth;
    const take = (sel) =>
      [...document.querySelectorAll(sel)].map((el) => {
        const r = el.getBoundingClientRect();
        return {
          x: +(r.left + scrollX).toFixed(2),
          y: +(r.top + scrollY).toFixed(2),
          w: +r.width.toFixed(2),
          h: +r.height.toFixed(2),
        };
      });
    out.sel = {};
    const sels = [
      '.zsec',
      '.zsec-content',
      '.zwin-title',
      '.zpic',
      '.z3d',
      '.zband-svg',
      '.model-stage',
      '.model-shadow',
      '.model-hint',
      '.z-posts',
      '.z-pillars',
      '.zband',
    ];
    for (const s of sels) out.sel[s] = take(s);
    out.bands = [...document.querySelectorAll('.zband-svg')].map((svg) => {
      const tp = svg.querySelector('textPath');
      return {
        display: getComputedStyle(svg).display,
        textLen: tp.textContent.trim().length,
        startOffset: tp.getAttribute('startOffset'),
      };
    });
    return out;
  });
  data.errors = errors;
  if (outFile) fs.writeFileSync(outFile, JSON.stringify(data, null, 2));
  console.log('geom', width, 'saved', outFile || '', 'errors', errors);
  await context.close();
  await browser.close();
}

async function smooth(width, height, runs = 10, interval = 300) {
  const browser = await launch();
  const { context, page, errors } = await openPage(browser, width, height, { settle: 3500 });
  // scroll so the 3ds floating 3D is visible
  await page.evaluate(() => {
    const w = document.querySelector('.z3d--3ds');
    const r = w.getBoundingClientRect();
    scrollTo(0, Math.max(0, r.top + scrollY - innerHeight * 0.3));
  });
  await page.waitForTimeout(800);
  const samples = [];
  for (let i = 0; i < runs; i++) {
    const s = await page.evaluate(() => {
      const item = window.__mimi3d?.[1];
      return {
        t: performance.now(),
        rotY: item?.group.rotation.y ?? null,
        draws: item?.draws ?? null,
      };
    });
    samples.push(s);
    if (i < runs - 1) await sleep(interval);
  }
  const base = samples[0]?.rotY ?? 0;
  const degrees = samples.map((s) => (s.rotY === null ? null : +((s.rotY - base) * 180 / Math.PI).toFixed(3)));
  let maxSecondDiff = 0;
  for (let i = 2; i < degrees.length; i++) {
    maxSecondDiff = Math.max(maxSecondDiff, Math.abs(degrees[i] - 2 * degrees[i - 1] + degrees[i - 2]));
  }
  const drawDelta = (samples[samples.length - 1]?.draws ?? 0) - (samples[0]?.draws ?? 0);
  const elapsed = (samples[samples.length - 1].t - samples[0].t) / 1000;
  const result = {
    width,
    height,
    interval,
    degrees,
    maxSecondDiff: +maxSecondDiff.toFixed(3),
    drawDelta,
    fps: +(drawDelta / elapsed).toFixed(1),
    errors,
  };
  console.log('smooth', JSON.stringify(result));
  await context.close();
  await browser.close();
}

if (mode === 'perf') {
  const browser = await launch();
  const scroll = await measureScroll(browser, 2560, 1300, 3);
  const offscreen = await measureStatic(browser, 2560, 1300, 600, 4000, 3);
  const visible = await measureStatic(browser, 2560, 1300, 2100, 4000, 3);
  const stopped = await measureBandsStopped(browser);
  await browser.close();
  const out = { scroll, offscreen, visible, stopped };
  if (outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'perf.json'), JSON.stringify(out, null, 2));
  }
  console.log(JSON.stringify(out, null, 2));
} else if (mode === 'bands') {
  fs.mkdirSync(outDir, { recursive: true });
  for (const [w, h] of [
    [1440, 900],
    [1920, 1080],
    [2560, 1300],
    [390, 844],
  ]) {
    await bands(w, h, args[2] || 'band');
  }
} else if (mode === '3d') {
  fs.mkdirSync(outDir, { recursive: true });
  for (const [w, h] of [
    [1440, 900],
    [2560, 1300],
  ]) {
    await shots3d(w, h, args[2] || '3d', 1);
    await shots3d(w, h, args[2] || '3d', 2);
  }
} else if (mode === 'geom') {
  fs.mkdirSync(outDir, { recursive: true });
  for (const [w, h] of [
    [1440, 900],
    [1000, 900],
    [761, 900],
    [390, 844],
    [1920, 1080],
    [2560, 1300],
  ]) {
    await geom(w, h, path.join(outDir, `geom-${w}.json`));
  }
} else if (mode === 'smooth') {
  await smooth(2560, 1300, 10, 300);
}
