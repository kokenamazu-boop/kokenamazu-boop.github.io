// SPDX-License-Identifier: AGPL-3.0-only
// 聴き比べのページ (lab/voice/listen.html) を ../voice-lab/listen/ へ書き出す。
// ページ・音声・JavaScript (worker.js と dsp/*.js) をまとめ、外部への通信は無い。
// 音声は 24bit/48kHz の WAV、素材は「実声1」〜「実声7」の番号だけで扱う。
import fs from 'node:fs';
import path from 'node:path';
import {
  inDir, outDir, repoRoot, voiceLabDir, readWav, readWavInt24, writeWavInt24,
  median, fmt,
} from './audio-utils.mjs';
import { analyze, analyzeFlatten } from '../dsp/pitch.js';
import { freeze } from '../dsp/freeze.js';
import {
  freezeShiftResample, freezeShiftHarmonic, measurePitchDeviation,
} from '../dsp/shift.js';
import { pickPositions } from './freeze-check.mjs';

const SITE = { raiseCorrections: false };
const VST = { raiseCorrections: true };
const outFlatten = path.join(outDir, 'flatten');
const outFreeze = path.join(outDir, 'freeze');
const listenDir = path.join(voiceLabDir, 'listen');
const audioDir = path.join(listenDir, 'audio');
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function noteName(midi) {
  const m = Math.round(midi);
  return NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
}

function rmsPeak(samples) {
  let s = 0, peak = 0;
  for (let i = 0; i < samples.length; ++i) {
    const v = Number.isFinite(samples[i]) ? samples[i] : 0;
    s += v * v;
    peak = Math.max(peak, Math.abs(v));
  }
  return { rms: Math.sqrt(s / Math.max(1, samples.length)), peak };
}

function playGainFor(origRms, rms, peak) {
  if (!(rms > 0)) return 1;
  const raw = origRms / rms;
  const capped = peak > 0 ? Math.min(raw, 0.98 / peak) : raw;
  return capped > 0 ? capped : 0;
}

function dbOf(gain) {
  return gain > 0 ? 20 * Math.log10(gain) : -Infinity;
}

function deviationFromFlat(flat, targetCents) {
  const devs = [];
  for (let i = 0; i < flat.voiced.length; ++i) {
    if (!flat.voiced[i]) continue;
    devs.push(flat.pitchCents[i] - targetCents);
  }
  if (!devs.length) {
    return {
      voicedFrames: 0, totalFrames: flat.voiced.length,
      medianSignedCents: null, medianAbsCents: null, within10Pct: null,
    };
  }
  const signed = median(devs);
  const abs = median(devs.map((d) => Math.abs(d)));
  const within = 100 * devs.filter((d) => Math.abs(d) <= 10).length / devs.length;
  return {
    voicedFrames: devs.length, totalFrames: flat.voiced.length,
    medianSignedCents: signed, medianAbsCents: abs, within10Pct: within,
  };
}

function measureFlattenFile(file, sr, targetNote, raiseCorrections) {
  const wav = readWavInt24(file);
  const { rms, peak } = rmsPeak(wav.samples);
  const flat = analyzeFlatten(wav.samples, wav.samples.length, sr, { raiseCorrections });
  const dev = deviationFromFlat(flat, targetNote * 100);
  return {
    rms, peak, duration: wav.samples.length / sr,
    targetNote, targetHz: 440 * Math.pow(2, (targetNote - 69) / 12),
    inputType: flat.inputType, state: flat.state,
    ...dev,
  };
}

function buildWaveform(samples, buckets = 240) {
  const n = samples.length;
  const min = new Array(buckets).fill(0);
  const max = new Array(buckets).fill(0);
  let maxAbs = 0;
  for (let i = 0; i < n; ++i) {
    const a = Math.abs(samples[i]);
    if (a > maxAbs) maxAbs = a;
  }
  for (let b = 0; b < buckets; ++b) {
    const from = Math.floor(b * n / buckets);
    const to = Math.max(from + 1, Math.floor((b + 1) * n / buckets));
    let lo = 0, hi = 0;
    for (let i = from; i < to && i < n; ++i) {
      const v = Number.isFinite(samples[i]) ? samples[i] : 0;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    min[b] = Number(lo.toFixed(4));
    max[b] = Number(hi.toFixed(4));
  }
  return { min, max, maxAbs: Number(maxAbs.toFixed(4)), buckets };
}

function buildPitchLine(analysis) {
  const t = [], f = [], low = [];
  for (let i = 0; i < analysis.f0.length; ++i) {
    const freq = analysis.f0[i];
    if (!(freq > 0) || !Number.isFinite(freq)) continue;
    t.push(Number(analysis.times[i].toFixed(3)));
    f.push(Number(freq.toFixed(1)));
    const isLow = (analysis.cm && analysis.cm[i] > 0.3) || (analysis.corrected && analysis.corrected[i] === 1);
    low.push(isLow ? 1 : 0);
  }
  return { t, f, low };
}

function copyFile(from, to) {
  fs.copyFileSync(from, to);
}

function buildListen() {
  fs.mkdirSync(audioDir, { recursive: true });
  fs.mkdirSync(outFreeze, { recursive: true });
  // 音声だけ作り直す (ページや JS は下でコピーし直す)
  for (const f of fs.readdirSync(audioDir)) {
    if (f.endsWith('.wav')) fs.rmSync(path.join(audioDir, f));
  }

  const metricsJson = JSON.parse(fs.readFileSync(path.join(outFlatten, 'metrics.json'), 'utf8'));
  const metricsById = Object.fromEntries(metricsJson.rows.map((r) => [r.id, r]));

  const materials = [];
  for (let k = 1; k <= 7; ++k) {
    const id = `real${k}`;
    const label = `実声${k}`;
    const inFile = path.join(inDir, `${id}.wav`);
    const wav = readWav(inFile);
    const sr = wav.sampleRate;
    const x = wav.samples;
    const dur = x.length / sr;
    const origStats = rmsPeak(x);

    // サイトの設定の解析と、波形・高さの線
    const flatSite = analyzeFlatten(x, x.length, sr, SITE);
    const type = flatSite.inputType;
    const siteAnalysis = analyze(x, x.length, sr, type, SITE);
    const note = flatSite.medianNote > 0 ? Math.round(flatSite.medianNote) : 60;
    const flatVst = analyzeFlatten(x, x.length, sr, VST);
    const vstNote = flatVst.medianNote > 0 ? Math.round(flatVst.medianNote) : note;
    const originalDeviation = deviationFromFlat(flatSite, note * 100);
    const originalPlayGain = playGainFor(origStats.rms, origStats.rms, origStats.peak);

    const originalFile = path.join(outFlatten, `${id}_original.wav`);
    if (!fs.existsSync(originalFile)) throw new Error(`missing flatten output: ${originalFile}`);
    copyFile(originalFile, path.join(audioDir, `${id}_original.wav`));

    const flattenDefs = [
      { key: 'flat100', label: '平らにする・いちばん近い音・強さ 100%（サイトの設定）', setting: 'site', target: note, raise: false },
      { key: 'flat100vst', label: '平らにする・いちばん近い音・強さ 100%（VST の設定）', setting: 'vst', target: vstNote, raise: true },
      { key: 'flat50', label: '平らにする・いちばん近い音・強さ 50%（サイトの設定）', setting: 'site', target: note, raise: false },
      { key: 'up5', label: '平らにする・5半音上・強さ 100%（サイトの設定）', setting: 'site', target: note + 5, raise: false },
      { key: 'down5', label: '平らにする・5半音下・強さ 100%（サイトの設定）', setting: 'site', target: note - 5, raise: false },
      { key: 'keep100', label: '平らにする・自信の低い所を残した 100%（サイトの設定）', setting: 'site', target: note, raise: false },
    ];
    const flatten = [];
    for (const def of flattenDefs) {
      const file = path.join(outFlatten, `${id}_${def.key}.wav`);
      if (!fs.existsSync(file)) throw new Error(`missing flatten output: ${file}`);
      const target = path.join(audioDir, `${id}_${def.key}.wav`);
      copyFile(file, target);
      const m = measureFlattenFile(file, sr, def.target, def.raise);
      const gain = playGainFor(origStats.rms, m.rms, m.peak);
      const row = {
        key: def.key,
        label: def.label,
        setting: def.setting,
        url: `audio/${id}_${def.key}.wav`,
        targetNote: def.target,
        targetLabel: `${noteName(def.target)} (${def.target})`,
        playGainDb: Number(dbOf(gain).toFixed(3)),
        playGain: Number(gain.toFixed(6)),
        ...m,
      };
      if (def.key === 'flat100' && metricsById[id]) {
        row.safetyReductionDb = metricsById[id].peak.reductionDb;
      }
      flatten.push(row);
    }

    // フリーズと高さを変える A / B
    const pos = pickPositions(wav);
    const position = pos.vowel.position;
    const freezeSeconds = 2.0;
    const freezeWindowMs = 60;
    const freezeItems = [];
    const addFreezeItem = (key, label, result, extra) => {
      const wavOut = path.join(outFreeze, `${id}_${key}.wav`);
      writeWavInt24(wavOut, result.samples, sr);
      copyFile(wavOut, path.join(audioDir, `${id}_${key}.wav`));
      const stats = rmsPeak(result.samples);
      const gain = playGainFor(origStats.rms, stats.rms, stats.peak);
      freezeItems.push({
        key,
        label,
        url: `audio/${id}_${key}.wav`,
        playGainDb: Number(dbOf(gain).toFixed(3)),
        playGain: Number(gain.toFixed(6)),
        rms: stats.rms,
        peak: stats.peak,
        duration: result.frames / sr,
        ...extra,
      });
    };

    const plain = freeze(wav.channels, sr, { position, seconds: freezeSeconds, windowMs: freezeWindowMs });
    addFreezeItem('freeze', 'フリーズ（そのまま）', plain, {
      method: 'freeze', semitones: null, targetNote: null, targetLabel: null,
      deviation: null, silent: plain.silent,
    });
    for (const [methodKey, methodLabel, method] of [
      ['A', 'A 補間', 'resample'],
      ['B', 'B 倍音合成', 'harmonic'],
    ]) {
      for (const [suffix, semitones, semiLabel] of [
        ['near', 0, 'いちばん近い音'],
        ['up5', 5, '5半音上'],
        ['down5', -5, '5半音下'],
      ]) {
        const result = method === 'resample'
          ? freezeShiftResample(wav.channels, sr, {
            position, seconds: freezeSeconds, windowMs: freezeWindowMs, semitones, raiseCorrections: false,
          })
          : freezeShiftHarmonic(wav.channels, sr, {
            position, seconds: freezeSeconds, windowMs: freezeWindowMs, semitones, raiseCorrections: false,
          });
        const targetNote = result.targetNote != null ? result.targetNote : note;
        const dev = measurePitchDeviation(result.samples, sr, targetNote * 100, SITE);
        const key = `freeze${methodKey}_${suffix}`;
        addFreezeItem(key, `${methodLabel}・${semiLabel}`, result, {
          method: methodKey,
          semitones,
          targetNote,
          targetLabel: `${noteName(targetNote)} (${targetNote})`,
          deviation: {
            medianSignedCents: Number.isFinite(dev.medianSignedCents) ? dev.medianSignedCents : null,
            medianAbsCents: Number.isFinite(dev.medianAbsCents) ? dev.medianAbsCents : null,
            within10Pct: Number.isFinite(dev.within10Pct) ? dev.within10Pct : null,
            voicedFrames: dev.voicedFrames,
          },
          ratio: result.ratio != null ? result.ratio : null,
          shifted: result.shifted,
        });
      }
    }

    materials.push({
      id,
      label,
      duration: dur,
      sampleRate: sr,
      note,
      noteLabel: `${noteName(note)} (${note})`,
      original: {
        key: 'original',
        label: '元の音',
        url: `audio/${id}_original.wav`,
        duration: dur,
        rms: origStats.rms,
        peak: origStats.peak,
        playGainDb: Number(dbOf(originalPlayGain).toFixed(3)),
        playGain: Number(originalPlayGain.toFixed(6)),
        targetNote: note,
        targetLabel: `${noteName(note)} (${note})`,
        deviation: {
          medianSignedCents: originalDeviation.medianSignedCents,
          medianAbsCents: originalDeviation.medianAbsCents,
          within10Pct: originalDeviation.within10Pct,
          voicedFrames: originalDeviation.voicedFrames,
        },
      },
      waveform: buildWaveform(x),
      pitch: buildPitchLine(siteAnalysis),
      flatten,
      freeze: {
        position,
        seconds: freezeSeconds,
        windowMs: freezeWindowMs,
        items: freezeItems,
      },
    });
    console.log(`${label}: 検出 ${noteName(note)} (${note}), フリーズ位置 ${fmt(position, 3)} 秒, うなり確認用に ${flatten.length + freezeItems.length} 本`);
  }

  // ページと JavaScript をまとめる
  copyFile(path.join(repoRoot, 'lab', 'voice', 'listen.html'), path.join(listenDir, 'index.html'));
  copyFile(path.join(repoRoot, 'lab', 'voice', 'listen.html'), path.join(listenDir, 'listen.html'));
  copyFile(path.join(repoRoot, 'lab', 'voice', 'worker.js'), path.join(listenDir, 'worker.js'));
  fs.mkdirSync(path.join(listenDir, 'dsp'), { recursive: true });
  for (const f of ['pitch.js', 'flatten.js', 'freeze.js', 'shift.js']) {
    copyFile(path.join(repoRoot, 'lab', 'voice', 'dsp', f), path.join(listenDir, 'dsp', f));
  }
  const data = { materials };
  fs.writeFileSync(path.join(listenDir, 'data.js'), `window.VOICE_LAB_DATA = ${JSON.stringify(data)};\n`, 'utf8');
  console.log(`書き出しました: ${listenDir}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  buildListen();
}
