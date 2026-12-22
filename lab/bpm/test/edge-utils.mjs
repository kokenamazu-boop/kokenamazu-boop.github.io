// Edge (ヘッドレス) と CDP の小さな共通部品。ポート 8950 は使わない。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';

export function findEdge() {
  const candidates = [
    process.env.EDGE_PATH,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  ].filter(Boolean);
  for (const c of candidates) if (fs.existsSync(c)) return c;
  throw new Error('msedge.exe not found (set EDGE_PATH)');
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
  });
}

export async function freePortNot8950() {
  for (;;) {
    const p = await freePort();
    if (p !== 8950) return p;
  }
}

export function killTree(child) {
  try {
    if (!child || !child.pid) return;
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      child.kill('SIGKILL');
    }
  } catch { /* ignore */ }
}

export function startHttpServer(handler) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      try {
        await handler(req, res);
      } catch (err) {
        try {
          if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end(String(err && err.stack ? err.stack : err));
        } catch { /* ignore */ }
      }
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

export async function waitFor(fn, timeoutMs, stepMs = 100) {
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
  throw new Error(`timeout: ${lastErr ? (lastErr.message || lastErr) : 'no result'}`);
}

export const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
};

export async function launchEdge({ width = 1440, height = 900, mobile = false } = {}) {
  const edge = findEdge();
  const debugPort = await freePortNot8950();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bpm-lab-edge-'));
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
    await waitFor(async () => (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).ok, 20000);
    const target = await (await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: 'PUT' })).json();
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = () => reject(new Error('webSocket error'));
    });
    let nextId = 1;
    const pending = new Map();
    ws.onmessage = (ev) => {
      const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data));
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
        requests.push({
          url: msg.params.request.url,
          method: msg.params.request.method,
          headers: msg.params.request.headers || {},
        });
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
      if (r.exceptionDetails) {
        const d = r.exceptionDetails;
        throw new Error(d.text + ': ' + (d.exception && d.exception.description || ''));
      }
      return r.result ? r.result.value : undefined;
    };
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Log.enable');
    await send('Network.enable');
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
    const navigate = async (url) => {
      await send('Page.navigate', { url });
    };
    const reload = async () => {
      await send('Page.reload', { ignoreCache: true });
    };
    const close = async () => {
      try { if (ws) ws.close(); } catch { /* ignore */ }
      killTree(child);
      await new Promise((r) => setTimeout(r, 500));
      try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch { /* ignore */ }
    };
    return {
      edge, debugPort, userDataDir, send, evaluate, navigate, reload, close,
      exceptions, consoleErrors, requests, failedRequests,
    };
  } catch (err) {
    try { if (ws) ws.close(); } catch { /* ignore */ }
    killTree(child);
    await new Promise((r) => setTimeout(r, 300));
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch { /* ignore */ }
    throw err;
  }
}
