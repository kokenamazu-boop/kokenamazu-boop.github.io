// SPDX-License-Identifier: AGPL-3.0-only
// 平らにする「案6」(natural.js) の確認:
//   - 正解の音 (音量の最後の下げをする前) との差が 60dB 以上小さいか
//   - 強さ 0% が元の音とサンプル単位で同じか、50% の飛びが 100% より増えないか
//   - 無音・雑音だけ・短い音・声の無い音で例外や NaN が出ないか
//   - shiftOctave で手直ししたコマが、高さの読み違い直しで変わらないか
import path from 'node:path';
import {
  inDir, synDir, voiceLabDir, readWav, fmt,
} from './audio-utils.mjs';
import { analyze, analyzeFlatten } from '../dsp/pitch.js';
import { flattenNatural } from '../dsp/natural.js';
import { shiftOctave } from '../dsp/flatten.js';
import { materialList } from './compare-flatten.mjs';
import { SYNTHS, writeSyntheticFiles } from './synthetic.mjs';

const ref6Out = path.join(voiceLabDir, 'ref6', 'out');

function siteAnalysis(samples, sr) {
  const flat = analyzeFlatten(samples, samples.length, sr, { raiseCorrections: false });
  const analysis = analyze(samples, samples.length, sr, flat.inputType, { raiseCorrections: false });
  const note = flat.medianNote > 0 ? Math.round(flat.medianNote) : 60;
  return { flat, analysis, type: flat.inputType, note };
}

function peakOf(samples) {
  let p = 0;
  for (let i = 0; i < samples.length; ++i) p = Math.max(p, Math.abs(samples[i]));
  return p;
}

function allFinite(samples) {
  for (let i = 0; i < samples.length; ++i) {
    if (!Number.isFinite(samples[i])) return false;
  }
  return true;
}

// 2 件目の試作と同じ数え方: 前後 5ms の差分の二乗平均の 8 倍と 0.02 の
// 大きい方を超える 1 サンプルの変化 |x[i]-x[i-1]| の数。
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
    const sum = prefix[b + 1] - prefix[a] - diffs[i] * diffs[i];
    const local = cnt > 0 ? Math.sqrt(Math.max(0, sum) / cnt) : 0;
    const threshold = Math.max(0.02, 8.0 * local);
    if (diffs[i] > threshold) ++count;
  }
  return count;
}

function checkReference(rows) {
  const items = materialList().filter((item) => item.id.startsWith('real'));
  const results = [];
  for (const item of items) {
    const wav = readWav(item.file);
    const s = siteAnalysis(wav.samples, wav.sampleRate);
    const result = flattenNatural(wav.samples, wav.sampleRate, s.analysis, {
      note: s.note, strength: 1.0,
    });
    const ref = readWav(path.join(ref6Out, `${item.id}_plan6.wav`)).samples;
    const invGain = 1 / result.gain;
    let diff = 0, orig = 0;
    for (let i = 0; i < wav.samples.length; ++i) {
      const d = result.samples[i] * invGain - ref[i];
      diff += d * d;
      orig += wav.samples[i] * wav.samples[i];
    }
    const diffDb = orig > 0 ? 10 * Math.log10(Math.max(1e-300, diff) / orig) : -Infinity;
    results.push({
      id: item.id,
      label: item.label,
      diffDb,
      pass: diffDb <= -60,
      fixedFrames: result.fixedFrames,
      gain: result.gain,
      peakBeforeGain: result.peak,
      peakAfterGain: peakOf(result.samples),
    });
  }
  rows.reference = results;
  return results;
}

function checkStrength(rows) {
  writeSyntheticFiles(48000);
  const results = [];
  for (let r = 1; r <= 7; ++r) {
    const wav = readWav(path.join(inDir, `real${r}.wav`));
    const s = siteAnalysis(wav.samples, wav.sampleRate);
    const r0 = flattenNatural(wav.samples, wav.sampleRate, s.analysis, {
      note: s.note, strength: 0,
    });
    let same = r0.samples.length === wav.samples.length;
    for (let i = 0; same && i < wav.samples.length; ++i) {
      if (!Object.is(r0.samples[i], wav.samples[i]) && r0.samples[i] !== wav.samples[i]) same = false;
    }
    const r100 = flattenNatural(wav.samples, wav.sampleRate, s.analysis, {
      note: s.note, strength: 1.0,
    });
    const r50 = flattenNatural(wav.samples, wav.sampleRate, s.analysis, {
      note: s.note, strength: 0.5,
    });
    const clicks100 = clickCount(r100.samples);
    const clicks50 = clickCount(r50.samples);
    results.push({
      label: `実声${r}`,
      zeroSame: same,
      finite100: allFinite(r100.samples),
      finite50: allFinite(r50.samples),
      clicks100,
      clicks50,
      clicksNotMore: clicks50 <= clicks100,
    });
  }
  rows.strength = results;
  return results;
}

function checkEdgeCases(rows) {
  writeSyntheticFiles(48000);
  const tone = readWav(path.join(synDir, 'synth_const220.wav'));
  const noise = readWav(path.join(synDir, 'synth_noise_only.wav'));
  const cases = [];
  const add = (name, samples, sr, analysisOverride) => {
    let ok = true, error = null, result = null, analysis = null;
    try {
      if (analysisOverride) {
        analysis = analysisOverride;
      } else {
        analysis = siteAnalysis(samples, sr).analysis;
      }
      result = flattenNatural(samples, sr, analysis, { note: 60, strength: 1.0 });
      ok = result.samples.length === samples.length && allFinite(result.samples)
        && peakOf(result.samples) <= 0.9800001;
    } catch (err) {
      ok = false;
      error = String(err && err.stack || err);
    }
    cases.push({
      name,
      length: samples.length,
      ok,
      finite: result ? allFinite(result.samples) : false,
      peak: result ? peakOf(result.samples) : null,
      gain: result ? result.gain : null,
      error,
    });
  };
  add('無音 1.0 秒', new Float32Array(48000), 48000);
  add('雑音だけ', noise.samples, noise.sampleRate);
  add('0.05 秒の音', tone.samples.slice(0, 2400), tone.sampleRate);
  add('0.01 秒の音', tone.samples.slice(0, 480), tone.sampleRate);
  add('空 (0 サンプル)', new Float32Array(0), 48000);

  // 声のフレームが 1 つも無い解析結果
  const sNoVoice = siteAnalysis(noise.samples, noise.sampleRate);
  const unvoiced = {
    ...sNoVoice.analysis,
    f0: sNoVoice.analysis.f0.map(() => 0),
  };
  add('声の無い解析 (雑音)', noise.samples, noise.sampleRate, unvoiced);
  const sTone = siteAnalysis(tone.samples, tone.sampleRate);
  const unvoicedTone = {
    ...sTone.analysis,
    f0: sTone.analysis.f0.map(() => 0),
  };
  add('声の無い解析 (一定音)', tone.samples, tone.sampleRate, unvoicedTone);

  let rateError = '';
  try {
    flattenNatural(tone.samples.slice(0, 4800), 44100, sTone.analysis, { note: 60, strength: 1 });
  } catch (err) {
    rateError = String(err && err.message || err);
  }
  rows.edge = cases;
  rows.rateError = { message: rateError, ok: /48000/.test(rateError) };
  return cases;
}

function checkManual(rows) {
  const cases = [];
  const sources = [
    { key: 'synth220', label: '合成音 220 Hz', file: path.join(synDir, 'synth_const220.wav') },
    { key: 'real3', label: '実声3', file: path.join(inDir, 'real3.wav') },
  ];
  for (const src of sources) {
    const wav = readWav(src.file);
    const s = siteAnalysis(wav.samples, wav.sampleRate);
    const duration = wav.samples.length / wav.sampleRate;
    const ranges = [
      { key: 'whole', label: '声全体', start: 0, end: duration },
      { key: 'part', label: '一部', start: src.key === 'real3' ? 2.4 : 0.4, end: src.key === 'real3' ? 2.8 : 1.0 },
    ];
    for (const range of ranges) {
      const beforeF0 = Array.from(s.analysis.f0);
      const shifted = shiftOctave(s.analysis, range.start, range.end, +1);
      let marked = 0, voicedInRange = 0, outsideSame = true;
      for (let i = 0; i < shifted.f0.length; ++i) {
        if (shifted.manualOctave[i]) ++marked;
        const t = s.analysis.times[i];
        const inRange = t >= range.start - 1e-9 && t <= range.end + 1e-9 && s.analysis.f0[i] > 0;
        if (inRange) ++voicedInRange;
        else if (shifted.f0[i] !== s.analysis.f0[i]) outsideSame = false;
      }
      const originalSame = s.analysis.f0.every((v, i) => v === beforeF0[i]);
      const result = flattenNatural(wav.samples, wav.sampleRate, shifted, {
        note: s.note + 12, strength: 1.0,
      });
      const withoutMark = { ...shifted };
      delete withoutMark.manualOctave;
      const resultNoMark = flattenNatural(wav.samples, wav.sampleRate, withoutMark, {
        note: s.note + 12, strength: 1.0,
      });
      let diff = 0, orig = 0;
      for (let i = 0; i < result.samples.length; ++i) {
        const a = result.samples[i] / result.gain;
        const b = resultNoMark.samples[i] / resultNoMark.gain;
        const d = a - b;
        diff += d * d;
        orig += b * b;
      }
      const diffDb = orig > 0 ? 10 * Math.log10(Math.max(1e-300, diff) / orig) : -Infinity;
      cases.push({
        source: src.label,
        range: range.label,
        start: range.start,
        end: range.end,
        marked,
        voicedInRange,
        markedMatchesRange: marked === voicedInRange,
        outsideSame,
        originalUnchanged: originalSame,
        finite: allFinite(result.samples),
        fixedWithMark: result.fixedFrames,
        fixedWithoutMark: resultNoMark.fixedFrames,
        skipped: resultNoMark.fixedFrames - result.fixedFrames,
        diffVsNoMarkDb: diffDb,
      });
    }
  }
  rows.manual = cases;
  return cases;
}

export function runNaturalChecks() {
  const rows = {};
  checkReference(rows);
  checkStrength(rows);
  checkEdgeCases(rows);
  checkManual(rows);
  return rows;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const rows = runNaturalChecks();
  console.log('| 素材 | 差 (元の音比) | 判定 (60dB 以上小さい) | 直したコマ | 全体を下げた量 |');
  console.log('| --- | ---: | --- | ---: | ---: |');
  for (const r of rows.reference) {
    const db = Number.isFinite(r.diffDb) ? `${fmt(r.diffDb, 2)} dB` : '−∞ dB (差 0)';
    console.log(`| ${r.label} | ${db} | ${r.pass ? '合格' : '不合格'} | ${r.fixedFrames} | ${fmt(-20 * Math.log10(r.gain), 2)} dB |`);
  }
  console.log('\n| 素材 | 0% 元と同じ | 50% 有限 | 飛び 100% | 飛び 50% | 増えない |');
  console.log('| --- | --- | --- | ---: | ---: | --- |');
  for (const r of rows.strength) {
    console.log(`| ${r.label} | ${r.zeroSame ? '同じ' : '違う'} | ${r.finite50 ? '有限' : 'NaN あり'} | ${r.clicks100} | ${r.clicks50} | ${r.clicksNotMore ? '合格' : '不合格'} |`);
  }
  console.log('\n端の確認:');
  for (const e of rows.edge) {
    console.log(`- ${e.name}: ${e.ok ? 'OK' : 'NG'} (長さ ${e.length}, 有限 ${e.finite}, 最大 ${fmt(e.peak, 3)}${e.error ? ', ' + e.error : ''})`);
  }
  console.log(`- 48kHz 以外: ${rows.rateError.ok ? 'OK' : 'NG'} (${rows.rateError.message})`);
  console.log('\n手での直し:');
  console.log('| 素材 | 範囲 | 印 | 範囲内の有声 | 印が一致 | 範囲外不変 | 印ありの直し | 印なしの直し | 印で防いだ数 | 印なしとの差 |');
  console.log('| --- | --- | ---: | ---: | --- | --- | ---: | ---: | ---: | ---: |');
  for (const c of rows.manual) {
    console.log(`| ${c.source} | ${c.range} (${fmt(c.start, 2)}–${fmt(c.end, 2)} 秒) | ${c.marked} | ${c.voicedInRange} | ${c.markedMatchesRange ? '一致' : '不一致'} | ${c.outsideSame ? '同じ' : '違う'} | ${c.fixedWithMark} | ${c.fixedWithoutMark} | ${c.skipped} | ${Number.isFinite(c.diffVsNoMarkDb) ? fmt(c.diffVsNoMarkDb, 2) + ' dB' : '差 0'} |`);
  }
}
