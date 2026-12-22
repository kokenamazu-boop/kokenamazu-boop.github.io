// ffmpeg で 48kHz にした WAV と、Edge の decodeAudioData で 48kHz にした音の
// 頭の位置が何サンプル違うかを測る。
// 使い方: node lab/bpm/test/decode-diff.mjs <tune1.mp3..tune8.mp3 と tune1.wav..tune8.wav のあるフォルダ> [JSON 出力]
// 自分で起動した HTTP サーバーと Edge は最後に止める。ポート 8950 は使わない。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { repoRoot, fmt } from './audio-utils.mjs';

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
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

const PAGE_JS = `(async () => {
function parseWavFloat32(buffer) {
  const view = new DataView(buffer);
  const text = (offset, len) => String.fromCharCode(...new Uint8Array(buffer, offset, len));
  if (text(0, 4) !== 'RIFF' || text(8, 4) !== 'WAVE') throw new Error('not RIFF/WAVE');
  let pos = 12, format = 0, channels = 0, sampleRate = 0, bits = 0, dataOffset = -1, dataSize = 0;
  while (pos + 8 <= view.byteLength) {
    const id = text(pos, 4);
    const size = view.getUint32(pos + 4, true);
    const body = pos + 8;
    if (id === 'fmt ') {
      format = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      bits = view.getUint16(body + 14, true);
      if (format === 0xfffe && size >= 40) format = view.getUint16(body + 24, true);
    } else if (id === 'data') {
      dataOffset = body;
      dataSize = Math.min(size, view.byteLength - body);
      break;
    }
    pos = body + size + (size & 1);
  }
  if (dataOffset < 0 || format !== 3 || bits !== 32) throw new Error('unsupported WAV');
  const frames = Math.floor(dataSize / (4 * channels));
  const samples = new Float32Array(frames);
  for (let i = 0; i < frames; ++i) {
    let s = 0;
    for (let c = 0; c < channels; ++c) s += view.getFloat32(dataOffset + (i * channels + c) * 4, true);
    samples[i] = s / channels;
  }
  return { samples, sampleRate };
}

function envelopeAt1ms(x, nMs) {
  const out = new Float32Array(nMs);
  for (let i = 0; i < nMs; ++i) {
    const a = i * 48, b = Math.min(x.length, a + 48);
    let s = 0, c = 0;
    for (let j = a; j < b; ++j) { const v = x[j]; s += v * v; c++; }
    out[i] = Math.sqrt(c ? s / c : 0);
  }
  return out;
}

function coarseLagMs(x, y, maxMs) {
  const nMs = Math.min(10000, Math.floor(Math.min(x.length, y.length) / 48));
  const ex = envelopeAt1ms(x, nMs);
  const ey = envelopeAt1ms(y, nMs);
  let best = 0, bestVal = -Infinity;
  for (let lag = -maxMs; lag <= maxMs; ++lag) {
    let s = 0, cnt = 0;
    const a = Math.max(0, -lag), b = Math.min(nMs, nMs - lag);
    for (let i = a; i < b; i++) { s += (ex[i] - 0.05) * (ey[i + lag] - 0.05); cnt++; }
    const val = cnt ? s / cnt : -Infinity;
    if (val > bestVal) { bestVal = val; best = lag; }
  }
  return best;
}

function downsample4(x) {
  const n = Math.floor(x.length / 4);
  const out = new Float32Array(n);
  for (let i = 0; i < n; ++i) {
    const b = i * 4;
    out[i] = (x[b] + x[b + 1] + x[b + 2] + x[b + 3]) * 0.25;
  }
  return out;
}

function bestLag(x, y, lag0, radius, step, lengthLimit) {
  const start = Math.floor(1.0 * 48000 / step);
  const maxN = Math.min(lengthLimit, x.length - start, y.length - start - radius - Math.abs(lag0));
  let bestLag = lag0, bestVal = -Infinity;
  for (let lag = lag0 - radius; lag <= lag0 + radius; ++lag) {
    let s = 0;
    for (let i = 0; i < maxN; i += 1) {
      const yv = y[start + i + lag];
      if (yv === undefined) break;
      s += x[start + i] * yv;
    }
    if (s > bestVal) { bestVal = s; bestLag = lag; }
  }
  return { lag: bestLag, value: bestVal };
}

async function measureOne(n) {
  const wavBuf = await (await fetch('/files/tune' + n + '.wav')).arrayBuffer();
  const mp3Buf = await (await fetch('/files/tune' + n + '.mp3')).arrayBuffer();
  const ff = parseWavFloat32(wavBuf);
  if (ff.sampleRate !== 48000) throw new Error('ffmpeg WAV is not 48000');
  const ctx = new OfflineAudioContext(1, 1, 48000);
  const decoded = await ctx.decodeAudioData(mp3Buf);
  if (decoded.sampleRate !== 48000) throw new Error('Edge decode is not 48000: ' + decoded.sampleRate);
  const fx = ff.samples;
  const ey = new Float32Array(decoded.length);
  for (let c = 0; c < decoded.numberOfChannels; ++c) {
    const ch = decoded.getChannelData(c);
    for (let i = 0; i < ch.length; ++i) ey[i] += ch[i] / decoded.numberOfChannels;
  }
  const cMs = coarseLagMs(fx, ey, 200);
  const fx4 = downsample4(fx);
  const ey4 = downsample4(ey);
  const coarse4 = Math.round(cMs * 12);
  const mid = bestLag(fx4, ey4, coarse4, 240, 4, Math.min(48000 * 4, fx4.length));
  const fine = bestLag(fx, ey, mid.lag * 4, 30, 1, Math.min(48000 * 2, fx.length));
  return {
    label: '調' + n,
    edgeMinusFfmpegSamples: fine.lag,
    edgeMinusFfmpegMs: fine.lag / 48,
    coarseMs: cMs,
    ffmpegSamples: fx.length,
    edgeSamples: ey.length,
    edgeChannels: decoded.numberOfChannels,
    edgeSampleRate: decoded.sampleRate,
  };
}

try {
  const out = [];
  for (let n = 1; n <= 8; ++n) out.push(await measureOne(n));
  window.__result = out;
} catch (err) {
  window.__error = String(err && err.stack ? err.stack : err);
}
})();`;

function startServer(dir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      try {
        const urlPath = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
        if (urlPath === '/decode.html') {
          const html = `<!doctype html><meta charset="utf-8"><title>bpm decode diff</title>
<script>window.__result=null;window.__error=null;\n${PAGE_JS}</script>`;
          res.writeHead(200, { 'Content-Type': MIME['.html'] });
          res.end(html);
          return;
        }
        let file = null;
        if (urlPath.startsWith('/files/')) {
          const name = path.basename(urlPath.slice(7));
          if (/^tune[1-8]\.(mp3|wav)$/.test(name)) file = path.join(dir, name);
        } else if (urlPath.startsWith('/lab/bpm/')) {
          file = path.join(repoRoot, urlPath.slice(1));
        }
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

async function run(dir) {
  const edge = findEdge();
  const server = await startServer(dir);
  const httpPort = server.address().port;
  const debugPort = await freePortNot8950();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bpm-lab-decode-'));
  const pageUrl = `http://127.0.0.1:${httpPort}/decode.html`;
  const child = spawn(edge, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run',
    '--no-default-browser-check', '--disable-extensions',
    '--remote-debugging-port=' + debugPort,
    '--user-data-dir=' + userDataDir,
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  let ws = null;
  try {
    await waitFor(async () => (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).ok, 15000);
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
    return await waitFor(async () => {
      const r = await send('Runtime.evaluate', {
        expression: 'JSON.stringify({ result: window.__result, error: window.__error })',
        returnByValue: true,
      });
      if (!r.result || !r.result.value) return null;
      const v = JSON.parse(r.result.value);
      if (v.error) throw new Error('page error: ' + v.error);
      return v.result || null;
    }, 180000, 200);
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
  const dir = process.argv[2];
  if (!dir) throw new Error('usage: node lab/bpm/test/decode-diff.mjs <numbered mp3/wav dir> [json out]');
  const rows = await run(path.resolve(dir));
  for (const r of rows) {
    console.log(`${r.label}: Edge - ffmpeg = ${r.edgeMinusFfmpegSamples} サンプル (${fmt(r.edgeMinusFfmpegMs, 3)} ms, 48kHz), ffmpeg ${r.ffmpegSamples} / Edge ${r.edgeSamples} サンプル`);
  }
  if (process.argv[3]) {
    fs.mkdirSync(path.dirname(path.resolve(process.argv[3])), { recursive: true });
    fs.writeFileSync(path.resolve(process.argv[3]), JSON.stringify({ rows }, null, 2) + '\n');
  }
}
