// SPDX-License-Identifier: AGPL-3.0-only
// 短い音声 (0.06 / 0.10 / 0.15 / 0.20 / 0.30 / 0.50 秒) を
// 既定の analyzeFlatten と analyzeShort に通して比べる。
import fs from 'node:fs';
import path from 'node:path';
import {
  inDir, outDir, readWav, hzToCents, median, fmt,
} from './audio-utils.mjs';
import { analyzeFlatten, analyzeShort } from '../dsp/pitch.js';

const SR = 48000;
const LENGTHS = [0.06, 0.10, 0.15, 0.20, 0.30, 0.50];

function makeSyntheticVowel(sr = SR, duration = 1.0, f0 = 180) {
  const n = Math.round(duration * sr);
  const out = new Float32Array(n);
  // フォルマントをまねた倍音の強さ (一定の合成母音)
  const amps = [1.0, 0.75, 0.55, 0.42, 0.30, 0.22, 0.16, 0.12, 0.09, 0.07];
  const scale = 0.55 / amps.reduce((a, b) => a + b, 0);
  for (let i = 0; i < n; ++i) {
    const ph = 2 * Math.PI * f0 * i / sr;
    let v = 0;
    for (let k = 0; k < amps.length; ++k) v += amps[k] * Math.sin((k + 1) * ph);
    out[i] = scale * v;
  }
  return out;
}

function summarize(result, refCents) {
  const total = result.pitchCents.length;
  let voiced = 0, correct = 0;
  const absErrors = [];
  for (let i = 0; i < total; ++i) {
    if (!result.voiced[i]) continue;
    voiced++;
    const ref = refCents(i);
    if (!(ref > 0)) continue;
    const err = result.pitchCents[i] - ref;
    absErrors.push(Math.abs(err));
    if (Math.abs(err) <= 50) correct++;
  }
  return {
    grid: total,
    voicedPct: total ? 100 * voiced / total : NaN,
    correctPct: total ? 100 * correct / total : NaN,
    medianAbsCents: median(absErrors),
  };
}

export function runShortTest() {
  const rows = [];
  const vowel = makeSyntheticVowel(SR, 1.0, 180);
  const real = readWav(path.join(inDir, 'real1.wav'));
  const realFullFlat = analyzeFlatten(real.samples, real.samples.length, real.sampleRate);
  const realStartSample = Math.round(1.0 * SR);
  const vowelStartSample = Math.round(0.20 * SR);
  const vowelRef = hzToCents(180);

  for (const length of LENGTHS) {
    const n = Math.round(length * SR);
    const vClip = vowel.subarray(vowelStartSample, vowelStartSample + n);
    const rClip = real.samples.subarray(realStartSample, realStartSample + n);

    const vDefault = analyzeFlatten(vClip, n, SR);
    const vShort = analyzeShort(vClip, SR);
    const vStats = summarize(vShort, () => vowelRef);
    const vDefaultStats = summarize(vDefault, () => vowelRef);

    const rDefault = analyzeFlatten(rClip, n, SR);
    const rShort = analyzeShort(rClip, SR);
    const rStartGrid = Math.round(realStartSample / (SR * 0.005));
    const rRefAt = (i) => {
      // 元の音声を既定の解析に通したときの、同じ時刻の音程 (cent)
      const j = rStartGrid + i;
      if (j < 0 || j >= realFullFlat.pitchCents.length) return 0;
      return realFullFlat.voiced[j] ? realFullFlat.pitchCents[j] : 0;
    };
    const rStats = summarize(rShort, rRefAt);
    const rDefaultStats = summarize(rDefault, rRefAt);

    rows.push({
      length,
      synth: {
        defaultState: vDefault.state,
        shortState: vShort.state,
        defaultVoicedPct: vDefaultStats.voicedPct,
        defaultCorrectPct: vDefaultStats.correctPct,
        ...vStats,
      },
      real1: {
        defaultState: rDefault.state,
        shortState: rShort.state,
        defaultVoicedPct: rDefaultStats.voicedPct,
        defaultCorrectPct: rDefaultStats.correctPct,
        ...rStats,
      },
    });
  }
  return rows;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const rows = runShortTest();
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'short_audio.json'), JSON.stringify(rows, null, 2) + '\n');
  for (const key of ['synth', 'real1']) {
    console.log(key === 'synth' ? '\n### 合成母音 (180 Hz)' : '\n### 実声1');
    console.log('| 長さ (秒) | 既定 state | analyzeShort state | 有声率 | 正しく読めた割合 | 誤差中央値 | 既定の有声率 | 既定の正解割合 |');
    console.log('| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: |');
    for (const r of rows) {
      const s = r[key];
      console.log(`| ${fmt(r.length, 2)} | ${s.defaultState} | ${s.shortState} | ${fmt(s.voicedPct, 1)}% | ${fmt(s.correctPct, 1)}% | ${fmt(s.medianAbsCents, 2)} cent | ${fmt(s.defaultVoicedPct, 1)}% | ${fmt(s.defaultCorrectPct, 1)}% |`);
    }
  }
}
