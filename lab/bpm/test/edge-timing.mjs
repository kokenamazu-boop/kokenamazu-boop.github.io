// Edge (ヘッドレス) を CDP で動かし、Web Worker の中で 4 分の曲の解析時間を測る。
// 使い方: node lab/bpm/test/edge-timing.mjs [wavファイル]
// 自分で起動した HTTP サーバーと Edge は最後に止める。ポート 8950 は使わない。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { repoRoot, outDir, fmt } from './audio-utils.mjs';
import { ensureFourMinute } from './timing.mjs';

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
  '.js': 'text/javascript; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.wav': 'audio/wav',
};

function startServer(wavFile) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      try {
        const urlPath = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
        if (urlPath === '/timing.html') {
          const html = `<!doctype html><meta charset="utf-8"><title>bpm timing</title>
<script>
window.__result = null; window.__error = null;
const w = new Worker('/lab/bpm/test/edge-worker.js', { type: 'module' });
w.onmessage = (e) => {
  if (e.data && e.data.ok) window.__result = e.data.result;
  else window.__error = e.data ? e.data.error : 'unknown worker error';
};
w.onerror = (e) => { window.__error = e.message || String(e); };
w.postMessage({ wavUrl: '/timing.wav' });
</script>`;
          res.writeHead(200, { 'Content-Type': MIME['.html'] });
          res.end(html);
          return;
        }
        if (urlPath === '/timing.wav') {
          res.writeHead(200, { 'Content-Type': MIME['.wav'], 'Content-Length': fs.statSync(wavFile).size });
          fs.createReadStream(wavFile).pipe(res);
          return;
        }
        let file = null;
        if (urlPath.startsWith('/lab/bpm/')) file = path.join(repoRoot, urlPath.slice(1));
        if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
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

export async function timeEdge(file) {
  const wavFile = file ? path.resolve(file) : ensureFourMinute();
  const edge = findEdge();
  const server = await startServer(wavFile);
  const httpPort = server.address().port;
  const debugPort = await freePortNot8950();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bpm-lab-edge-'));
  const pageUrl = `http://127.0.0.1:${httpPort}/timing.html`;
  const args = [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run',
    '--no-default-browser-check', '--disable-extensions',
    '--remote-debugging-port=' + debugPort,
    '--user-data-dir=' + userDataDir,
    'about:blank',
  ];
  const child = spawn(edge, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  let ws = null;
  try {
    await waitFor(async () => {
      const r = await fetch(`http://127.0.0.1:${debugPort}/json/version`);
      return r.ok;
    }, 15000);
    const target = await (await fetch(
      `http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: 'PUT' })).json();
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
      }
    };
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.navigate', { url: pageUrl });
    const data = await waitFor(async () => {
      const r = await send('Runtime.evaluate', {
        expression: 'JSON.stringify({ result: window.__result, error: window.__error })',
        returnByValue: true,
      });
      if (!r.result || !r.result.value) return null;
      const v = JSON.parse(r.result.value);
      if (v.error) throw new Error('worker error: ' + v.error);
      return v.result || null;
    }, 120000, 200);
    return data;
  } finally {
    try { if (ws) ws.close(); } catch { /* ignore */ }
    try {
      if (process.platform === 'win32') {
        spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      } else {
        child.kill('SIGKILL');
      }
    } catch { /* ignore */ }
    try { server.close(); } catch { /* ignore */ }
    await new Promise((r) => setTimeout(r, 500));
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const file = process.argv[2] ? path.resolve(process.argv[2]) : null;
  const result = await timeEdge(file);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'timing_edge_bpm.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(`Edge Web Worker: analyzeSong ${fmt(result.analyzeMs, 1)} ms (3回中央値), ${result.seconds.toFixed(2)} 秒 ${result.sampleRate} Hz status=${result.status}`);
}
