// SPDX-License-Identifier: AGPL-3.0-only
// 素材ごとに、C++ 版と JS 版の高さの線を重ねた SVG グラフを作る。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  repoRoot, inDir, refDir, outDir, voiceLabDir, readWav, fmt,
} from './audio-utils.mjs';
import { analyze, analyzeFlatten } from '../dsp/pitch.js';

const reportDir = path.join(repoRoot, 'report', 'voice-lab-1');
const refExe = path.join(voiceLabDir, 'build', 'ref', 'pitch_ref.exe');

function ensureRef(id, wavFile) {
  const jsonFile = path.join(refDir, `${id}.json`);
  if (!fs.existsSync(jsonFile)) {
    fs.mkdirSync(refDir, { recursive: true });
    const r = spawnSync(refExe, [wavFile, jsonFile], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`pitch_ref failed: ${r.stderr || r.stdout}`);
  }
  return JSON.parse(fs.readFileSync(jsonFile, 'utf8'));
}

function niceTicks(minHz, maxHz) {
  const all = [40, 50, 60, 70, 80, 90, 100, 120, 150, 180, 200, 240, 280, 320,
    360, 400, 450, 500, 600, 700, 800, 900, 1000, 1200, 1400, 1600, 1800, 2000];
  return all.filter((f) => f >= minHz && f <= maxHz);
}

function svgFor(id, refSeries, jsSeries, stats) {
  const W = 1100, H = 420;
  const ml = 72, mr = 26, mt = 58, mb = 52;
  const pw = W - ml - mr, ph = H - mt - mb;
  const times = refSeries.times;
  const duration = times.length ? times[times.length - 1] : 1;
  const voicedRef = refSeries.f0.filter((f) => f > 0);
  const voicedJs = jsSeries.f0.filter((f) => f > 0);
  const all = voicedRef.concat(voicedJs);
  let minHz = all.length ? Math.min(...all) : 80;
  let maxHz = all.length ? Math.max(...all) : 500;
  if (maxHz / minHz < 1.05) { minHz *= 0.9; maxHz *= 1.1; }
  minHz = Math.max(30, minHz / 1.15);
  maxHz = Math.min(2200, maxHz * 1.15);
  const x = (t) => ml + pw * (t / Math.max(0.001, duration));
  const y = (f) => mt + ph * (1 - Math.log2(f / minHz) / Math.log2(maxHz / minHz));

  const pathFor = (series) => {
    let d = '';
    let open = false;
    for (let i = 0; i < series.f0.length; ++i) {
      const f = series.f0[i];
      if (f > 0) {
        const px = x(series.times[i]).toFixed(2);
        const py = y(f).toFixed(2);
        d += (open ? ' L' : ' M') + px + ' ' + py;
        open = true;
      } else {
        open = false;
      }
    }
    return d;
  };

  const ticksHz = niceTicks(minHz, maxHz);
  const gridY = ticksHz.map((f) => {
    const yy = y(f).toFixed(1);
    return `<line x1="${ml}" y1="${yy}" x2="${ml + pw}" y2="${yy}" stroke="#e3e8ef" stroke-width="1"/>`
      + `<text x="${ml - 8}" y="${(Number(yy) + 4).toFixed(1)}" text-anchor="end" font-size="12" fill="#425466">${f}</text>`;
  }).join('\n');
  const xStep = duration > 5 ? 1 : duration > 2.5 ? 0.5 : 0.5;
  const gridX = [];
  for (let t = 0; t <= duration + 1e-6; t += xStep) {
    const xx = x(t).toFixed(1);
    gridX.push(`<line x1="${xx}" y1="${mt}" x2="${xx}" y2="${mt + ph}" stroke="#eef2f6" stroke-width="1"/>`
      + `<text x="${xx}" y="${mt + ph + 20}" text-anchor="middle" font-size="12" fill="#425466">${t.toFixed(1)}</text>`);
  }
  const diffDots = [];
  if (stats && stats.badFrames) {
    for (const d of stats.badFrames) {
      diffDots.push(`<circle cx="${x(d.time).toFixed(1)}" cy="${y(d.f).toFixed(1)}" r="4" fill="none" stroke="#b91c1c" stroke-width="1.5"/>`);
    }
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="'Segoe UI','Yu Gothic UI',sans-serif">
<rect width="${W}" height="${H}" fill="#ffffff"/>
<text x="${ml}" y="26" font-size="17" font-weight="700" fill="#14233f">${id} — 高さの線 (C++ 版と JS 版)</text>
<text x="${ml}" y="45" font-size="12" fill="#526a82">選択した種類 ${stats.type} / フレーム ${stats.frames} / 両方有声 ${stats.both} / 1 cent 以内 ${fmt(stats.within1Pct, 3)}% / 最大差 ${fmt(stats.maxDiffCents, 4)} cent</text>
<rect x="${ml}" y="${mt}" width="${pw}" height="${ph}" fill="#fbfdff" stroke="#cbd5e1"/>
${gridY}
${gridX.join('\n')}
<text x="${ml + pw / 2}" y="${H - 12}" text-anchor="middle" font-size="13" fill="#14233f">時間 (秒)</text>
<text x="18" y="${mt + ph / 2}" text-anchor="middle" font-size="13" fill="#14233f" transform="rotate(-90 18 ${mt + ph / 2})">高さ (Hz、対数目盛)</text>
<path d="${pathFor(jsSeries)}" fill="none" stroke="#d97706" stroke-width="2" stroke-dasharray="5 3" stroke-linejoin="round"/>
<path d="${pathFor(refSeries)}" fill="none" stroke="#0d4f8c" stroke-width="3.2" stroke-opacity="0.55" stroke-linejoin="round"/>
${diffDots.join('\n')}
<g font-size="12" fill="#14233f">
<line x1="${ml + pw - 250}" y1="${mt + 18}" x2="${ml + pw - 214}" y2="${mt + 18}" stroke="#0d4f8c" stroke-width="3.2" stroke-opacity="0.55"/>
<text x="${ml + pw - 206}" y="${mt + 22}">C++ 版</text>
<line x1="${ml + pw - 250}" y1="${mt + 36}" x2="${ml + pw - 214}" y2="${mt + 36}" stroke="#d97706" stroke-width="2" stroke-dasharray="5 3"/>
<text x="${ml + pw - 206}" y="${mt + 40}">JS 版 (pitch.js)</text>
</g>
</svg>
`;
}

function makeAll() {
  fs.mkdirSync(reportDir, { recursive: true });
  const out = [];
  for (let k = 1; k <= 7; ++k) {
    const id = `real${k}`;
    const wavFile = path.join(inDir, `${id}.wav`);
    const wav = readWav(wavFile);
    const ref = ensureRef(id, wavFile);
    const flat = analyzeFlatten(wav.samples, wav.samples.length, wav.sampleRate);
    const type = flat.inputType;
    const js = analyze(wav.samples, wav.samples.length, wav.sampleRate, type);
    const refSeries = ref.types[type];
    let both = 0, within1 = 0, voicedDiff = 0, maxDiff = 0;
    const badFrames = [];
    for (let i = 0; i < refSeries.f0.length; ++i) {
      const rf = refSeries.f0[i], jf = js.f0[i];
      const rv = rf > 0, jv = jf > 0;
      if (rv !== jv) { voicedDiff++; continue; }
      if (rv && jv) {
        both++;
        const d = Math.abs(1200 * Math.log2(jf / rf));
        if (d > maxDiff) maxDiff = d;
        if (d <= 1) within1++;
        else badFrames.push({ time: js.times[i], f: jf });
      }
    }
    const stats = {
      type, frames: refSeries.f0.length, both, voicedDiff, maxDiffCents: maxDiff,
      within1Pct: both ? 100 * within1 / both : 100, badFrames,
    };
    const svg = svgFor(`実声${k}`, { times: refSeries.times, f0: refSeries.f0 },
      { times: js.times, f0: js.f0 }, stats);
    const svgFile = path.join(outDir, 'graphs', `graph-real${k}.svg`);
    fs.mkdirSync(path.dirname(svgFile), { recursive: true });
    fs.writeFileSync(svgFile, svg, 'utf8');
    const file = path.join(reportDir, `graph-real${k}.png`);
    renderPng(svgFile, file);
    out.push({ id, file, stats });
  }
  return out;
}

function renderPng(svgFile, pngFile) {
  const edge = [
    process.env.EDGE_PATH,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  ].filter(Boolean).find((p) => fs.existsSync(p));
  if (!edge) throw new Error('msedge.exe not found for graph PNG rendering (set EDGE_PATH)');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-lab-graph-'));
  try {
    const r = spawnSync(edge, [
      '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run',
      '--user-data-dir=' + profile,
      '--screenshot=' + pngFile, '--window-size=1100,420',
      pathToFileURL(svgFile).href,
    ], { encoding: 'utf8' });
    if (r.status !== 0 || !fs.existsSync(pngFile)) {
      throw new Error(`graph screenshot failed: ${r.stderr || r.stdout}`);
    }
  } finally {
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const out = makeAll();
  for (const g of out) console.log(`${g.id}: ${g.file} (${g.stats.frames} frames, max ${fmt(g.stats.maxDiffCents, 4)} cent)`);
}
