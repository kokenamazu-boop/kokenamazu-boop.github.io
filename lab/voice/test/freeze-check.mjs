// SPDX-License-Identifier: MIT
// フリーズの確認:
//   - 高さを変える 2 つの方法 (A 補間 / B 倍音合成) の目標からの差
//   - 伸ばした音の周期的なうなりと、始まり・終わりのプチッという音
//   - 無音、ごく短い音 (0.05 秒)、端の位置などで例外・NaN が出ないこと
// 24bit/48kHz の WAV を ../voice-lab/out/freeze/ へ作る。
import fs from 'node:fs';
import path from 'node:path';
import {
  inDir, outDir, readWav, writeWavInt24, fmt, median, percentile,
} from './audio-utils.mjs';
import { analyze, analyzeFlatten } from '../dsp/pitch.js';
import { freeze } from '../dsp/freeze.js';
import {
  freezeShiftResample, freezeShiftHarmonic, measurePitchDeviation,
} from '../dsp/shift.js';

const outFreeze = path.join(outDir, 'freeze');
const SITE = { raiseCorrections: false };

function rmsAt(samples, sr, t, winSec = 0.010) {
  const c = Math.round(t * sr);
  const h = Math.round(winSec * sr / 2);
  let s = 0, n = 0;
  for (let i = Math.max(0, c - h); i < Math.min(samples.length, c + h); ++i) {
    const v = Number.isFinite(samples[i]) ? samples[i] : 0;
    s += v * v; n++;
  }
  return Math.sqrt(s / Math.max(1, n));
}

// 母音の真ん中 (自信があり、全体の中央値に近い高さが続く所の中央) と、
// わざと子音の上 (無声、または自信の低い所) を選ぶ。
export function pickPositions(wav) {
  const sr = wav.sampleRate;
  const x = wav.samples;
  const dur = x.length / sr;
  const flat = analyzeFlatten(x, x.length, sr, SITE);
  const a = analyze(x, x.length, sr, flat.inputType, SITE);
  const note = Math.round(flat.medianNote);
  const targetHz = 440 * Math.pow(2, (note - 69) / 12);
  const good = new Array(a.f0.length).fill(false);
  for (let i = 0; i < a.f0.length; ++i) {
    const t = a.times[i];
    const f = a.f0[i];
    if (f > 0 && Math.abs(1200 * Math.log2(f / targetHz)) < 80
        && a.cm[i] < 0.3 && t > 0.1 && t < dur - 0.1) {
      good[i] = true;
    }
  }
  let bestStart = 0, bestEnd = 0, s = -1;
  for (let i = 0; i <= good.length; ++i) {
    if (i < good.length && good[i]) {
      if (s < 0) s = i;
      if (i - s > bestEnd - bestStart) { bestStart = s; bestEnd = i; }
    } else {
      s = -1;
    }
  }
  const vowelIdx = Math.round((bestStart + bestEnd) / 2);
  const vowel = {
    position: a.times[vowelIdx],
    kind: 'vowel',
    rms: rmsAt(x, sr, a.times[vowelIdx]),
    cm: a.cm[vowelIdx],
    f0: a.f0[vowelIdx],
  };

  // 無声の区間 (analyzeFlatten の voiced が 0) で、音量がある所を探す。
  let cons = null;
  let segStart = -1;
  for (let i = 0; i <= flat.voiced.length; ++i) {
    const unvoiced = i < flat.voiced.length && !flat.voiced[i];
    if (unvoiced) {
      if (segStart < 0) segStart = i;
    } else if (segStart >= 0) {
      const t0 = segStart * 0.005, t1 = i * 0.005;
      let bestR = 0, bestT = (t0 + t1) / 2;
      for (let t = t0 + 0.005; t < t1; t += 0.005) {
        const r = rmsAt(x, sr, t);
        if (r > bestR) { bestR = r; bestT = t; }
      }
      if (bestR > 0.02 && (!cons || bestR > cons.rms)) {
        cons = { position: bestT, kind: 'unvoiced', rms: bestR, cm: 1, f0: 0 };
      }
      segStart = -1;
    }
  }
  // 無声の区間が無い素材は、自信の低い有声フレーム (cm > 0.35) を使う。
  if (!cons) {
    for (let i = 0; i < a.f0.length; ++i) {
      const t = a.times[i];
      if (t < 0.15 || t > dur - 0.15) continue;
      if (!(a.f0[i] > 0) || a.cm[i] <= 0.35) continue;
      const r = rmsAt(x, sr, t);
      if (r < 0.02) continue;
      let nearVoiced = false;
      for (let j = i + 1; j < Math.min(a.f0.length, i + 40); ++j) {
        if (a.f0[j] > 0 && a.cm[j] < 0.25) { nearVoiced = true; break; }
      }
      if (!nearVoiced) continue;
      const score = a.cm[i] * Math.min(r, 0.5);
      if (!cons || score > cons.score) {
        cons = {
          position: t, kind: 'lowConfidence', rms: r, cm: a.cm[i], f0: a.f0[i], score,
        };
      }
    }
  }
  if (!cons) {
    // 実声1 のように子音が無い素材は、端に近い減衰の所を使う。
    const t = Math.max(0.05, dur - 0.03);
    cons = { position: t, kind: 'fallback', rms: rmsAt(x, sr, t), cm: 0, f0: 0 };
  }
  return { note, flat, analysis: a, vowel, consonant: cons };
}

// 周期なうなり: 20ms 窓・10ms 進みの RMS を dB にして、両端 50ms を除いた
// 内側の p95-p5 (リップル dB) と、20ms〜200ms のずれの自己相関の最大値を測る。
export function measureFreeze(samples, sr) {
  const n = samples.length;
  const duration = n / sr;
  let peak = 0, energy = 0;
  for (let i = 0; i < n; ++i) {
    const v = Number.isFinite(samples[i]) ? samples[i] : 0;
    peak = Math.max(peak, Math.abs(v));
    energy += v * v;
  }
  const rms = Math.sqrt(energy / Math.max(1, n));
  const win = Math.max(16, Math.round(0.020 * sr));
  const hop = Math.max(8, Math.round(0.010 * sr));
  const half = win >> 1;
  const margin = Math.min(Math.floor(n * 0.1), Math.round(0.050 * sr));
  const env = [];
  for (let c = margin; c + half <= n - margin; c += hop) {
    let s = 0;
    for (let i = c - half; i < c + half; ++i) {
      const v = Number.isFinite(samples[i]) ? samples[i] : 0;
      s += v * v;
    }
    env.push(20 * Math.log10(Math.max(1e-9, Math.sqrt(s / win))));
  }
  let rippleDb = 0;
  let maxAutocorr = 0;
  let autocorrLagMs = 0;
  if (env.length >= 4) {
    rippleDb = percentile(env, 0.95) - percentile(env, 0.05);
    const mean = env.reduce((a, b) => a + b, 0) / env.length;
    const d = env.map((v) => v - mean);
    let denom = 0;
    for (const v of d) denom += v * v;
    if (denom > 1e-12) {
      const maxLag = Math.min(Math.floor(d.length / 2), Math.round(0.200 / 0.010));
      for (let lag = 2; lag <= maxLag; ++lag) {
        let num = 0;
        for (let i = 0; i + lag < d.length; ++i) num += d[i] * d[i + lag];
        const r = num / denom;
        if (r > maxAutocorr) { maxAutocorr = r; autocorrLagMs = lag * 10; }
      }
    }
  }
  // 1 サンプルの急な飛び (平らにする確認と同じ決め方)
  const diffs = new Float64Array(n);
  for (let i = 1; i < n; ++i) {
    const a = Number.isFinite(samples[i - 1]) ? samples[i - 1] : 0;
    const b = Number.isFinite(samples[i]) ? samples[i] : 0;
    diffs[i] = Math.abs(b - a);
  }
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; ++i) prefix[i + 1] = prefix[i] + diffs[i] * diffs[i];
  const radius = Math.round(0.005 * sr);
  const boundary = Math.round(0.010 * sr);
  const interiorDiffs = [];
  for (let i = boundary + 1; i < n - boundary; ++i) interiorDiffs.push(diffs[i]);
  const interiorP99 = percentile(interiorDiffs, 0.99);
  let interiorMax = 0;
  for (const v of interiorDiffs) if (v > interiorMax) interiorMax = v;
  let boundaryClicks = 0, totalClicks = 0;
  let startJump = 0, endJump = 0;
  for (let i = 1; i < n; ++i) {
    const a = Math.max(1, i - radius), b = Math.min(n - 1, i + radius);
    const cnt = b - a;
    const sum = prefix[b + 1] - prefix[a] - diffs[i] * diffs[i];
    const local = cnt > 0 ? Math.sqrt(Math.max(0, sum) / cnt) : 0;
    const threshold = Math.max(0.02, 8.0 * local);
    if (diffs[i] > threshold) {
      totalClicks++;
      if (i <= boundary || i >= n - boundary) boundaryClicks++;
    }
    if (i <= boundary) startJump = Math.max(startJump, diffs[i]);
    if (i >= n - boundary) endJump = Math.max(endJump, diffs[i]);
  }
  return {
    duration, rms, peak, rippleDb, maxAutocorr, autocorrLagMs,
    startJump, endJump, boundaryClicks, totalClicks,
    interiorP99Jump: interiorP99, interiorMaxJump: interiorMax,
    startRatio: interiorP99 > 0 ? startJump / interiorP99 : 0,
    endRatio: interiorP99 > 0 ? endJump / interiorP99 : 0,
    firstSample: n > 0 ? Math.abs(samples[0]) : 0,
    lastSample: n > 0 ? Math.abs(samples[n - 1]) : 0,
  };
}

function edgeCase(name, channels, sr, options, expectFrames, expectSilent = false) {
  let result = null;
  let error = null;
  let ok = true;
  try {
    result = freeze(channels, sr, options);
    const list = result.channels;
    const frames = list[0] ? list[0].length : 0;
    let finite = true;
    let peak = 0;
    for (const ch of list) {
      if (ch.length !== frames) ok = false;
      for (let i = 0; i < ch.length; ++i) {
        if (!Number.isFinite(ch[i])) finite = false;
        peak = Math.max(peak, Math.abs(ch[i]));
      }
    }
    if (frames !== expectFrames) ok = false;
    if (!finite) ok = false;
    if (expectSilent && peak > 0) ok = false;
    if (result.silent !== expectSilent) ok = false;
    return {
      name, ok, frames, expectedFrames: expectFrames, channels: list.length,
      finite, peak, silent: result.silent, error: null,
    };
  } catch (err) {
    return {
      name, ok: false, frames: null, expectedFrames: expectFrames, channels: null,
      finite: false, peak: null, silent: null, error: String(err && err.stack || err),
    };
  }
}

function runEdgeChecks() {
  const sr = 48000;
  const wav = readWav(path.join(inDir, 'real1.wav'));
  const checks = [];
  checks.push(edgeCase('無音 1.0 秒 位置 0.5 秒 長さ 1 秒',
    [new Float32Array(sr)], sr, { position: 0.5, seconds: 1.0, windowMs: 60 }, sr, true));
  checks.push(edgeCase('無音 1.0 秒 位置 0 秒 長さ 0.05 秒',
    [new Float32Array(sr)], sr, { position: 0, seconds: 0.05, windowMs: 60 }, 2400, true));
  const shortInput = [wav.samples.slice(0, Math.round(0.05 * sr))];
  checks.push(edgeCase('0.05 秒の音 位置 0.025 秒 長さ 0.05 秒',
    shortInput, sr, { position: 0.025, seconds: 0.05, windowMs: 60 }, 2400));
  checks.push(edgeCase('0.05 秒の音 位置 0 秒 長さ 0.5 秒',
    shortInput, sr, { position: 0, seconds: 0.5, windowMs: 60 }, 24000));
  checks.push(edgeCase('0.05 秒の音 位置 末尾 長さ 0.1 秒',
    shortInput, sr, { position: 0.05, seconds: 0.1, windowMs: 20 }, 4800));
  const dur = wav.samples.length / sr;
  checks.push(edgeCase('実声1 位置 0 秒 長さ 0.1 秒 幅20',
    [wav.samples], sr, { position: 0, seconds: 0.1, windowMs: 20 }, 4800));
  checks.push(edgeCase('実声1 位置 末尾 長さ 0.5 秒 幅150',
    [wav.samples], sr, { position: dur, seconds: 0.5, windowMs: 150 }, 24000));
  checks.push(edgeCase('空 (0 サンプル) 長さ 0.25 秒',
    [new Float32Array(0)], sr, { position: 0, seconds: 0.25, windowMs: 60 }, 12000, true));
  checks.push(edgeCase('長さ 0 秒',
    [wav.samples], sr, { position: 0.5, seconds: 0, windowMs: 60 }, 0, true));
  const nanInput = new Float32Array(4800);
  for (let i = 0; i < nanInput.length; ++i) nanInput[i] = i % 7 === 0 ? NaN : (i % 11 === 0 ? Infinity : Math.sin(i * 0.05) * 0.2);
  checks.push(edgeCase('NaN/Infinity を含む入力',
    [nanInput], sr, { position: 0.05, seconds: 0.05, windowMs: 60 }, 2400));
  const stereo = [wav.samples, new Float32Array(wav.samples.length)];
  checks.push(edgeCase('ステレオ (右が無音) 長さ 0.5 秒',
    stereo, sr, { position: 0.5, seconds: 0.5, windowMs: 60 }, 24000));
  checks.push(edgeCase('NaN の位置・長さ・幅 (既定値で計算)',
    [wav.samples], sr, { position: NaN, seconds: NaN, windowMs: NaN }, 5 * sr));
  return checks;
}

export function runFreezeChecks() {
  fs.mkdirSync(outFreeze, { recursive: true });
  const rows = [];
  const measurements = [];
  for (let k = 1; k <= 7; ++k) {
    const id = `real${k}`;
    const label = `実声${k}`;
    const wav = readWav(path.join(inDir, `${id}.wav`));
    const sr = wav.sampleRate;
    const pos = pickPositions(wav);
    const row = {
      id, label, note: pos.note, positions: {
        vowel: pos.vowel, consonant: pos.consonant,
      },
      freeze: null, shifts: { resample: {}, harmonic: {} },
    };

    // フリーズ (そのまま) と高さを変える A / B
    const plain = freeze(wav.channels, sr, {
      position: pos.vowel.position, seconds: 2.0, windowMs: 60,
    });
    writeWavInt24(path.join(outFreeze, `${id}_freeze.wav`), plain.samples, sr);
    row.freeze = {
      position: pos.vowel.position, seconds: 2.0, windowMs: 60,
      frames: plain.frames, peak: plain.peak, gain: plain.gain,
      metrics: measureFreeze(plain.samples, sr),
    };
    for (const [key, semitones] of [['near', 0], ['up5', 5], ['down5', -5]]) {
      for (const method of ['resample', 'harmonic']) {
        const result = method === 'resample'
          ? freezeShiftResample(wav.channels, sr, {
            position: pos.vowel.position, seconds: 2.0, windowMs: 60, semitones, raiseCorrections: false,
          })
          : freezeShiftHarmonic(wav.channels, sr, {
            position: pos.vowel.position, seconds: 2.0, windowMs: 60, semitones, raiseCorrections: false,
          });
        const targetCents = (result.targetNote != null ? result.targetNote : pos.note) * 100;
        const dev = measurePitchDeviation(result.samples, sr, targetCents, SITE);
        const suffix = method === 'resample' ? 'A' : 'B';
        writeWavInt24(path.join(outFreeze, `${id}_freeze${suffix}_${key}.wav`), result.samples, sr);
        row.shifts[method][key] = {
          shifted: result.shifted,
          targetNote: result.targetNote,
          targetHz: result.targetHz,
          ratio: result.ratio != null ? result.ratio : null,
          seconds: result.seconds,
          frames: result.frames,
          gain: result.gain,
          reductionDb: result.reductionDb != null ? result.reductionDb : 0,
          pitch: result.pitch,
          deviation: dev,
        };
      }
    }
    rows.push(row);

    // 伸ばした音のうなり・プチッの測定 (母音の真ん中と子音の上、4 つの長さ)
    for (const [where, info] of [['vowel', pos.vowel], ['consonant', pos.consonant]]) {
      for (const seconds of [0.5, 2, 5, 10]) {
        const result = freeze(wav.channels, sr, {
          position: info.position, seconds, windowMs: 60,
        });
        const m = measureFreeze(result.samples, sr);
        measurements.push({
          id, label, where, position: info.position, kind: info.kind, seconds,
          silent: result.silent, ...m,
        });
      }
    }
  }
  const edge = runEdgeChecks();
  return { rows, measurements, edge };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const res = runFreezeChecks();
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'freeze_metrics.json'), JSON.stringify(res, null, 2) + '\n');

  console.log('## 高さを変える A (補間) / B (倍音合成) の目標からの差 (cent)');
  console.log('| 素材 | 目標 | A 近い | A +5 | A -5 | B 近い | B +5 | B -5 |');
  console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const r of res.rows) {
    const cell = (method, key) => {
      const d = r.shifts[method][key].deviation;
      return `${fmt(d.medianSignedCents, 2)} (${fmt(d.within10Pct, 0)}%)`;
    };
    console.log(`| ${r.label} | ${r.note} | ${cell('resample', 'near')} | ${cell('resample', 'up5')} | ${cell('resample', 'down5')} | ${cell('harmonic', 'near')} | ${cell('harmonic', 'up5')} | ${cell('harmonic', 'down5')} |`);
  }

  console.log('\n## うなり・プチッ (母音の真ん中 / 子音の上 × 0.5 / 2 / 5 / 10 秒)');
  console.log('| 素材 | 位置 | 位置秒 | 長さ | リップル dB | 自己相関 (周期ms) | 始まりΔ/内側p99 | 終わりΔ/内側p99 | 先頭・末尾の絶対値 | 境界プチッ | 全体プチッ |');
  console.log('| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const m of res.measurements) {
    const where = m.where === 'vowel' ? '母音' : (m.kind === 'fallback' ? '子音なし (端)' : '子音');
    console.log(`| ${m.label} | ${where} | ${fmt(m.position, 3)} | ${m.seconds} 秒 | ${fmt(m.rippleDb, 3)} | ${fmt(m.maxAutocorr, 3)} (${m.autocorrLagMs} ms) | ${fmt(m.startRatio, 2)} (${fmt(m.startJump, 3)}) | ${fmt(m.endRatio, 2)} (${fmt(m.endJump, 3)}) | ${fmt(m.firstSample, 5)} / ${fmt(m.lastSample, 5)} | ${m.boundaryClicks} | ${m.totalClicks} |`);
  }

  console.log('\n## 端の確認');
  for (const e of res.edge) {
    console.log(`- ${e.name}: ${e.ok ? 'OK' : 'NG'} (長さ ${e.frames}/${e.expectedFrames}, チャンネル ${e.channels}, 有限 ${e.finite}, 最大 ${fmt(e.peak, 4)}, 無音扱い ${e.silent}${e.error ? ', ' + e.error : ''})`);
  }
  const ng = res.edge.filter((e) => !e.ok);
  if (ng.length) process.exitCode = 1;
}
