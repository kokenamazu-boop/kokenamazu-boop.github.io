// SPDX-License-Identifier: AGPL-3.0-only
// 正解の分かる合成音を作り、読み取った高さと自信 (cm / corrected) を集計する。
import fs from 'node:fs';
import path from 'node:path';
import {
  synDir, outDir, writeWavFloat32, hzToCents, median, percentile,
  mulberry32, fmt,
} from './audio-utils.mjs';
import { analyze, analyzeFlatten } from '../dsp/pitch.js';

const SR = 48000;

function applyFade(buf, from, to, fadeSamples, sr) {
  const n = to - from;
  const f = Math.min(fadeSamples, Math.floor(n / 2));
  for (let i = 0; i < f; ++i) {
    const g = 0.5 - 0.5 * Math.cos(Math.PI * i / f);
    buf[from + i] *= g;
    buf[to - 1 - i] *= g;
  }
}

function toneBuffer(spec) {
  const {
    duration, f0At, harmonics, amp = 0.55, onset = 0.0, end = duration,
    fadeSeconds = 0.010, sr = SR,
  } = spec;
  const n = Math.round(duration * sr);
  const out = new Float32Array(n);
  const sumAbs = harmonics.reduce((s, a) => s + Math.abs(a), 0) || 1;
  const scale = amp / sumAbs;
  const from = Math.round(onset * sr);
  const to = Math.min(n, Math.round(end * sr));
  let phase = 0;
  for (let i = from; i < to; ++i) {
    const t = i / sr;
    const f = f0At(t);
    phase += 2 * Math.PI * f / sr;
    let v = 0;
    for (let k = 0; k < harmonics.length; ++k) {
      v += harmonics[k] * Math.sin((k + 1) * phase);
    }
    out[i] = scale * v;
  }
  applyFade(out, from, to, Math.round(fadeSeconds * sr), sr);
  return out;
}

function addNoise(buf, fromSeconds, toSeconds, amp, seed, sr = SR) {
  const rng = mulberry32(seed);
  const from = Math.round(fromSeconds * sr);
  const to = Math.min(buf.length, Math.round(toSeconds * sr));
  for (let i = from; i < to; ++i) buf[i] += amp * (rng() * 2 - 1);
}

function sawHarmonics(k) {
  return Array.from({ length: k }, (_, i) => 1 / (i + 1));
}

export const SYNTHS = [
  {
    id: 'const100', label: '一定 100 Hz', duration: 1.5,
    f0At: () => 100, harmonics: sawHarmonics(8), amp: 0.6,
    truth: (t) => (t >= 0 && t <= 1.5 ? 100 : null), toneStart: 0, toneEnd: 1.5,
  },
  {
    id: 'const220', label: '一定 220 Hz', duration: 1.5,
    f0At: () => 220, harmonics: sawHarmonics(8), amp: 0.6,
    truth: (t) => (t >= 0 && t <= 1.5 ? 220 : null), toneStart: 0, toneEnd: 1.5,
  },
  {
    id: 'const440', label: '一定 440 Hz', duration: 1.5,
    f0At: () => 440, harmonics: sawHarmonics(6), amp: 0.6,
    truth: (t) => (t >= 0 && t <= 1.5 ? 440 : null), toneStart: 0, toneEnd: 1.5,
  },
  {
    id: 'const800', label: '一定 800 Hz', duration: 1.5,
    f0At: () => 800, harmonics: sawHarmonics(5), amp: 0.6,
    truth: (t) => (t >= 0 && t <= 1.5 ? 800 : null), toneStart: 0, toneEnd: 1.5,
  },
  {
    id: 'vibrato', label: 'ビブラート 220 Hz ±50 cent 5.5 Hz', duration: 1.5,
    f0At: (t) => 220 * 2 ** ((50 * Math.sin(2 * Math.PI * 5.5 * t)) / 1200),
    harmonics: sawHarmonics(6), amp: 0.6,
    truth: (t) => (t >= 0 && t <= 1.5
      ? 220 * 2 ** ((50 * Math.sin(2 * Math.PI * 5.5 * t)) / 1200) : null),
    toneStart: 0, toneEnd: 1.5,
  },
  {
    id: 'rise', label: 'なめらかに上昇 150→300 Hz (2 秒)', duration: 2.0,
    f0At: (t) => 150 * 2 ** (t / 2.0),
    harmonics: sawHarmonics(6), amp: 0.6,
    truth: (t) => (t >= 0 && t <= 2.0 ? 150 * 2 ** (t / 2.0) : null),
    toneStart: 0, toneEnd: 2.0,
  },
  {
    id: 'weak_fund', label: '基音が弱く 2・3 倍音が強い 220 Hz', duration: 1.5,
    f0At: () => 220, harmonics: [0.08, 0.55, 0.40, 0.15, 0.08, 0.04], amp: 0.75,
    truth: (t) => (t >= 0 && t <= 1.5 ? 220 : null), toneStart: 0, toneEnd: 1.5,
  },
  {
    id: 'noise_head', label: '頭に雑音 0.30 秒 + 300 Hz', duration: 1.5,
    f0At: () => 300, harmonics: sawHarmonics(6), amp: 0.45,
    onset: 0.30, end: 1.5, noiseHead: { to: 0.30, amp: 0.14, seed: 20261222 },
    truth: (t) => (t >= 0.30 && t <= 1.5 ? 300 : null), toneStart: 0.30, toneEnd: 1.5,
  },
  {
    id: 'noise_only', label: '雑音だけ', duration: 1.5,
    noiseOnly: { amp: 0.20, seed: 12345 },
    truth: () => null, toneStart: null, toneEnd: null,
  },
];

export function generateSynthetic(spec, sr = SR) {
  let samples;
  if (spec.noiseOnly) {
    samples = new Float32Array(Math.round(spec.duration * sr));
    addNoise(samples, 0, spec.duration, spec.noiseOnly.amp, spec.noiseOnly.seed, sr);
  } else {
    samples = toneBuffer({ ...spec, sr });
    if (spec.noiseHead) {
      addNoise(samples, 0, spec.noiseHead.to, spec.noiseHead.amp, spec.noiseHead.seed, sr);
    }
  }
  return { sampleRate: sr, samples };
}

export function writeSyntheticFiles(sr = SR) {
  fs.mkdirSync(synDir, { recursive: true });
  const written = [];
  for (const spec of SYNTHS) {
    const { samples } = generateSynthetic(spec, sr);
    const file = path.join(synDir, `synth_${spec.id}.wav`);
    writeWavFloat32(file, samples, sr, 1);
    written.push({ id: spec.id, file, samples: samples.length });
  }
  return written;
}

export function evaluateSynthetic(sr = SR) {
  const rows = [];
  for (const spec of SYNTHS) {
    const { samples } = generateSynthetic(spec, sr);
    const n = samples.length;
    const duration = n / sr;
    const flat = analyzeFlatten(samples, n, sr);
    const analysis = analyze(samples, n, sr, flat.inputType);
    const truthErrors = [];
    const truthCm = [];
    let truthTotal = 0, truthVoiced = 0, truthCorrected = 0;
    const unvoicedCm = [];
    const voicedCm = [];
    const correctedAll = [];
    for (let i = 0; i < analysis.times.length; ++i) {
      const t = analysis.times[i];
      const isV = analysis.f0[i] > 0;
      if (isV) voicedCm.push(analysis.cm[i]); else unvoicedCm.push(analysis.cm[i]);
      if (analysis.corrected[i]) correctedAll.push(1);
      const truth = spec.truth(t);
      if (truth == null) continue;
      if (t < spec.toneStart + 0.05 - 1e-9 || t > spec.toneEnd - 0.05 + 1e-9) continue;
      truthTotal++;
      if (!isV) continue;
      truthVoiced++;
      if (analysis.corrected[i]) truthCorrected++;
      truthErrors.push(1200 * Math.log2(analysis.f0[i] / truth));
      truthCm.push(analysis.cm[i]);
    }
    const absErr = truthErrors.map(Math.abs);
    const pct = (num, den) => (den > 0 ? 100 * num / den : NaN);
    let octave = 0, over50 = 0;
    for (const e of absErr) {
      if (e > 50) over50++;
      if (e >= 600) octave++;
    }
    // 頭の雑音や雑音だけの区間の誤検出
    let noiseTotal = 0, noiseVoiced = 0;
    const noiseCms = [];
    if (spec.id === 'noise_only') {
      for (let i = 0; i < analysis.times.length; ++i) {
        const t = analysis.times[i];
        if (t < 0.05 || t > duration - 0.05) continue;
        noiseTotal++;
        if (analysis.f0[i] > 0) { noiseVoiced++; noiseCms.push(analysis.cm[i]); }
      }
    } else if (spec.noiseHead) {
      for (let i = 0; i < analysis.times.length; ++i) {
        const t = analysis.times[i];
        if (t < 0.03 || t > spec.noiseHead.to - 0.03) continue;
        noiseTotal++;
        if (analysis.f0[i] > 0) { noiseVoiced++; noiseCms.push(analysis.cm[i]); }
      }
    }
    rows.push({
      id: spec.id,
      label: spec.label,
      inputType: flat.inputType,
      state: flat.state,
      truthFrames: truthTotal,
      voicedFrames: truthVoiced,
      readPct: pct(truthVoiced, truthTotal),
      unvoicedPct: pct(truthTotal - truthVoiced, truthTotal),
      medianAbsCents: median(absErr),
      p90AbsCents: percentile(absErr, 0.9),
      maxAbsCents: absErr.length ? Math.max(...absErr) : NaN,
      over50Pct: pct(over50, absErr.length),
      octavePct: pct(octave, absErr.length),
      correctedVoicedPct: pct(truthCorrected, truthVoiced),
      cmVoicedMedian: median(truthCm),
      cmVoicedP10: percentile(truthCm, 0.1),
      cmVoicedP90: percentile(truthCm, 0.9),
      cmUnvoicedMedian: median(unvoicedCm),
      noiseFrames: noiseTotal,
      noiseVoicedPct: pct(noiseVoiced, noiseTotal),
      cmNoiseVoicedMedian: median(noiseCms),
    });
  }
  return rows;
}

function table(rows) {
  const lines = [];
  lines.push('| 合成音 | 選んだ種類 | 真の有声フレーム | 読めた割合 | 誤差中央値 | 50 cent 超 | 1 octave 外れ | 補正が掛かった割合 | cm 中央値 (有声) |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const r of rows) {
    lines.push(`| ${r.label} | ${r.inputType} | ${r.truthFrames} | ${fmt(r.readPct, 1)}% | ${fmt(r.medianAbsCents, 1)} cent | ${fmt(r.over50Pct, 2)}% | ${fmt(r.octavePct, 2)}% | ${fmt(r.correctedVoicedPct, 1)}% | ${fmt(r.cmVoicedMedian, 3)} |`);
  }
  return lines.join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const written = writeSyntheticFiles(SR);
  const rows = evaluateSynthetic(SR);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'synthetic_eval.json'), JSON.stringify({ rows, written }, null, 2) + '\n');
  console.log(table(rows));
  console.log('\n雑音だけ・頭の雑音の誤検出:');
  for (const r of rows) {
    if (r.noiseFrames > 0) {
      console.log(`- ${r.label}: 雑音の有声判定 ${fmt(r.noiseFrames ? r.noiseVoicedPct : NaN, 1)}% (${r.noiseFrames} フレーム), 無声の cm 中央値 ${fmt(r.cmUnvoicedMedian, 3)}`);
    }
  }
  console.log(`\nWAV 出力: ${written.length} 本 (${synDir})`);
}
