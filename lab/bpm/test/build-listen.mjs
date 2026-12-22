// BPM と調を聴いて確かめるページを ../bpm-lab/listen/ へ書き出す。
// 曲は Edge (ヘッドレス) を開き、decodeAudioData (48kHz) で読んだ同じ音から解析する。
// 曲名・ファイル名は materials.md から読み、このスクリプトには書かない。
// 自分で起動した HTTP サーバーと Edge は最後に止める。ポート 8950 は使わない。
import fs from 'node:fs';
import path from 'node:path';
import { repoRoot, bpmLabDir } from './audio-utils.mjs';
import { launchEdge, MIME, startHttpServer, waitFor } from './edge-utils.mjs';

const materialsPath = path.join(bpmLabDir, 'materials.md');
const listenDir = path.join(bpmLabDir, 'listen');
const dspDir = path.join(repoRoot, 'lab', 'bpm', 'dsp');

export function readMaterials() {
  const text = fs.readFileSync(materialsPath, 'utf8');
  const loc = /場所:\s*`([^`]+)`/.exec(text);
  if (!loc) throw new Error('一覧の場所が読めません');
  const inDir = path.resolve(path.dirname(bpmLabDir), loc[1]);
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim().startsWith('|')) continue;
    const cells = line.split('|').slice(1, -1).map((s) => s.trim());
    if (cells.length < 2) continue;
    const m = /^曲(\d+)$/.exec(cells[0]);
    if (!m) continue;
    const n = Number(m[1]);
    const fileName = cells[1];
    const title = fileName.replace(/\.[a-z0-9]+$/i, '');
    rows.push({ n, label: `曲${n}`, fileName, title });
  }
  rows.sort((a, b) => a.n - b.n);
  if (rows.length !== 7) throw new Error(`materials.md: 7 曲が見つかりません (${rows.length})`);
  for (let i = 0; i < rows.length; ++i) {
    if (rows[i].n !== i + 1) throw new Error(`materials.md: 曲番号が 1..7 ではありません (${rows[i].n})`);
    const file = path.join(inDir, rows[i].fileName);
    if (!fs.existsSync(file)) throw new Error(`missing input file for 曲${rows[i].n}`);
  }
  return { rows, inDir };
}

function serveFile(res, file, contentType) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('not found');
    return;
  }
  const size = fs.statSync(file).size;
  res.writeHead(200, { 'Content-Type': contentType, 'Content-Length': size });
  fs.createReadStream(file).pipe(res);
}

export async function buildListen() {
  const { rows, inDir } = readMaterials();
  const fileByNumber = new Map(rows.map((r) => [r.n, path.join(inDir, r.fileName)]));

  const server = await startHttpServer((req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    if (urlPath === '/build.html') {
      res.writeHead(200, { 'Content-Type': MIME['.html'] });
      res.end('<!doctype html><meta charset="utf-8"><title>build</title><script>window.__ready = true;</script>');
      return;
    }
    const sm = /^\/song\/([1-7])\.mp3$/.exec(urlPath);
    if (sm) {
      const file = fileByNumber.get(Number(sm[1]));
      serveFile(res, file, MIME['.mp3']);
      return;
    }
    if (urlPath.startsWith('/lab/bpm/dsp/')) {
      const rel = path.basename(urlPath);
      if (!/^[a-zA-Z0-9_-]+\.js$/.test(rel)) {
        res.writeHead(404); res.end('not found'); return;
      }
      serveFile(res, path.join(dspDir, rel), MIME['.js']);
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('not found');
  });
  const httpPort = server.address().port;
  const session = await launchEdge();
  const results = [];
  try {
    await session.navigate(`http://127.0.0.1:${httpPort}/build.html`);
    await waitFor(async () => session.evaluate('document.readyState === "complete" && window.__ready === true'), 20000, 100);
    for (const row of rows) {
      const payload = await session.evaluate(`(async () => {
        const res = await fetch('/song/${row.n}.mp3');
        if (!res.ok) throw new Error('fetch ' + res.status);
        const ab = await res.arrayBuffer();
        const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
        const ctx = new OAC(1, 1, 48000);
        const buf = await ctx.decodeAudioData(ab.slice(0));
        if (buf.sampleRate !== 48000) throw new Error('decoded sampleRate ' + buf.sampleRate);
        const mono = new Float32Array(buf.length);
        const ch = buf.numberOfChannels;
        for (let c = 0; c < ch; ++c) {
          const data = buf.getChannelData(c);
          for (let i = 0; i < data.length; ++i) mono[i] += data[i] / ch;
        }
        const mod = await import('/lab/bpm/dsp/index.js');
        const t0 = performance.now();
        const analysis = mod.analyzeSong(mono, buf.sampleRate);
        return {
          analysis,
          duration: buf.duration,
          sampleRate: buf.sampleRate,
          channels: ch,
          samples: buf.length,
          analyzeMs: performance.now() - t0,
        };
      })()`);
      if (!payload || !payload.analysis) throw new Error(`解析できませんでした: 曲${row.n}`);
      results.push({ row, ...payload });
      console.log(
        `曲${row.n}: status=${payload.analysis.status} BPM=${payload.analysis.bpm === null ? '—' : payload.analysis.bpm.toFixed(3)}`
        + ` 1拍目=${payload.analysis.downbeat && payload.analysis.downbeat.offset !== null ? payload.analysis.downbeat.offset.toFixed(3) : '—'}`
        + ` 調=${(payload.analysis.keys || []).map((k) => k.name).join(', ') || '—'}`
        + ` (${payload.duration.toFixed(1)}s ${payload.sampleRate}Hz ${payload.analyzeMs.toFixed(0)}ms)`,
      );
    }
  } finally {
    await session.close();
    await new Promise((r) => server.close(r));
  }

  fs.rmSync(listenDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(listenDir, 'audio'), { recursive: true });
  const songs = [];
  for (const { row, analysis, duration, sampleRate } of results) {
    const id = `song${row.n}`;
    const url = `audio/${id}.mp3`;
    fs.copyFileSync(path.join(inDir, row.fileName), path.join(listenDir, url));
    songs.push({
      id,
      label: row.label,
      title: row.title,
      url,
      duration,
      sampleRate,
      analysis: {
        status: analysis.status,
        reason: analysis.reason,
        bpm: analysis.bpm,
        integerBpm: analysis.integerBpm,
        beatOffset: analysis.beatOffset,
        downbeat: analysis.downbeat,
        drift: analysis.drift,
        keys: analysis.keys,
        tuningCents: analysis.tuningCents,
      },
    });
  }
  fs.copyFileSync(path.join(repoRoot, 'lab', 'bpm', 'listen.html'), path.join(listenDir, 'index.html'));
  fs.copyFileSync(path.join(repoRoot, 'lab', 'bpm', 'listen.html'), path.join(listenDir, 'listen.html'));
  fs.copyFileSync(path.join(repoRoot, 'lab', 'bpm', 'listen-core.js'), path.join(listenDir, 'listen-core.js'));
  const data = { sampleRate: 48000, songs };
  fs.writeFileSync(path.join(listenDir, 'data.json'), JSON.stringify(data, null, 2) + '\n', 'utf8');
  console.log(`書き出しました: ${listenDir}`);
  return data;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  await buildListen();
}
