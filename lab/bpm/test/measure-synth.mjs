// 合成の曲で analyzeSong を測る。
// 使い方: node lab/bpm/test/measure-synth.mjs tuning|validation|special
import fs from 'node:fs';
import path from 'node:path';
import { analyzeSong } from '../dsp/index.js';
import {
  ensureSynth, TUNING_CONFIGS, VALIDATION_CONFIGS, W_CONFIGS, SPECIAL_CONFIGS,
} from './synth.mjs';
import { readWavFloat32, outDir, fmt } from './audio-utils.mjs';

const NOTE_PC = { C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11 };

function nearestGridDiff(t, offset, P) {
  const k = Math.round((t - offset) / P);
  return Math.abs(offset + k * P - t);
}

function evaluate(cfg, result, truth) {
  const bpm = result.status === 'ok' ? result.bpm : null;
  const truthBpm = truth.bpm;
  const tol = 0.02;
  const firstCorrect = bpm !== null && Math.abs(bpm - truthBpm) <= tol;
  const cands = result.bpmCandidates || [];
  let correctedBpm = bpm;
  let fixedBy = null;
  if (bpm !== null) {
    for (const c of cands) {
      if (Math.abs(c.bpm - truthBpm) <= tol) {
        correctedBpm = c.bpm;
        fixedBy = c.type;
        break;
      }
    }
    if (correctedBpm === bpm && Math.abs(bpm - truthBpm) <= tol) fixedBy = 'same';
  }
  const anyLevelCorrect = fixedBy !== null;

  let endDrift = null;
  let beatDiffFrac = null;
  let beatDiffMax = null;
  let beatDiffMedian = null;
  let downbeatCorrect = false;
  let downbeatClicks = null;
  let downbeatDeltaBeats = null;
  let downbeatHalfBeat = false;
  let keyTop1 = false;
  let keyTop3 = false;
  let keyRank = null;

  if (result.status === 'ok' && correctedBpm) {
    const Pcorr = 60 / correctedBpm;
    const Ptrue = 60 / truthBpm;
    const truthBeats = [];
    if (truth.tempoKind === 'steady') {
      for (let n = 0; ; ++n) {
        const t = truth.firstBeat + n * Ptrue;
        if (t > truth.duration - 0.1) break;
        truthBeats.push(t);
      }
    }
    if (truthBeats.length) {
      endDrift = nearestGridDiff(truthBeats[truthBeats.length - 1], result.beatOffset, Pcorr);
      const diffs = truthBeats.map((t) => nearestGridDiff(t, result.beatOffset, Pcorr));
      const sorted = diffs.slice().sort((a, b) => a - b);
      beatDiffFrac = diffs.filter((d) => d <= 0.02).length / diffs.length;
      beatDiffMedian = sorted[Math.floor(sorted.length / 2)];
      beatDiffMax = sorted[sorted.length - 1];
    }
    const P = 60 / truthBpm;
    const delta = (result.downbeat.offset - truth.firstBeat) / P;
    downbeatDeltaBeats = ((Math.round(delta) % 4) + 4) % 4;
    downbeatCorrect = downbeatDeltaBeats === 0 && Math.abs(result.downbeat.offset - truth.firstBeat) <= 0.02;
    downbeatClicks = (4 - downbeatDeltaBeats) % 4;
    downbeatHalfBeat = Math.abs(Math.abs(delta - Math.round(delta)) - 0.5) < 0.2;

    const truthKey = truth.key;
    const names = result.keys.map((k) => k.name);
    for (let i = 0; i < result.keys.length; ++i) {
      const k = result.keys[i];
      const pc = NOTE_PC[k.tonic];
      if (pc === truthKey.tonic && k.mode === truthKey.mode) {
        if (keyRank === null) keyRank = i + 1;
      }
    }
    keyTop1 = keyRank === 1;
    keyTop3 = keyRank !== null && keyRank <= 3;
  }

  return {
    id: cfg.id,
    truthBpm,
    bpm,
    firstCorrect,
    fixedBy,
    anyLevelCorrect,
    correctedBpm,
    endDrift,
    beatDiffFrac,
    beatDiffMedian,
    beatDiffMax,
    beatOffset: result.beatOffset,
    truthFirstBeat: truth.firstBeat,
    downbeatOffset: result.downbeat ? result.downbeat.offset : null,
    downbeatDeltaBeats,
    downbeatCorrect,
    downbeatClicks,
    downbeatHalfBeat,
    downbeatScores: result.downbeat ? result.downbeat.scores : null,
    truthKey: `${truth.key.mode} ${truth.key.tonic}`,
    keys: result.keys || [],
    keyRank,
    keyTop1,
    keyTop3,
    tuningCents: result.tuningCents,
    truthTuning: truth.tuningCents,
    steady: result.drift ? result.drift.steady : null,
    maxShift: result.drift ? result.drift.maxShift : null,
    maxBpmDeviation: result.drift ? result.drift.maxBpmDeviation : null,
    candidates: cands,
    confidence: result.confidence,
    status: result.status,
    reason: result.reason,
  };
}

function summarize(rows) {
  const n = rows.length;
  const count = (fn) => rows.filter(fn).length;
  const top = count((r) => r.firstCorrect);
  const level = count((r) => r.anyLevelCorrect);
  const end = count((r) => r.endDrift !== null && r.endDrift <= 0.02);
  const beat = count((r) => r.beatDiffFrac !== null && r.beatDiffFrac >= 0.8);
  const db = count((r) => r.downbeatCorrect);
  const clicksMax = Math.max(0, ...rows.map((r) => r.downbeatClicks ?? 0));
  const halfBeat = count((r) => r.downbeatHalfBeat);
  const key1 = count((r) => r.keyTop1);
  const key3 = count((r) => r.keyTop3);
  return {
    total: n,
    firstCorrect: top,
    anyLevelCorrect: level,
    endDriftOk: end,
    beatPosOk: beat,
    downbeatCorrect: db,
    downbeatClicksMax: clicksMax,
    downbeatHalfBeat: halfBeat,
    keyTop1: key1,
    keyTop3: key3,
  };
}

const which = process.argv[2] || 'tuning';
const list = which === 'tuning' ? TUNING_CONFIGS
  : which === 'validation' ? VALIDATION_CONFIGS
  : which === 'w' ? W_CONFIGS
  : which === 'special' ? SPECIAL_CONFIGS : null;
if (!list) throw new Error('usage: tuning|validation|w|special');
const made = ensureSynth(which, false);
const rows = [];
for (const { cfg, file, truth } of made) {
  const wav = readWavFloat32(file);
  const t0 = Date.now();
  const result = analyzeSong(wav.samples, wav.sampleRate);
  const ms = Date.now() - t0;
  const row = evaluate(cfg, result, truth);
  row.ms = ms;
  rows.push(row);
  console.log(
    `${row.id} bpm ${fmt(row.truthBpm, 2)} -> ${row.bpm === null ? '—' : fmt(row.bpm, 3)}`
    + ` ${row.firstCorrect ? 'OK' : (row.fixedBy ? '(' + row.fixedBy + ')' : 'NG')}`
    + ` | end ${fmt(row.endDrift, 4)} beatOK ${row.beatDiffFrac === null ? '—' : (row.beatDiffFrac * 100).toFixed(0) + '%'}`
    + ` | db ${row.downbeatDeltaBeats} (${row.downbeatClicks} clicks) ${row.downbeatCorrect ? 'OK' : 'NG'}`
    + ` | key ${row.keyRank || '-'} ${row.keys.map((k) => k.name).join(',')}`
    + ` | steady ${row.steady} dev ${fmt(row.maxBpmDeviation, 2)} shift ${fmt(row.maxShift, 3)}`
    + ` | ${ms}ms`
  );
}
const summary = summarize(rows);
console.log(JSON.stringify(summary, null, 2));
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, `synth_${which}.json`), JSON.stringify({ summary, rows }, null, 2) + '\n');
