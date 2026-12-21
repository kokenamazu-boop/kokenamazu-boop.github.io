// SPDX-License-Identifier: AGPL-3.0-only
// 聴き比べのページを Edge (ヘッドレス) で開き、再生・停止・ファイルを落とす
// 動きと、1440px / 390px の見た目 (はみ出し・重なり・ページ例外) を確かめる。
// 自分が起動した HTTP サーバーと Edge は最後に止める。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { repoRoot, voiceLabDir, fmt } from './audio-utils.mjs';

const listenDir = path.join(voiceLabDir, 'listen');
const reportDir = path.join(repoRoot, 'report', 'voice-lab-3');

function findEdge() {
  const candidates = [
    process.env.EDGE_PATH,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  ].filter(Boolean);
  for (const c of candidates) if (fs.existsSync(c)) return c;
  throw new Error('msedge.exe not found (set EDGE_PATH)');
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
  });
}
async function freePortNot8950() {
  for (;;) {
    const p = await freePort();
    if (p !== 8950) return p;
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.wav': 'audio/wav',
  '.json': 'application/json; charset=utf-8',
};

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      try {
        const urlPath = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
        let rel = urlPath === '/' ? '/index.html' : urlPath;
        const file = path.normalize(path.join(listenDir, rel));
        if (!file.startsWith(listenDir)) { res.writeHead(403); res.end('forbidden'); return; }
        if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
          res.writeHead(404); res.end('not found'); return;
        }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
        fs.createReadStream(file).pipe(res);
      } catch (err) {
        res.writeHead(500); res.end(String(err));
      }
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function waitFor(fn, timeoutMs, stepMs = 100) {
  const start = Date.now();
  let lastErr = null;
  while (Date.now() - start < timeoutMs) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, stepMs));
  }
  throw new Error(`timeout: ${lastErr || 'no result'}`);
}

function killTree(child) {
  try {
    if (!child || !child.pid) return;
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      child.kill('SIGKILL');
    }
  } catch { /* ignore */ }
}

const layoutCheckExpr = `(() => {
  const issues = [];
  const vw = window.innerWidth;
  const docW = document.documentElement.scrollWidth;
  if (docW > vw + 1) issues.push('document scrollWidth ' + docW + ' > viewport ' + vw);
  const all = document.querySelectorAll('body *');
  for (const el of all) {
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') continue;
    if (el.closest('[hidden]')) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (r.right > vw + 0.6 || r.left < -0.6) {
      issues.push(el.tagName + '.' + String(el.className || '') + ' out of viewport: left=' + r.left.toFixed(1) + ' right=' + r.right.toFixed(1));
    }
  }
  document.querySelectorAll('.asset-metrics').forEach((el) => {
    if (el.scrollWidth > el.clientWidth + 1) {
      issues.push('metrics clipped: ' + el.textContent.slice(0, 34) + ' scroll=' + el.scrollWidth + ' client=' + el.clientWidth);
    }
  });
  document.querySelectorAll('.asset-row').forEach((row) => {
    const btn = row.querySelector(':scope > .btn');
    const main = row.querySelector(':scope > .asset-main');
    if (btn && main) {
      const a = btn.getBoundingClientRect(), b = main.getBoundingClientRect();
      if (a.right > b.left + 0.5) issues.push('button/main overlap: ' + row.textContent.slice(0, 30));
    }
  });
  const grid = document.querySelector('.compare-grid');
  if (grid) {
    const cols = Array.from(grid.children).map((c) => c.getBoundingClientRect());
    for (let i = 0; i < cols.length; ++i) for (let j = i + 1; j < cols.length; ++j) {
      if (cols[i].right > cols[j].left + 0.5 && cols[i].bottom > cols[j].top + 0.5 && cols[i].top < cols[j].bottom - 0.5) {
        issues.push('compare columns overlap');
      }
    }
  }
  const ear = Array.from(document.querySelectorAll('.ear-card')).map((c) => c.getBoundingClientRect());
  for (let i = 0; i < ear.length; ++i) for (let j = i + 1; j < ear.length; ++j) {
    if (ear[i].right > ear[j].left + 0.5 && ear[i].bottom > ear[j].top + 0.5 && ear[i].top < ear[j].bottom - 0.5) {
      issues.push('ear cards overlap');
    }
  }
  const canvases = Array.from(document.querySelectorAll('canvas.wave')).filter((c) => !c.closest('[hidden]'));
  let emptyCanvas = 0;
  for (const c of canvases) {
    if (!c.width || !c.height) { emptyCanvas++; continue; }
    const ctx = c.getContext('2d');
    const data = ctx.getImageData(0, 0, c.width, c.height).data;
    let painted = 0;
    for (let i = 3; i < data.length; i += 4 * 17) if (data[i] > 0) painted++;
    if (painted === 0) emptyCanvas++;
  }
  if (emptyCanvas) issues.push('empty canvases: ' + emptyCanvas);
  return { viewportWidth: vw, documentWidth: docW, documentHeight: document.documentElement.scrollHeight, canvases: canvases.length, issues };
})()`;

export async function verifyListen() {
  if (!fs.existsSync(path.join(listenDir, 'index.html'))) {
    throw new Error('listen/index.html がありません。先に build-listen.mjs を実行してください。');
  }
  fs.mkdirSync(reportDir, { recursive: true });
  const edge = findEdge();
  const server = await startServer();
  const httpPort = server.address().port;
  const debugPort = await freePortNot8950();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-lab-listen-edge-'));
  const pageUrl = `http://127.0.0.1:${httpPort}/index.html`;
  const args = [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run',
    '--no-default-browser-check', '--disable-extensions', '--mute-audio',
    '--autoplay-policy=no-user-gesture-required',
    '--remote-debugging-port=' + debugPort,
    '--user-data-dir=' + userDataDir,
    'about:blank',
  ];
  const child = spawn(edge, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  let ws = null;
  const exceptions = [];
  const consoleErrors = [];
  const requests = [];
  const failedRequests = [];
  try {
    await waitFor(async () => (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).ok, 15000);
    const target = await (await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: 'PUT' })).json();
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = () => reject(new Error('webSocket error'));
    });
    let nextId = 1;
    const pending = new Map();
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
        return;
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        exceptions.push(d.exception && d.exception.description ? d.exception.description : (d.text || 'exception'));
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        consoleErrors.push(msg.params.args.map((a) => a.value || a.description || '').join(' '));
      } else if (msg.method === 'Network.requestWillBeSent') {
        requests.push(msg.params.request.url);
      } else if (msg.method === 'Network.loadingFailed') {
        failedRequests.push(msg.params.errorText || 'loadingFailed');
      }
    };
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async (expression, awaitPromise = true) => {
      const r = await send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ': ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || ''));
      return r.result ? r.result.value : undefined;
    };
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Log.enable');
    await send('Network.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: pageUrl });
    await waitFor(async () => evaluate('document.readyState === "complete" && !!window.__voiceLab && window.__voiceLab.state().materials === 7'), 30000, 100);
    await waitFor(async () => evaluate('Array.from(document.querySelectorAll("canvas.wave")).every((c) => c.width > 0 && c.height > 0)'), 10000, 100);
    await new Promise((r) => setTimeout(r, 500));

    const layout1440 = JSON.parse(JSON.stringify(await evaluate(layoutCheckExpr)));
    // 1440px の写真 (ページ全体)
    const metrics1440 = await send('Page.getLayoutMetrics');
    const content1440 = metrics1440.cssContentSize || metrics1440.contentSize;
    const shot1440 = await send('Page.captureScreenshot', {
      format: 'png', captureBeyondViewport: true, fromSurface: true,
      clip: { x: 0, y: 0, width: Math.ceil(content1440.width), height: Math.ceil(content1440.height), scale: 1 },
    });
    fs.writeFileSync(path.join(reportDir, 'listen-1440.png'), Buffer.from(shot1440.data, 'base64'));

    // 再生・停止・耳で確かめるボタン
    const interactions = {};
    const waitState = (expr, timeout = 10000) => waitFor(async () => {
      const s = await evaluate('JSON.stringify(window.__voiceLab.state())');
      const st = JSON.parse(s);
      return expr(st) ? st : null;
    }, timeout, 80);
    await evaluate('document.querySelector(".material .asset-row .play-btn").click()');
    interactions.firstPlay = await waitState((s) => s.playing && s.playing.includes('real1_original'));
    await evaluate('document.querySelector(\'.material[data-id="real2"] .asset-row .play-btn\').click()');
    interactions.secondPlay = await waitState((s) => s.playing && s.playing.includes('real2_original'));
    interactions.firstButtonTextAfterSecond = await evaluate('document.querySelector(".material .asset-row .play-btn").textContent');
    interactions.secondButtonText = await evaluate('document.querySelector(\'.material[data-id="real2"] .asset-row .play-btn\').textContent');
    await evaluate('document.querySelector(\'.material[data-id="real2"] .asset-row .play-btn\').click()');
    interactions.stopped = await waitState((s) => s.playing === null);
    await evaluate('document.querySelector(\'.material[data-id="real3"] .asset-row .play-btn\').click()');
    interactions.thirdPlay = await waitState((s) => s.playing && s.playing.includes('real3_original'));
    await evaluate('document.getElementById("stop-all").click()');
    interactions.stopAll = await waitState((s) => s.playing === null);

    // 耳で確かめてほしい所 (3 か所)
    interactions.earSpots = [];
    for (const spot of ['real2', 'real7', 'real5']) {
      await evaluate(`document.querySelector('.ear-card[data-spot="${spot}"] .ear-btn').click()`);
      const st = await waitState((s) => s.playing && s.playing.includes(spot + '_flat100'));
      const playing = st.playing;
      const offset = st.playingOffset;
      await evaluate(`document.querySelector('.ear-card[data-spot="${spot}"] .ear-btn').click()`);
      const after = await waitState((s) => s.playing === null);
      interactions.earSpots.push({ spot, playing, offset, stoppedAfterSecondClick: after.playing === null });
    }

    // 390px の見た目
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await new Promise((r) => setTimeout(r, 500));
    const layout390 = JSON.parse(JSON.stringify(await evaluate(layoutCheckExpr)));
    const metrics390 = await send('Page.getLayoutMetrics');
    const content390 = metrics390.cssContentSize || metrics390.contentSize;
    const shot390 = await send('Page.captureScreenshot', {
      format: 'png', captureBeyondViewport: true, fromSurface: true,
      clip: { x: 0, y: 0, width: Math.ceil(content390.width), height: Math.ceil(content390.height), scale: 1 },
    });
    fs.writeFileSync(path.join(reportDir, 'listen-390.png'), Buffer.from(shot390.data, 'base64'));
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await new Promise((r) => setTimeout(r, 400));

    // 手元のファイルを落とす
    await evaluate(`(async () => {
      const res = await fetch('audio/real1_original.wav');
      const ab = await res.arrayBuffer();
      const file = new File([ab], 'test-drop.wav', { type: 'audio/wav' });
      const dt = new DataTransfer();
      dt.items.add(file);
      const dz = document.getElementById('drop-zone');
      dz.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      dz.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
      return true;
    })()`);
    const customState = await waitState((s) => s.customLoaded && s.customFlattenReady && s.customFreezeReady, 120000);
    interactions.customLoaded = customState;
    interactions.customCanvasPainted = await evaluate(`(() => {
      const c = document.getElementById('custom-canvas');
      if (!c.width || !c.height) return false;
      const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      for (let i = 3; i < data.length; i += 4 * 17) if (data[i] > 0) return true;
      return false;
    })()`);
    interactions.customStatus = await evaluate('document.getElementById("custom-status").textContent');
    interactions.customRows = JSON.parse(await evaluate(`JSON.stringify({
      original: document.querySelector('#custom-original-row .asset-label')?.textContent || '',
      flatten: document.querySelector('#custom-flatten-row .asset-label')?.textContent || '',
      flattenMetrics: document.querySelector('#custom-flatten-row .asset-metrics')?.textContent || '',
      freeze: document.querySelector('#custom-freeze-row .asset-label')?.textContent || '',
      freezeMetrics: document.querySelector('#custom-freeze-row .asset-metrics')?.textContent || '',
      meta: document.getElementById('custom-meta').textContent
    })`));

    // 手元の結果を再生・停止
    await evaluate('document.querySelector("#custom-original-row .play-btn").click()');
    interactions.customOriginalPlay = await waitState((s) => s.playing === 'custom-original');
    await evaluate('document.querySelector("#custom-original-row .play-btn").click()');
    await waitState((s) => s.playing === null);
    await evaluate('document.querySelector("#custom-flatten-row .play-btn").click()');
    interactions.customFlattenPlay = await waitState((s) => s.playing === 'custom-flatten');
    await evaluate('document.querySelector("#custom-flatten-row .play-btn").click()');
    await waitState((s) => s.playing === null);
    await evaluate('document.querySelector("#custom-freeze-row .play-btn").click()');
    interactions.customFreezePlay = await waitState((s) => s.playing === 'custom-freeze');
    await evaluate('document.getElementById("stop-all").click()');
    await waitState((s) => s.playing === null);

    // 設定の切り替え (VST) と強さ・フリーズの長さ
    await evaluate('(() => { const s = document.getElementById("custom-setting"); s.value = "vst"; s.dispatchEvent(new Event("change", { bubbles: true })); return true; })()');
    await waitFor(async () => evaluate('(() => { const b = document.querySelector("#custom-flatten-row .play-btn"); const l = document.querySelector("#custom-flatten-row .asset-label"); return !!(b && l && l.textContent.includes("VST の設定")); })()'), 120000, 200);
    interactions.vstFlattenLabel = await evaluate('document.querySelector("#custom-flatten-row .asset-label").textContent');
    await evaluate('(() => { const s = document.getElementById("custom-strength"); s.value = "50"; s.dispatchEvent(new Event("input", { bubbles: true })); return true; })()');
    await waitFor(async () => evaluate('(() => { const b = document.querySelector("#custom-flatten-row .play-btn"); const l = document.querySelector("#custom-flatten-row .asset-label"); return !!(b && l && l.textContent.includes("強さ 50%")); })()'), 120000, 200);
    interactions.strength50Label = await evaluate('document.querySelector("#custom-flatten-row .asset-label").textContent');
    await evaluate('(() => { const s = document.getElementById("custom-note"); s.value = "60"; s.dispatchEvent(new Event("change", { bubbles: true })); return true; })()');
    await waitFor(async () => evaluate('(() => { const b = document.querySelector("#custom-flatten-row .play-btn"); const l = document.querySelector("#custom-flatten-row .asset-label"); return !!(b && l && l.textContent.includes("C4 (60)")); })()'), 120000, 200);
    interactions.note60Label = await evaluate('document.querySelector("#custom-flatten-row .asset-label").textContent');
    await evaluate('(() => { const s = document.getElementById("custom-seconds"); s.value = "1"; s.dispatchEvent(new Event("change", { bubbles: true })); return true; })()');
    await waitFor(async () => evaluate('(() => { const b = document.querySelector("#custom-freeze-row .play-btn"); const l = document.querySelector("#custom-freeze-row .asset-label"); return !!(b && l && l.textContent.includes("長さ 1.00 秒")); })()'), 120000, 200);
    interactions.seconds1Label = await evaluate('document.querySelector("#custom-freeze-row .asset-label").textContent');
    await evaluate('(() => { const s = document.getElementById("custom-position"); s.value = "0.5"; s.dispatchEvent(new Event("input", { bubbles: true })); return true; })()');
    await waitFor(async () => evaluate('(() => { const b = document.querySelector("#custom-freeze-row .play-btn"); const l = document.querySelector("#custom-freeze-row .asset-label"); return !!(b && l && l.textContent.includes("位置 0.500 秒")); })()'), 120000, 200);
    interactions.position05Label = await evaluate('document.querySelector("#custom-freeze-row .asset-label").textContent');

    const externalRequests = requests.filter((u) => !u.startsWith(`http://127.0.0.1:${httpPort}/`) && !u.startsWith('data:') && !u.startsWith('blob:'));
    const result = {
      pageUrl: pageUrl.replace(String(httpPort), '<port>'),
      browser: 'Microsoft Edge (headless)',
      layout1440,
      layout390,
      interactions,
      exceptions,
      consoleErrors,
      failedRequests,
      requestCount: requests.length,
      externalRequests,
    };
    fs.writeFileSync(path.join(reportDir, 'verify.json'), JSON.stringify(result, null, 2) + '\n');
    return result;
  } finally {
    try { if (ws) ws.close(); } catch { /* ignore */ }
    killTree(child);
    try { server.close(); } catch { /* ignore */ }
    await new Promise((r) => setTimeout(r, 500));
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const res = await verifyListen();
  console.log('1440px:', JSON.stringify(res.layout1440));
  console.log('390px:', JSON.stringify(res.layout390));
  console.log('interactions:', JSON.stringify(res.interactions, null, 2));
  console.log('exceptions:', res.exceptions.length, res.exceptions);
  console.log('consoleErrors:', res.consoleErrors.length, res.consoleErrors);
  console.log('failedRequests:', res.failedRequests.length, res.failedRequests);
  console.log('externalRequests:', res.externalRequests.length, res.externalRequests);
  const ok = res.layout1440.issues.length === 0 && res.layout390.issues.length === 0
    && res.exceptions.length === 0 && res.consoleErrors.length === 0
    && res.failedRequests.length === 0 && res.externalRequests.length === 0;
  if (!ok) process.exitCode = 1;
}
