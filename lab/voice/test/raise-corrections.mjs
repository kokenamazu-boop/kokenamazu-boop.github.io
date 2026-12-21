// SPDX-License-Identifier: AGPL-3.0-only
// 検出の切り替え (raiseCorrections) を確かめ、実声 1〜7 の「飛び」を数える。
// 飛び = 有声フレームのうち、前後 0.2 秒の有声フレームの中央値から
//        700 cent を超えて離れたフレーム。
import fs from 'node:fs';
import path from 'node:path';
import { inDir, outDir, readWav, fmt } from './audio-utils.mjs';
import { analyze, analyzeFlatten } from '../dsp/pitch.js';

const TWO_PI = 2 * Math.PI;

function median(values) {
  if (values.length === 0) return 0;
  const v = Array.from(values).sort((a, b) => a - b);
  const n = v.length;
  return n % 2 === 1 ? v[n >> 1] : 0.5 * (v[(n >> 1) - 1] + v[n >> 1]);
}

// フレームの高さから飛びを数える。details には飛びのフレームを入れる。
function findJumps(analysis) {
  const times = analysis.times;
  const f0 = analysis.f0;
  const details = [];
  let voiced = 0;
  for (let i = 0; i < f0.length; ++i) {
    if (!(f0[i] > 0)) continue;
    ++voiced;
    const around = [];
    for (let j = 0; j < f0.length; ++j) {
      if (f0[j] > 0 && Math.abs(times[j] - times[i]) <= 0.2) around.push(f0[j]);
    }
    const med = median(around);
    const cents = 1200 * Math.log2(f0[i] / med);
    if (Math.abs(cents) > 700) {
      details.push({
        index: i,
        time: times[i],
        f0: f0[i],
        median: med,
        cents,
        cm: analysis.cm ? analysis.cm[i] : null,
      });
    }
  }
  return { voiced, jump: details.length, details };
}

// 窓付き入力の任意周波数での振幅 (measureOne と同じ直接 DFT)。
function measureAmplitude(x, sr, centre, freq, length) {
  const start = Math.round(centre * sr) - (length >> 1);
  let re = 0, im = 0, cg = 0;
  for (let i = 0; i < length; ++i) {
    const idx = start + i;
    const v = (idx >= 0 && idx < x.length) ? x[idx] : 0;
    const h = 0.5 - 0.5 * Math.cos(TWO_PI * i / (length - 1));
    const w = TWO_PI * freq * i / sr;
    const s = v * h;
    re += s * Math.cos(w);
    im -= s * Math.sin(w);
    cg += h;
  }
  return Math.hypot(re, im) / (cg * 0.5);
}

// その時に鳴っている倍音 (中央値の高さの 1〜8 倍音) の大きさ (dB、最大 = 0)。
function harmonicProfile(x, sr, time, medianHz) {
  const amps = [];
  for (let k = 1; k <= 8; ++k) {
    const freq = k * medianHz;
    if (freq >= 0.45 * sr) { amps.push(null); continue; }
    amps.push(measureAmplitude(x, sr, time, freq, 4096));
  }
  const max = Math.max(...amps.filter((v) => v != null));
  return amps.map((a) => (a == null || max <= 1e-12 ? null : 20 * Math.log10(Math.max(1e-12, a) / max)));
}

export function runRaiseCorrections() {
  const rows = [];
  const residualJumps = [];
  let totalVoiced = 0, totalTrue = 0, totalFalse = 0;
  for (let r = 1; r <= 7; ++r) {
    const wav = readWav(path.join(inDir, `real${r}.wav`));
    const flat = analyzeFlatten(wav.samples, wav.samples.length, wav.sampleRate);
    const type = flat.inputType;
    const aTrue = analyze(wav.samples, wav.samples.length, wav.sampleRate, type);
    const aTrueExplicit = analyze(wav.samples, wav.samples.length, wav.sampleRate, type,
      { raiseCorrections: true });
    const aFalse = analyze(wav.samples, wav.samples.length, wav.sampleRate, type,
      { raiseCorrections: false });
    const defaultMatches = aTrue.f0.every((v, i) => v === aTrueExplicit.f0[i])
      && aTrue.corrected.every((v, i) => v === aTrueExplicit.corrected[i]);
    const jTrue = findJumps(aTrue);
    const jFalse = findJumps(aFalse);
    totalVoiced += jTrue.voiced;
    totalTrue += jTrue.jump;
    totalFalse += jFalse.jump;
    rows.push({
      id: `real${r}`, type, frames: aTrue.f0.length, voiced: jTrue.voiced,
      jumpTrue: jTrue.jump, jumpFalse: jFalse.jump,
      rateTruePct: 100 * jTrue.jump / jTrue.voiced,
      rateFalsePct: 100 * jFalse.jump / jFalse.voiced,
      defaultMatches,
    });
    for (const d of jFalse.details) {
      residualJumps.push({
        id: `real${r}`, ...d,
        harmonicsDb: harmonicProfile(wav.samples, wav.sampleRate, d.time, d.median),
      });
    }
  }
  // analyzeFlatten / analyzeShort の切り替えも、有声/無声が変わるだけで
  // true と false のそれぞれが動くことを確かめる。
  for (let r = 1; r <= 7; ++r) {
    const wav = readWav(path.join(inDir, `real${r}.wav`));
    const fTrue = analyzeFlatten(wav.samples, wav.samples.length, wav.sampleRate);
    const fTrueExplicit = analyzeFlatten(wav.samples, wav.samples.length, wav.sampleRate,
      { raiseCorrections: true });
    const fFalse = analyzeFlatten(wav.samples, wav.samples.length, wav.sampleRate,
      { raiseCorrections: false });
    rows[r - 1].flattenDefaultMatches =
      JSON.stringify(fTrue.pitchCents) === JSON.stringify(fTrueExplicit.pitchCents);
    rows[r - 1].flattenVoicedTrue = fTrue.voiced.reduce((s, v) => s + v, 0);
    rows[r - 1].flattenVoicedFalse = fFalse.voiced.reduce((s, v) => s + v, 0);
  }
  return {
    rows,
    totals: {
      voiced: totalVoiced, jumpTrue: totalTrue, jumpFalse: totalFalse,
      rateTruePct: 100 * totalTrue / totalVoiced,
      rateFalsePct: 100 * totalFalse / totalVoiced,
    },
    residualJumps,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const res = runRaiseCorrections();
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'raise_corrections.json'), JSON.stringify(res, null, 2) + '\n');
  console.log('| 素材 | 種類 | 有声フレーム | 飛び true (VST) | 割合 | 飛び false (サイト) | 割合 |');
  console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const r of res.rows) {
    console.log(`| ${r.id} | ${r.type} | ${r.voiced} | ${r.jumpTrue} | ${fmt(r.rateTruePct, 2)}% | ${r.jumpFalse} | ${fmt(r.rateFalsePct, 2)}% |`);
  }
  const t = res.totals;
  console.log(`| 合計 | — | ${t.voiced} | ${t.jumpTrue} | ${fmt(t.rateTruePct, 2)}% | ${t.jumpFalse} | ${fmt(t.rateFalsePct, 2)}% |`);
  console.log('\nfalse で残った飛び:');
  console.log('| 素材 | 時刻 (秒) | 高さ (Hz) | 前後中央値 (Hz) | 差 (cent) | 倍音 1〜8 (dB) |');
  console.log('| --- | ---: | ---: | ---: | ---: | --- |');
  for (const j of res.residualJumps) {
    const h = j.harmonicsDb.map((v) => (v == null ? '—' : fmt(v, 1))).join(', ');
    console.log(`| ${j.id} | ${fmt(j.time, 3)} | ${fmt(j.f0, 1)} | ${fmt(j.median, 1)} | ${fmt(j.cents, 0)} | ${h} |`);
  }
  const defaultOk = res.rows.every((r) => r.defaultMatches && r.flattenDefaultMatches);
  console.log(`\n既定 (raiseCorrections 未指定) が true と同じ: ${defaultOk ? 'はい' : 'いいえ'}`);
}
