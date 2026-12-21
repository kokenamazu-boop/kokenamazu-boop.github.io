// SPDX-License-Identifier: AGPL-3.0-only
// 平らにする処理の確認:
//   - 24bit/48kHz の WAV を ../voice-lab/out/flatten/ へ作る
//   - 平らになっているか (サイトの設定で検出し直す)
//   - ガビガビになっていないか (倍音の外のエネルギー、1 サンプルの飛び、最大音量)
//   - 自信の低い所の判定と、shiftOctave、強さ 0%、無音・雑音・短い音
import fs from 'node:fs';
import path from 'node:path';
import {
  inDir, synDir, outDir, readWav, writeWavInt24, fmt, median,
} from './audio-utils.mjs';
import { analyze, analyzeFlatten, fft } from '../dsp/pitch.js';
import { flatten, shiftOctave } from '../dsp/flatten.js';
import { SYNTHS, writeSyntheticFiles } from './synthetic.mjs';
import { materialList, targetNoteFor } from './compare-flatten.mjs';

const TWO_PI = 2 * Math.PI;
const outFlatten = path.join(outDir, 'flatten');

function siteAnalysis(samples, sr) {
  const flat = analyzeFlatten(samples, samples.length, sr, { raiseCorrections: false });
  const type = flat.inputType;
  const analysis = analyze(samples, samples.length, sr, type, { raiseCorrections: false });
  return { flat, analysis, type, note: targetNoteFor(flat) };
}

function f0AtFrom(analysis) {
  const times = analysis.times || [];
  const f0 = analysis.f0 || [];
  if (!times.length) return () => 0;
  return (seconds) => {
    if (seconds <= times[0]) return f0[0];
    if (seconds >= times[times.length - 1]) return f0[f0.length - 1];
    let lo = 0, hi = times.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (times[mid] <= seconds) lo = mid + 1;
      else hi = mid;
    }
    const i = Math.min(times.length - 1, Math.max(1, lo));
    const t0 = times[i - 1], t1 = times[i];
    const a = (seconds - t0) / Math.max(1e-9, t1 - t0);
    return f0[i - 1] + (f0[i] - f0[i - 1]) * a;
  };
}

// 目標からの差 (声のフレーム、音の区切りの前後 30ms を除く)
function pitchFlatness(targetFlat, note, boundaries) {
  const targetCents = note * 100;
  const devs = [];
  for (let i = 0; i < targetFlat.voiced.length; ++i) {
    if (!targetFlat.voiced[i]) continue;
    const t = i * targetFlat.hopSeconds;
    let nearBoundary = false;
    for (const s of boundaries) {
      if (Math.abs(t - s) <= 0.030 + 1e-9) { nearBoundary = true; break; }
    }
    if (nearBoundary) continue;
    devs.push(Math.abs(targetFlat.pitchCents[i] - targetCents));
  }
  if (devs.length === 0) return { frames: 0, medianCents: NaN, within10Pct: NaN };
  return {
    frames: devs.length,
    medianCents: median(devs),
    within10Pct: 100 * devs.filter((d) => d <= 10).length / devs.length,
  };
}

// 300〜2000Hz で、倍音の ±30Hz の外に出たエネルギーの割合 (dB)
function harmonicOutsideDb(samples, sr, analysis) {
  const n = 2048, hop = 1024;
  const win = new Float64Array(n);
  for (let i = 0; i < n; ++i) win[i] = 0.5 - 0.5 * Math.cos(TWO_PI * i / (n - 1));
  const re = new Float64Array(n), im = new Float64Array(n);
  const f0At = f0AtFrom(analysis);
  const df = sr / n;
  let outside = 0, total = 0;
  for (let s0 = 0; s0 < samples.length; s0 += hop) {
    const start = s0 - (n >> 1);
    for (let i = 0; i < n; ++i) {
      const idx = start + i;
      re[i] = idx >= 0 && idx < samples.length ? win[i] * samples[idx] : 0;
      im[i] = 0;
    }
    fft(re, im, false);
    const f0 = f0At(s0 / sr);
    const j0 = Math.max(1, Math.ceil(300 / df));
    const j1 = Math.min((n >> 1) - 1, Math.floor(2000 / df));
    const harmonics = [];
    if (f0 > 0) {
      const maxM = Math.floor((2030 + 30) / f0);
      for (let m = 1; m <= maxM && m <= 200; ++m) harmonics.push(m * f0);
    }
    for (let j = j0; j <= j1; ++j) {
      const p = re[j] * re[j] + im[j] * im[j];
      total += p;
      const freq = j * df;
      let inside = false;
      if (f0 > 0) {
        const m = Math.round(freq / f0);
        if (m >= 1 && Math.abs(freq - m * f0) <= 30.0) inside = true;
      }
      if (!inside) outside += p;
    }
  }
  return total > 0 ? 10 * Math.log10(Math.max(1e-30, outside / total)) : -Infinity;
}

// 1 サンプルの急な飛び。前後 5ms の平均的な変化の 8 倍を超え、0.02 を超える所。
function clickCount(samples) {
  const n = samples.length;
  const diffs = new Float64Array(n);
  for (let i = 1; i < n; ++i) diffs[i] = Math.abs(samples[i] - samples[i - 1]);
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; ++i) prefix[i + 1] = prefix[i] + diffs[i] * diffs[i];
  let count = 0;
  const radius = 240;
  for (let i = 1; i < n; ++i) {
    const a = Math.max(1, i - radius), b = Math.min(n - 1, i + radius);
    const cnt = b - a;
    let sum = prefix[b + 1] - prefix[a] - diffs[i] * diffs[i];
    const local = cnt > 0 ? Math.sqrt(Math.max(0, sum) / cnt) : 0;
    const threshold = Math.max(0.02, 8.0 * local);
    if (diffs[i] > threshold) ++count;
  }
  return count;
}

function peakOf(samples) {
  let p = 0;
  for (let i = 0; i < samples.length; ++i) p = Math.max(p, Math.abs(samples[i]));
  return p;
}

// 自信の低い所の判定に使う特徴と候補の決め方 (実声 1〜7、サイトの設定)
function evaluateUncertainRules() {
  const series = [];
  for (let r = 1; r <= 7; ++r) {
    const wav = readWav(path.join(inDir, `real${r}.wav`));
    const s = siteAnalysis(wav.samples, wav.sampleRate);
    const times = s.analysis.times, f0 = s.analysis.f0, cm = s.analysis.cm;
    const n = f0.length;
    for (let i = 0; i < n; ++i) {
      if (!(f0[i] > 0)) continue;
      const around = [];
      for (let j = 0; j < n; ++j) {
        if (f0[j] > 0 && Math.abs(times[j] - times[i]) <= 0.2 + 1e-9) around.push(f0[j]);
      }
      around.sort((a, b) => a - b);
      const m = around.length;
      const med = m % 2 === 1 ? around[m >> 1] : 0.5 * (around[(m >> 1) - 1] + around[m >> 1]);
      const localDev = Math.abs(1200 * Math.log2(f0[i] / med));
      const prev = i > 0 && f0[i - 1] > 0 ? Math.abs(1200 * Math.log2(f0[i] / f0[i - 1])) : 0;
      const next = i + 1 < n && f0[i + 1] > 0 ? Math.abs(1200 * Math.log2(f0[i] / f0[i + 1])) : 0;
      const neighbour = Math.max(prev, next);
      const centre = Math.round(times[i] * wav.sampleRate);
      let e = 0;
      const win = 384;
      for (let k = 0; k < win; ++k) {
        const idx = centre - (win >> 1) + k;
        if (idx >= 0 && idx < wav.samples.length) e += wav.samples[idx] * wav.samples[idx];
      }
      const rms = Math.sqrt(e / win);
      series.push({ real: r, i, cm: cm[i], rms, neighbour, localDev, jump: localDev > 700 });
    }
  }
  const rules = [
    { name: 'cm > 0.5 (YIN の谷の深さだけ)', fn: (x) => x.cm > 0.5 },
    { name: 'cm > 0.3 (YIN の谷の深さだけ)', fn: (x) => x.cm > 0.3 },
    { name: '音量 rms < 0.05 (小さい所だけ)', fn: (x) => x.rms < 0.05 },
    { name: '前後 1 フレームとの差 > 300 cent (急な段差だけ)', fn: (x) => x.neighbour > 300 },
    { name: '前後 0.2 秒の中央値との差 > 500 cent (選ぶ前の候補)', fn: (x) => x.localDev > 500 },
    { name: '前後 0.2 秒の中央値との差 > 600 cent (選ぶ前の候補)', fn: (x) => x.localDev > 600 },
    { name: '前後 0.2 秒の中央値との差 > 700 cent (採用)', fn: (x) => x.localDev > 700 },
    { name: '中央値との差 > 500 cent かつ (cm > 0.2 または rms < 0.05)', fn: (x) => x.localDev > 500 && (x.cm > 0.2 || x.rms < 0.05) },
    { name: '中央値との差 > 600 cent かつ cm > 0.1', fn: (x) => x.localDev > 600 && x.cm > 0.1 },
  ];
  const totalJumps = series.filter((x) => x.jump).length;
  const totalGood = series.length - totalJumps;
  const results = rules.map((rule) => {
    let tp = 0, fn = 0, fp = 0;
    for (const x of series) {
      const flag = rule.fn(x);
      if (x.jump) { if (flag) ++tp; else ++fn; } else if (flag) ++fp;
    }
    return {
      name: rule.name, jumps: totalJumps, good: totalGood, tp, fn, fp,
      recallPct: 100 * tp / totalJumps,
      precisionPct: tp + fp > 0 ? 100 * tp / (tp + fp) : NaN,
      falseMaskPct: 100 * fp / totalGood,
    };
  });
  // 採用した決め方で、素材ごとに印を付くフレーム数
  const perMaterial = [];
  for (let r = 1; r <= 7; ++r) {
    const rows = series.filter((x) => x.real === r);
    perMaterial.push({
      id: `real${r}`,
      voiced: rows.length,
      jumps: rows.filter((x) => x.jump).length,
      flagged: rows.filter((x) => x.localDev > 700).length,
    });
  }
  return { results, perMaterial };
}

function testShiftOctave() {
  const wav = readWav(path.join(synDir, 'synth_const440.wav'));
  const s = siteAnalysis(wav.samples, wav.sampleRate);
  const originalF0 = Array.from(s.analysis.f0);
  const up = shiftOctave(s.analysis, 0.4, 0.7, +1);
  const down = shiftOctave(s.analysis, 0.4, 0.7, -1);
  let inside = 0, upOk = 0, downOk = 0, outsideSame = 0, outsideTotal = 0;
  for (let i = 0; i < originalF0.length; ++i) {
    const t = s.analysis.times[i];
    if (t >= 0.4 - 1e-9 && t <= 0.7 + 1e-9) {
      ++inside;
      if (Math.abs(up.f0[i] - originalF0[i] * 2) <= 1e-6 * originalF0[i]) ++upOk;
      if (Math.abs(down.f0[i] - originalF0[i] * 0.5) <= 1e-6 * originalF0[i]) ++downOk;
    } else {
      ++outsideTotal;
      if (up.f0[i] === originalF0[i] && down.f0[i] === originalF0[i]) ++outsideSame;
    }
  }
  const unchangedOriginal = s.analysis.f0.every((v, i) => v === originalF0[i]);
  const rUp = flatten(wav.samples, wav.sampleRate, up, { note: s.note, strength: 1 });
  const rDown = flatten(wav.samples, wav.sampleRate, down, { note: s.note, strength: 1 });
  const finite = (arr) => Array.from(arr).every(Number.isFinite);
  const flatUp = analyzeFlatten(rUp.samples, rUp.samples.length, wav.sampleRate, { raiseCorrections: false });
  const devUp = [];
  for (let i = 0; i < flatUp.voiced.length; ++i) {
    if (flatUp.voiced[i]) devUp.push(Math.abs(flatUp.pitchCents[i] - s.note * 100));
  }
  return {
    frames: originalF0.length, inside, upExact: upOk, downExact: downOk,
    outsideTotal, outsideSame, originalUnchanged: unchangedOriginal,
    flattenUpFinite: finite(rUp.samples), flattenDownFinite: finite(rDown.samples),
    flattenUpLen: rUp.samples.length, flattenDownLen: rDown.samples.length,
    flattenUpMedianDevCents: median(devUp),
  };
}

function testEdgeCases() {
  const checks = [];
  const check = (name, samples, sr, note, strength, expectIdentical) => {
    let ok = true, error = null, result = null;
    try {
      const s = siteAnalysis(samples, sr);
      const analysis = s.analysis;
      result = flatten(samples, sr, analysis, { note: note != null ? note : s.note, strength });
      if (result.samples.length !== samples.length) ok = false;
      if (!Array.from(result.samples).every(Number.isFinite)) ok = false;
      if (!expectIdentical && peakOf(result.samples) > 1.000001) ok = false;
      if (expectIdentical) {
        for (let i = 0; i < samples.length; ++i) {
          if (Object.is(result.samples[i], samples[i]) === false
              && result.samples[i] !== samples[i]) { ok = false; break; }
        }
      }
    } catch (err) {
      ok = false;
      error = String(err && err.stack || err);
    }
    checks.push({
      name, length: samples.length, ok, error,
      finite: result ? Array.from(result.samples).every(Number.isFinite) : false,
      peak: result ? peakOf(result.samples) : null,
      reductionDb: result ? result.reductionDb : null,
    });
  };
  const wav = readWav(path.join(inDir, 'real1.wav'));
  check('実声1 強さ 0%', wav.samples, wav.sampleRate, null, 0.0, true);
  const wav5 = readWav(path.join(inDir, 'real5.wav'));
  check('実声5 強さ 0% (元が 1.0 超)', wav5.samples, wav5.sampleRate, null, 0.0, true);
  check('無音 1.0 秒', new Float32Array(48000), 48000, 60, 1.0, false);
  check('無音 1.0 秒 強さ 0%', new Float32Array(48000), 48000, 60, 0.0, true);
  const noise = readWav(path.join(synDir, 'synth_noise_only.wav'));
  check('雑音だけ 強さ 100%', noise.samples, noise.sampleRate, 60, 1.0, false);
  const tone = readWav(path.join(synDir, 'synth_const220.wav'));
  for (const sec of [0.1, 0.2]) {
    const cut = tone.samples.slice(0, Math.round(sec * tone.sampleRate));
    check(`短い音 ${sec.toFixed(1)} 秒`, cut, tone.sampleRate, 57, 1.0, false);
    check(`短い音 ${sec.toFixed(1)} 秒 強さ 0%`, cut, tone.sampleRate, 57, 0.0, true);
  }
  check('空 (0 サンプル)', new Float32Array(0), 48000, 60, 1.0, true);
  // 1.0 を超えた時だけ全体を下げる確認: 元の音を 3 倍にした所へ、
  // 自信の低いフレーム (f0 を 2 倍にした所) を残して平らにする。
  try {
    const loud = new Float32Array(tone.samples.length);
    for (let i = 0; i < tone.samples.length; ++i) loud[i] = tone.samples[i] * 3.0;
    const s = siteAnalysis(loud, tone.sampleRate);
    const modified = {
      ...s.analysis,
      f0: Array.from(s.analysis.f0),
    };
    for (let i = 0; i < modified.f0.length; ++i) {
      const t = modified.times[i];
      if (t >= 0.60 && t <= 0.64 && modified.f0[i] > 0) modified.f0[i] *= 2;
    }
    const r = flatten(loud, tone.sampleRate, modified,
      { note: s.note, strength: 1.0, keepUncertain: true });
    const finite = Array.from(r.samples).every(Number.isFinite);
    const peak = peakOf(r.samples);
    checks.push({
      name: '1.0 超えの全体低減 (自信の低い所を残した時)',
      length: loud.length,
      ok: r.samples.length === loud.length && finite && peak <= 1.000001
        && r.gain < 1.0 && r.reductionDb > 0.0,
      error: null, finite, peak,
      reductionDb: r.reductionDb,
    });
  } catch (err) {
    checks.push({
      name: '1.0 超えの全体低減 (自信の低い所を残した時)',
      length: tone.samples.length, ok: false, error: String(err && err.stack || err),
      finite: false, peak: null, reductionDb: null,
    });
  }
  return checks;
}

export function runFlattenChecks() {
  writeSyntheticFiles(48000);
  fs.mkdirSync(outFlatten, { recursive: true });
  const items = materialList();
  const rows = [];

  // 1) 音を作って置く
  for (const item of items) {
    const wav = readWav(item.file);
    const s = siteAnalysis(wav.samples, wav.sampleRate);
    const note = s.note;
    const makeSite = (opts) => flatten(wav.samples, wav.sampleRate, s.analysis, opts);
    const variants = {
      original: { result: { samples: wav.samples, gain: 1, reductionDb: 0 }, label: '元の音' },
      flat100: { result: makeSite({ note, strength: 1.0 }), label: 'いちばん近い音・強さ 100%' },
      flat50: { result: makeSite({ note, strength: 0.5 }), label: 'いちばん近い音・強さ 50%' },
      up5: { result: makeSite({ note: note + 5, strength: 1.0 }), label: '5半音上' },
      down5: { result: makeSite({ note: note - 5, strength: 1.0 }), label: '5半音下' },
      keep100: { result: makeSite({ note, strength: 1.0, keepUncertain: true }), label: '自信の低い所を残した 100%' },
    };
    // VST の設定の検出で作る 100%
    const flatVst = analyzeFlatten(wav.samples, wav.samples.length, wav.sampleRate,
      { raiseCorrections: true });
    const vstNote = targetNoteFor(flatVst);
    const analysisVst = analyze(wav.samples, wav.samples.length, wav.sampleRate,
      flatVst.inputType, { raiseCorrections: true });
    variants.flat100vst = {
      result: flatten(wav.samples, wav.sampleRate, analysisVst, { note: vstNote, strength: 1.0 }),
      label: 'いちばん近い音・強さ 100% (VST の設定)',
    };
    for (const [key, v] of Object.entries(variants)) {
      writeWavInt24(path.join(outFlatten, `${item.id}_${key}.wav`), v.result.samples, wav.sampleRate);
    }

    // 2) 平らになっているか (サイトの設定で検出し直す)
    const analyzeOut = (samples) => analyzeFlatten(samples, samples.length, wav.sampleRate,
      { raiseCorrections: false });
    const originalFlat = s.flat;
    const flat100Flat = analyzeOut(variants.flat100.result.samples);
    const flatnessOriginal = pitchFlatness(originalFlat, note, originalFlat.noteStarts);
    const flatnessOut = pitchFlatness(flat100Flat, note, originalFlat.noteStarts);

    // 3) ガビガビになっていないか
    const siteOut = siteAnalysis(variants.flat100.result.samples, wav.sampleRate);
    const origHarm = harmonicOutsideDb(wav.samples, wav.sampleRate, s.analysis);
    const outHarm = harmonicOutsideDb(variants.flat100.result.samples, wav.sampleRate, siteOut.analysis);
    rows.push({
      id: item.id, label: item.label, type: s.type, note,
      flatness: { original: flatnessOriginal, flattened: flatnessOut },
      harmonicsOutsideDb: { original: origHarm, flattened: outHarm },
      clicks: { original: clickCount(wav.samples), flattened: clickCount(variants.flat100.result.samples) },
      keep100Clicks: clickCount(variants.keep100.result.samples),
      keep100Peak: {
        peak: peakOf(variants.keep100.result.samples),
        gain: variants.keep100.result.gain,
        reductionDb: variants.keep100.result.reductionDb,
      },
      peak: {
        original: peakOf(wav.samples),
        flattened: peakOf(variants.flat100.result.samples),
        gain: variants.flat100.result.gain,
        reductionDb: variants.flat100.result.reductionDb,
      },
      vstPeak: peakOf(variants.flat100vst.result.samples),
    });
  }

  const uncertain = evaluateUncertainRules();
  const shift = testShiftOctave();
  const edge = testEdgeCases();

  return { rows, uncertain, shift, edge };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const res = runFlattenChecks();
  fs.writeFileSync(path.join(outFlatten, 'metrics.json'), JSON.stringify(res, null, 2) + '\n');
  console.log('| 素材 | 種類 | 目標 | 元の音 差中央値 | 元の音 10c以内 | 平ら 差中央値 | 平ら 10c以内 |');
  console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const r of res.rows) {
    console.log(`| ${r.label} | ${r.type} | ${r.note} | ${fmt(r.flatness.original.medianCents, 2)} cent | ${fmt(r.flatness.original.within10Pct, 1)}% | ${fmt(r.flatness.flattened.medianCents, 2)} cent | ${fmt(r.flatness.flattened.within10Pct, 1)}% |`);
  }
  console.log('\n| 素材 | 倍音外 元 (dB) | 倍音外 平ら (dB) | 飛び 元 | 飛び 平ら | 残し100 飛び | 最大音量 元 | 最大音量 平ら | 下げた量 (dB) |');
  console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const r of res.rows) {
    console.log(`| ${r.label} | ${fmt(r.harmonicsOutsideDb.original, 1)} | ${fmt(r.harmonicsOutsideDb.flattened, 1)} | ${r.clicks.original} | ${r.clicks.flattened} | ${r.keep100Clicks} | ${fmt(r.peak.original, 3)} | ${fmt(r.peak.flattened, 3)} | ${fmt(r.peak.reductionDb, 2)} |`);
  }
  console.log('\n自信の低い所の候補:');
  console.log('| 決め方 | 見分けられた割合 (再現率) | 正しく印を付けた割合 (適合率) | 良いフレームに印を付けた割合 |');
  console.log('| --- | ---: | ---: | ---: |');
  for (const u of res.uncertain.results) {
    console.log(`| ${u.name} | ${fmt(u.recallPct, 1)}% (${u.tp}/${u.jumps}) | ${fmt(u.precisionPct, 1)}% | ${fmt(u.falseMaskPct, 2)}% (${u.fp}/${u.good}) |`);
  }
  console.log('\nshiftOctave:', JSON.stringify(res.shift));
  console.log('端の確認:');
  for (const e of res.edge) console.log(`- ${e.name}: ${e.ok ? 'OK' : 'NG'} (len ${e.length}, finite ${e.finite}, peak ${fmt(e.peak, 3)}, reduction ${fmt(e.reductionDb, 2)} dB${e.error ? ', ' + e.error : ''})`);
}
