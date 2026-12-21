// SPDX-License-Identifier: AGPL-3.0-only
// 10 秒音声の平らにする処理の時間を Node と Edge (Web Worker) で測る。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { inDir, outDir, repoRoot, voiceLabDir, readWav, fmt } from './audio-utils.mjs';
import { analyze, analyzeFlatten } from '../dsp/pitch.js';
import { flatten } from '../dsp/flatten.js';
import { ensureLong10s } from './timing.mjs';

function pipeline(wav) {
  const flat = analyzeFlatten(wav.samples, wav.samples.length, wav.sampleRate, { raiseCorrections: false });
  const type = flat.inputType;
  const analysis = analyze(wav.samples, wav.samples.length, wav.sampleRate, type, { raiseCorrections: false });
  const note = flat.medianNote > 0 ? Math.round(flat.medianNote) : 60;
  const result = flatten(wav.samples, wav.sampleRate, analysis, { note, strength: 1.0 });
  return { flat, type, analysis, note, result };
}

export function timeNodeFlatten() {
  ensureLong10s();
  const wav = readWav(path.join(inDir, 'long10s.wav'));
  const med = (v) => v.slice().sort((a, b) => a - b)[Math.floor(v.length / 2)];
  pipeline(wav);
  const totalRuns = [], flattenRuns = [];
  let last = null;
  for (let r = 0; r < 3; ++r) {
    const t0 = performance.now();
    last = pipeline(wav);
    totalRuns.push(performance.now() - t0);
  }
  for (let r = 0; r < 3; ++r) {
    const t0 = performance.now();
    flatten(wav.samples, wav.sampleRate, last.analysis, { note: last.note, strength: 1.0 });
    flattenRuns.push(performance.now() - t0);
  }
  return {
    platform: 'Node',
    node: process.version,
    sampleRate: wav.sampleRate,
    samples: wav.samples.length,
    seconds: wav.samples.length / wav.sampleRate,
    inputType: last.type,
    note: last.note,
    totalMs: med(totalRuns),
    totalRuns,
    flattenMs: med(flattenRuns),
    flattenRuns,
  };
}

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

const MIME = { '.js': 'text/javascript; charset=utf-8', '.html': 'text/html; charset=utf-8', '.wav': 'audio/wav' };

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      try {
        const urlPath = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
        if (urlPath === '/flatten-timing.html') {
          const html = `<!doctype html><meta charset="utf-8"><title>voice-lab flatten timing</title>
<script>
window.__result = null; window.__error = null;
const w = new Worker('/lab/voice/test/flatten-edge-worker.js', { type: 'module' });
w.onmessage = (e) => {
  if (e.data && e.data.ok) window.__result = e.data.result;
  else window.__error = e.data ? e.data.error : 'unknown worker error';
};
w.onerror = (e) => { window.__error = e.message || String(e); };
w.postMessage({ wavUrl: '/in/long10s.wav' });
</script>`;
          res.writeHead(200, { 'Content-Type': MIME['.html'] });
          res.end(html);
          return;
        }
        let file = null;
        if (urlPath.startsWith('/lab/voice/')) file = path.join(repoRoot, urlPath.slice(1));
        else if (urlPath.startsWith('/in/')) file = path.join(voiceLabDir, 'in', urlPath.slice(4));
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

export async function timeEdgeFlatten() {
  ensureLong10s();
  const edge = findEdge();
  const server = await startServer();
  const httpPort = server.address().port;
  const debugPort = await freePortNot8950();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-lab-flatten-edge-'));
  const pageUrl = `http://127.0.0.1:${httpPort}/flatten-timing.html`;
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
    const data = await waitFor(async () => {
      const r = await send('Runtime.evaluate', {
        expression: 'JSON.stringify({ result: window.__result, error: window.__error })',
        returnByValue: true,
      });
      if (!r.result || !r.result.value) return null;
      const v = JSON.parse(r.result.value);
      if (v.error) throw new Error('worker error: ' + v.error);
      return v.result || null;
    }, 180000, 200);
    data.browser = 'Microsoft Edge';
    return data;
  } finally {
    try { if (ws) ws.close(); } catch {}
    try {
      if (process.platform === 'win32') {
        spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      } else {
        child.kill('SIGKILL');
      }
    } catch {}
    try { server.close(); } catch {}
    await new Promise((r) => setTimeout(r, 500));
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const nodeRes = timeNodeFlatten();
  const edgeRes = await timeEdgeFlatten();
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'flatten_timing.json'), JSON.stringify({ node: nodeRes, edge: edgeRes }, null, 2) + '\n');
  for (const r of [nodeRes, edgeRes]) {
    console.log(`${r.platform}: flatten ${fmt(r.flattenMs, 1)} ms (${r.flattenRuns.map((v) => fmt(v, 1)).join(' / ')}), 検出+平ら ${fmt(r.totalMs, 1)} ms (${r.totalRuns.map((v) => fmt(v, 1)).join(' / ')}), ${r.seconds.toFixed(2)} 秒 ${r.sampleRate} Hz`);
  }
}
