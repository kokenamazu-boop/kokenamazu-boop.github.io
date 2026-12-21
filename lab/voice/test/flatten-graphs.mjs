// SPDX-License-Identifier: AGPL-3.0-only
// 素材ごとに、元の音と平らにした音の高さの線とスペクトログラムの図を作る。
// 元の音と平らにした音は ../voice-lab/out/flatten/ の 24bit WAV を読む。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  repoRoot, outDir, readWavInt24, fmt,
} from './audio-utils.mjs';
import { analyzeFlatten, fft } from '../dsp/pitch.js';
import { materialList, targetNoteFor } from './compare-flatten.mjs';

const reportDir = path.join(repoRoot, 'report', 'voice-lab-2');
const outFlatten = path.join(outDir, 'flatten');
const TWO_PI = 2 * Math.PI;

//==============================================================================
// 小さな PNG エンコーダ (RGB 8bit、外部の依存なし)

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; ++n) {
    let c = n;
    for (let k = 0; k < 8; ++k) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; ++i) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function encodePng(width, height, rgb) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; ++y) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; ++x) {
      const s = (y * width + x) * 3;
      raw[row + 1 + x * 3] = rgb[s];
      raw[row + 2 + x * 3] = rgb[s + 1];
      raw[row + 3 + x * 3] = rgb[s + 2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// スペクトログラムのパワー (0〜4000Hz、log の濃淡用 dB 行列)
function spectrogram(samples, sr, columns, height) {
  const n = 2048;
  const half = n >> 1;
  const win = new Float64Array(n);
  for (let i = 0; i < n; ++i) win[i] = 0.5 - 0.5 * Math.cos(TWO_PI * i / (n - 1));
  const re = new Float64Array(n), im = new Float64Array(n);
  const maxFreq = 4000;
  const df = sr / n;
  const binMax = Math.min(half, Math.ceil(maxFreq / df));
  const db = new Float32Array(columns * height);
  let globalMax = 0;
  for (let c = 0; c < columns; ++c) {
    const centre = Math.round((c + 0.5) / columns * samples.length);
    const start = centre - half;
    for (let i = 0; i < n; ++i) {
      const idx = start + i;
      re[i] = idx >= 0 && idx < samples.length ? win[i] * samples[idx] : 0;
      im[i] = 0;
    }
    fft(re, im, false);
    for (let y = 0; y < height; ++y) {
      const freq = (1 - y / (height - 1)) * maxFreq;
      const bin = Math.min(binMax, Math.max(0, Math.round(freq / df)));
      const p = re[bin] * re[bin] + im[bin] * im[bin];
      db[y * columns + c] = p;
      if (p > globalMax) globalMax = p;
    }
  }
  return { db, globalMax };
}

function colorMap(t) {
  // 黒 → 青 → シアン → 黄 → 白
  const stops = [
    [4, 6, 20], [24, 40, 120], [0, 140, 190], [250, 210, 60], [255, 255, 245],
  ];
  const x = Math.max(0, Math.min(1, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  const f = x - i;
  return [
    Math.round(stops[i][0] + (stops[i + 1][0] - stops[i][0]) * f),
    Math.round(stops[i][1] + (stops[i + 1][1] - stops[i][1]) * f),
    Math.round(stops[i][2] + (stops[i + 1][2] - stops[i][2]) * f),
  ];
}

function spectrogramPngData(spec, columns, height, referenceMax, floorDb = -80) {
  const rgb = Buffer.alloc(columns * height * 3);
  for (let i = 0; i < columns * height; ++i) {
    const p = spec.db[i];
    const db = 10 * Math.log10(Math.max(1e-20, p) / Math.max(1e-20, referenceMax));
    const t = 1 - Math.max(0, Math.min(1, (db - floorDb) / (-floorDb)));
    const [r, g, b] = colorMap(t);
    rgb[i * 3] = r;
    rgb[i * 3 + 1] = g;
    rgb[i * 3 + 2] = b;
  }
  return encodePng(columns, height, rgb);
}

//==============================================================================
// SVG

function svgFor(item, origWav, flatWav, origFlat, flatFlat, note) {
  const W = 1100, H = 930;
  const ml = 74, mr = 26, mt = 56, mb = 40;
  const pitchH = 330;
  const pw = W - ml - mr;
  const plotW = pw, plotH = pitchH;

  const duration = origWav.samples.length / origWav.sampleRate;
  const origNotes = [], flatNotes = [];
  for (let i = 0; i < origFlat.voiced.length; ++i) {
    if (origFlat.voiced[i]) origNotes.push(origFlat.pitchCents[i] / 100);
  }
  for (let i = 0; i < flatFlat.voiced.length; ++i) {
    if (flatFlat.voiced[i]) flatNotes.push(flatFlat.pitchCents[i] / 100);
  }
  let minNote = note - 3, maxNote = note + 3;
  for (const v of origNotes.concat(flatNotes)) {
    if (v < minNote) minNote = v;
    if (v > maxNote) maxNote = v;
  }
  minNote = Math.floor(minNote - 1);
  maxNote = Math.ceil(maxNote + 1);
  const x = (t) => ml + plotW * (t / Math.max(0.001, duration));
  const y = (nVal) => mt + plotH * (1 - (nVal - minNote) / (maxNote - minNote));

  const pathFor = (flat) => {
    let d = '';
    let open = false;
    for (let i = 0; i < flat.voiced.length; ++i) {
      if (!flat.voiced[i]) { open = false; continue; }
      const t = i * flat.hopSeconds;
      const nVal = flat.pitchCents[i] / 100;
      d += (open ? ' L' : ' M') + x(t).toFixed(2) + ' ' + y(nVal).toFixed(2);
      open = true;
    }
    return d;
  };

  const gridY = [];
  const step = Math.max(1, Math.round((maxNote - minNote) / 8));
  for (let n = Math.ceil(minNote); n <= maxNote; ++n) {
    if ((n - Math.ceil(minNote)) % step !== 0) continue;
    const hz = 440 * 2 ** ((n - 69) / 12);
    const yy = y(n).toFixed(1);
    gridY.push(`<line x1="${ml}" y1="${yy}" x2="${ml + pw}" y2="${yy}" stroke="#e3e8ef"/>`
      + `<text x="${ml - 8}" y="${(Number(yy) + 4).toFixed(1)}" text-anchor="end" font-size="12" fill="#425466">${n} (${fmt(hz, 0)}Hz)</text>`);
  }
  const gridX = [];
  const xStep = duration > 5 ? 1 : 0.5;
  for (let t = 0; t <= duration + 1e-6; t += xStep) {
    const xx = x(t).toFixed(1);
    gridX.push(`<line x1="${xx}" y1="${mt}" x2="${xx}" y2="${mt + plotH}" stroke="#eef2f6"/>`
      + `<text x="${xx}" y="${mt + plotH + 18}" text-anchor="middle" font-size="12" fill="#425466">${t.toFixed(1)}</text>`);
  }

  // スペクトログラム (左右に元の音と平らにした音)
  const specW = 440, specH = 280;
  const columns = 440, height = 280;
  const specOrig = spectrogram(origWav.samples, origWav.sampleRate, columns, height);
  const specFlat = spectrogram(flatWav.samples, flatWav.sampleRate, columns, height);
  const refMax = Math.max(specOrig.globalMax, specFlat.globalMax, 1e-20);
  const pngOrig = spectrogramPngData(specOrig, columns, height, refMax).toString('base64');
  const pngFlat = spectrogramPngData(specFlat, columns, height, refMax).toString('base64');
  const specTop = mt + plotH + 74;
  const specLeft1 = ml, specLeft2 = ml + pw - specW;
  const freqTicks = [0, 1000, 2000, 3000, 4000].map((f) => {
    const yy = specTop + specH * (1 - f / 4000);
    return `<text x="${specLeft1 - 8}" y="${(yy + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#425466">${f}</text>`;
  }).join('\n');

  const targetY = y(note).toFixed(1);
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="'Segoe UI','Yu Gothic UI',sans-serif">
<rect width="${W}" height="${H}" fill="#ffffff"/>
<text x="${ml}" y="26" font-size="18" font-weight="700" fill="#14233f">${item.label} — 元の音と平らにした音</text>
<text x="${ml}" y="44" font-size="12" fill="#526a82">目標の音 ${note} (${fmt(440 * 2 ** ((note - 69) / 12), 1)}Hz、緑の破線) / 元の音 ${fmt(origFlat.medianNote, 2)} / 平らにした音を検出し直した中央値 ${fmt(medianOf(flatFlat.pitchCents.filter((_, i) => flatFlat.voiced[i])) / 100, 2)}</text>
<rect x="${ml}" y="${mt}" width="${pw}" height="${plotH}" fill="#fbfdff" stroke="#cbd5e1"/>
${gridY.join('\n')}
${gridX.join('\n')}
<line x1="${ml}" y1="${targetY}" x2="${ml + pw}" y2="${targetY}" stroke="#15803d" stroke-width="1.6" stroke-dasharray="7 4"/>
<path d="${pathFor(origFlat)}" fill="none" stroke="#2563eb" stroke-width="2.4" stroke-opacity="0.85" stroke-linejoin="round"/>
<path d="${pathFor(flatFlat)}" fill="none" stroke="#ea580c" stroke-width="2.2" stroke-linejoin="round"/>
<text x="18" y="${mt + plotH / 2}" text-anchor="middle" font-size="13" fill="#14233f" transform="rotate(-90 18 ${mt + plotH / 2})">高さ (MIDI ノート、対数目盛)</text>
<text x="${ml + pw / 2}" y="${mt + plotH + 34}" text-anchor="middle" font-size="13" fill="#14233f">時間 (秒)</text>
<g font-size="12" fill="#14233f">
<line x1="${ml + pw - 330}" y1="${mt + 14}" x2="${ml + pw - 294}" y2="${mt + 14}" stroke="#2563eb" stroke-width="2.4"/>
<text x="${ml + pw - 286}" y="${mt + 18}">元の音</text>
<line x1="${ml + pw - 200}" y1="${mt + 14}" x2="${ml + pw - 164}" y2="${mt + 14}" stroke="#ea580c" stroke-width="2.2"/>
<text x="${ml + pw - 156}" y="${mt + 18}">平らにした音</text>
</g>
<text x="${specLeft1}" y="${specTop - 24}" font-size="13" font-weight="700" fill="#14233f">スペクトログラム: 元の音</text>
<text x="${specLeft2}" y="${specTop - 24}" font-size="13" font-weight="700" fill="#14233f">スペクトログラム: 平らにした音 (100%)</text>
<image x="${specLeft1}" y="${specTop}" width="${specW}" height="${specH}" href="data:image/png;base64,${pngOrig}"/>
<image x="${specLeft2}" y="${specTop}" width="${specW}" height="${specH}" href="data:image/png;base64,${pngFlat}"/>
<rect x="${specLeft1}" y="${specTop}" width="${specW}" height="${specH}" fill="none" stroke="#cbd5e1"/>
<rect x="${specLeft2}" y="${specTop}" width="${specW}" height="${specH}" fill="none" stroke="#cbd5e1"/>
${freqTicks}
<text x="${ml + 8}" y="${specTop + specH + 22}" font-size="11" fill="#425466">周波数 (Hz、0〜4000Hz 直線)</text>
<text x="${specLeft2 + specW / 2}" y="${specTop + specH + 22}" text-anchor="middle" font-size="11" fill="#425466">明るいほど強い (−80dB〜0dB)</text>
</svg>
`;
}

function medianOf(values) {
  if (values.length === 0) return NaN;
  const v = Array.from(values).sort((a, b) => a - b);
  const n = v.length;
  return n % 2 === 1 ? v[n >> 1] : 0.5 * (v[(n >> 1) - 1] + v[n >> 1]);
}

function renderPng(svgFile, pngFile) {
  const edge = [
    process.env.EDGE_PATH,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  ].filter(Boolean).find((p) => fs.existsSync(p));
  if (!edge) throw new Error('msedge.exe not found for graph PNG rendering (set EDGE_PATH)');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-lab-flatten-graph-'));
  try {
    const r = spawnSync(edge, [
      '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run',
      '--user-data-dir=' + profile,
      '--screenshot=' + pngFile, '--window-size=1100,930',
      pathToFileURL(svgFile).href,
    ], { encoding: 'utf8' });
    if (r.status !== 0 || !fs.existsSync(pngFile)) {
      throw new Error(`graph screenshot failed: ${r.stderr || r.stdout}`);
    }
  } finally {
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  }
}

function makeAll() {
  fs.mkdirSync(reportDir, { recursive: true });
  const items = materialList();
  const made = [];
  for (const item of items) {
    const origFile = path.join(outFlatten, `${item.id}_original.wav`);
    const flatFile = path.join(outFlatten, `${item.id}_flat100.wav`);
    const origWav = readWavInt24(origFile);
    const flatWav = readWavInt24(flatFile);
    const origFlat = analyzeFlatten(origWav.samples, origWav.samples.length, origWav.sampleRate,
      { raiseCorrections: false });
    const flatFlat = analyzeFlatten(flatWav.samples, flatWav.samples.length, flatWav.sampleRate,
      { raiseCorrections: false });
    const note = targetNoteFor(origFlat);
    const svg = svgFor(item, origWav, flatWav, origFlat, flatFlat, note);
    const svgFile = path.join(outDir, 'graphs2', `graph-${item.id}.svg`);
    fs.mkdirSync(path.dirname(svgFile), { recursive: true });
    fs.writeFileSync(svgFile, svg, 'utf8');
    const pngFile = path.join(reportDir, `graph-${item.id}.png`);
    renderPng(svgFile, pngFile);
    made.push({ id: item.id, label: item.label, pngFile });
  }
  return made;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const made = makeAll();
  for (const m of made) console.log(`${m.label}: ${m.pngFile}`);
}
