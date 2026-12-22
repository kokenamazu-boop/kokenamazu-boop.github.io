// 合成の曲 (WAV) と、それを MP3 に変えて Edge の decodeAudioData で読んだ曲で、
// 曲とクリックを重ねた音を書き出し、最初・真ん中・最後のクリックの位置が
// 計算した拍と 2ms 以内で合うかを確かめる。
// 使い方: node lab/bpm/test/click-align.mjs [結果の JSON の出力先]
// 自分で起動した HTTP サーバーと Edge は最後に止める。ポート 8950 は使わない。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { repoRoot, fmt } from './audio-utils.mjs';
import { ensureSynth } from './synth.mjs';
import { launchEdge, MIME, startHttpServer, waitFor } from './edge-utils.mjs';

const HARNESS = String.raw`<!doctype html>
<meta charset="utf-8">
<title>click align</title>
<script type="module">
import { analyzeSong } from '/lab/bpm/dsp/index.js';
import {
  createClickBus, scheduleBeats, beatList, effectiveDownbeat, SONG_GAIN,
} from '/lab/bpm/listen-core.js';

window.__result = null;
window.__error = null;

function toMono(buf) {
  const mono = new Float32Array(buf.length);
  const ch = buf.numberOfChannels;
  for (let c = 0; c < ch; ++c) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < d.length; ++i) mono[i] += d[i] / ch;
  }
  return mono;
}

function makeWavBlob(samples, sampleRate) {
  const bytes = samples.length * 4;
  const ab = new ArrayBuffer(44 + bytes);
  const dv = new DataView(ab);
  const tag = function (o, s) { for (let i = 0; i < s.length; ++i) dv.setUint8(o + i, s.charCodeAt(i)); };
  tag(0, 'RIFF');
  dv.setUint32(4, 36 + bytes, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 3, true);
  dv.setUint16(22, 1, true);
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate * 4, true);
  dv.setUint16(32, 4, true);
  dv.setUint16(34, 32, true);
  tag(36, 'data');
  dv.setUint32(40, bytes, true);
  let p = 44;
  for (let i = 0; i < samples.length; ++i) {
    dv.setFloat32(p, samples[i], true);
    p += 4;
  }
  return new Blob([ab], { type: 'audio/wav' });
}

function detectOnset(click, time, sr) {
  const center = Math.round(time * sr);
  const radius = Math.round(0.02 * sr);
  const a = Math.max(0, center - radius);
  const b = Math.min(click.length - 1, center + radius);
  let peak = 0;
  for (let i = a; i <= b; ++i) peak = Math.max(peak, Math.abs(click[i]));
  if (!(peak > 1e-4)) return null;
  const thr = Math.max(1e-5, peak * 0.05);
  for (let i = a; i <= b; ++i) {
    if (Math.abs(click[i]) > thr) return i / sr;
  }
  return null;
}

function estimateFreq(click, onset, sr) {
  const a = Math.round((onset + 0.002) * sr);
  const b = Math.round((onset + 0.02) * sr);
  let crossings = 0;
  let prev = 0;
  for (let i = a; i < b && i < click.length; ++i) {
    const v = click[i];
    if (i > a && ((prev <= 0 && v > 0) || (prev >= 0 && v < 0))) crossings++;
    prev = v;
  }
  return crossings / (2 * ((b - a) / sr));
}

async function renderCase(kind, url, writeName) {
  const sr = 48000;
  const ab = await (await fetch(url)).arrayBuffer();
  const decCtx = new OfflineAudioContext(1, 1, sr);
  const decoded = await decCtx.decodeAudioData(ab.slice(0));
  if (decoded.sampleRate !== sr) throw new Error('decoded sampleRate ' + decoded.sampleRate);
  const mono = toMono(decoded);
  const result = analyzeSong(mono, decoded.sampleRate);
  if (result.status !== 'ok') throw new Error('analysis not ok: ' + result.reason);
  const bpm = result.bpm;
  const downbeatTime = effectiveDownbeat(result.downbeat.offset, bpm, 0, 0);
  const duration = decoded.duration;

  const songOnlyCtx = new OfflineAudioContext(1, decoded.length, sr);
  const songBuf1 = songOnlyCtx.createBuffer(1, mono.length, sr);
  songBuf1.copyToChannel(mono, 0);
  const src1 = songOnlyCtx.createBufferSource();
  src1.buffer = songBuf1;
  const g1 = songOnlyCtx.createGain();
  g1.gain.value = SONG_GAIN;
  src1.connect(g1); g1.connect(songOnlyCtx.destination);
  src1.start(0);
  const songOnlyRendered = await songOnlyCtx.startRendering();
  const songOnly = songOnlyRendered.getChannelData(0);

  const mixedCtx = new OfflineAudioContext(1, decoded.length, sr);
  const songBuf2 = mixedCtx.createBuffer(1, mono.length, sr);
  songBuf2.copyToChannel(mono, 0);
  const src2 = mixedCtx.createBufferSource();
  src2.buffer = songBuf2;
  const g2 = mixedCtx.createGain();
  g2.gain.value = SONG_GAIN;
  src2.connect(g2); g2.connect(mixedCtx.destination);
  src2.start(0);
  const clickBus = createClickBus(mixedCtx, 0.6);
  clickBus.connect(mixedCtx.destination);
  const nodes = [];
  scheduleBeats(mixedCtx, clickBus, { bpm, downbeatTime }, 0, duration - 0.06, nodes);
  const mixedRendered = await mixedCtx.startRendering();
  const mixed = mixedRendered.getChannelData(0);

  const clickOnly = new Float32Array(mixed.length);
  for (let i = 0; i < mixed.length; ++i) clickOnly[i] = mixed[i] - songOnly[i];

  const beats = beatList(downbeatTime, bpm, 0, duration - 0.06);
  if (beats.length < 3) throw new Error('too few beats: ' + beats.length);
  const picks = [
    ['first', beats[0]],
    ['middle', beats[Math.floor(beats.length / 2)]],
    ['last', beats[beats.length - 1]],
  ];
  const positions = {};
  for (const [name, beat] of picks) {
    const detected = detectOnset(clickOnly, beat.time, sr);
    if (detected === null) throw new Error('click not found: ' + name + ' at ' + beat.time);
    positions[name] = {
      beatTime: beat.time,
      clickTime: detected,
      diffMs: (detected - beat.time) * 1000,
      isDownbeat: beat.isDownbeat,
    };
  }
  const firstOnset = positions.first.clickTime;
  const secondBeat = beats[1];
  const secondOnset = detectOnset(clickOnly, secondBeat.time, sr);
  const firstFreq = estimateFreq(clickOnly, firstOnset, sr);
  const secondFreq = secondOnset === null ? null : estimateFreq(clickOnly, secondOnset, sr);

  const blob = makeWavBlob(mixed, sr);
  const post = await fetch('/write/' + writeName, { method: 'POST', body: blob });
  if (!post.ok) throw new Error('write failed: ' + post.status);
  return {
    kind,
    bpm,
    duration,
    samples: decoded.length,
    sampleRate: decoded.sampleRate,
    channels: decoded.numberOfChannels,
    beatCount: beats.length,
    positions,
    firstFreq,
    secondFreq,
    mixedBytes: blob.size,
  };
}

(async function () {
  try {
    const wav = await renderCase('synthetic-wav', '/media/synth.wav', 'synth-wav-mixed.wav');
    const mp3 = await renderCase('synthetic-mp3-edge', '/media/synth.mp3', 'synth-mp3-mixed.wav');
    window.__result = [wav, mp3];
  } catch (err) {
    window.__error = String(err && err.stack ? err.stack : err);
  }
})();
</script>`;

export async function runClickAlign() {
  const made = ensureSynth('tuning', false);
  const entry = made.find((x) => x.cfg.id === 't01');
  if (!entry) throw new Error('t01 not found');
  const wavFile = entry.file;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bpm-click-align-'));
  const mp3File = path.join(tmpDir, 'synth.mp3');
  const ff = spawnSync('ffmpeg', [
    '-y', '-loglevel', 'error', '-i', wavFile,
    '-codec:a', 'libmp3lame', '-b:a', '192k', mp3File,
  ], { encoding: 'utf8' });
  if (ff.status !== 0 || !fs.existsSync(mp3File)) {
    throw new Error('ffmpeg mp3 conversion failed: ' + (ff.stderr || ff.error));
  }

  const server = await startHttpServer((req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    if (req.method === 'POST' && urlPath.startsWith('/write/')) {
      const name = path.basename(urlPath.slice(7));
      if (!/^[a-zA-Z0-9._-]+$/.test(name)) { res.writeHead(400); res.end('bad name'); return; }
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        fs.writeFileSync(path.join(tmpDir, name), Buffer.concat(chunks));
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('ok');
      });
      return;
    }
    if (urlPath === '/test.html') {
      res.writeHead(200, { 'Content-Type': MIME['.html'] });
      res.end(HARNESS);
      return;
    }
    if (urlPath === '/media/synth.wav') {
      res.writeHead(200, { 'Content-Type': MIME['.wav'], 'Content-Length': fs.statSync(wavFile).size });
      fs.createReadStream(wavFile).pipe(res);
      return;
    }
    if (urlPath === '/media/synth.mp3') {
      res.writeHead(200, { 'Content-Type': MIME['.mp3'], 'Content-Length': fs.statSync(mp3File).size });
      fs.createReadStream(mp3File).pipe(res);
      return;
    }
    if (urlPath.startsWith('/lab/bpm/')) {
      const rel = urlPath.slice(1);
      const file = path.resolve(repoRoot, rel);
      const allowed = path.resolve(repoRoot, 'lab', 'bpm');
      if (file.startsWith(allowed + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
        fs.createReadStream(file).pipe(res);
        return;
      }
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  });
  const httpPort = server.address().port;
  const session = await launchEdge();
  try {
    await session.navigate(`http://127.0.0.1:${httpPort}/test.html`);
    const data = await waitFor(async () => {
      const raw = await session.evaluate('JSON.stringify({ result: window.__result, error: window.__error })');
      if (!raw) return null;
      const v = JSON.parse(raw);
      if (v.error) throw new Error('harness error: ' + v.error);
      return v.result || null;
    }, 180000, 300);
    const files = {
      wavMixed: path.join(tmpDir, 'synth-wav-mixed.wav'),
      mp3Mixed: path.join(tmpDir, 'synth-mp3-mixed.wav'),
    };
    const fileSizes = {
      wavMixed: fs.existsSync(files.wavMixed) ? fs.statSync(files.wavMixed).size : 0,
      mp3Mixed: fs.existsSync(files.mp3Mixed) ? fs.statSync(files.mp3Mixed).size : 0,
    };
    return { rows: data, fileSizes, truth: entry.truth };
  } finally {
    await session.close();
    await new Promise((r) => server.close(r));
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const out = await runClickAlign();
  let ok = true;
  for (const r of out.rows) {
    const p = r.positions;
    const maxAbs = Math.max(Math.abs(p.first.diffMs), Math.abs(p.middle.diffMs), Math.abs(p.last.diffMs));
    if (!(maxAbs <= 2)) ok = false;
    console.log(
      `${r.kind}: BPM ${fmt(r.bpm, 3)} (${r.sampleRate}Hz, ${r.duration.toFixed(2)}s, ${r.beatCount} beats)`
      + ` | 最初 ${fmt(p.first.diffMs, 3)} ms, 真ん中 ${fmt(p.middle.diffMs, 3)} ms, 最後 ${fmt(p.last.diffMs, 3)} ms`
      + ` | 1拍目 ${fmt(r.firstFreq, 0)}Hz / 2拍目 ${fmt(r.secondFreq, 0)}Hz`
      + ` | 書き出し ${r.mixedBytes} bytes`,
    );
  }
  if (process.argv[2]) {
    fs.mkdirSync(path.dirname(path.resolve(process.argv[2])), { recursive: true });
    fs.writeFileSync(path.resolve(process.argv[2]), JSON.stringify(out, null, 2) + '\n');
  }
  if (!ok) process.exitCode = 1;
}
