// 楽譜付きの調整用 3 曲 (score1.wav..score3.wav) を測る。
// BPM は 230 / 88 / 200、調は G major / E minor / C minor。
// 譜3 の BPM と 1拍目は判定に使わず、出た値だけを記録する。
// 1拍目の正解は「最初の音」の位置。波形の最初の 1% を超える時刻から求める。
// 使い方: node lab/bpm/test/measure-score.mjs <score の wav フォルダ> [JSON 出力]
import fs from 'node:fs';
import path from 'node:path';
import { analyzeSong } from '../dsp/index.js';
import { readWavFloat32, fmt } from './audio-utils.mjs';

export const SCORE_TRUTH = [
  { label: '譜1', bpm: 230, key: 'G major', useBpm: true, useDownbeat: true },
  { label: '譜2', bpm: 88, key: 'E minor', useBpm: true, useDownbeat: true },
  { label: '譜3', bpm: 200, key: 'C minor', useBpm: false, useDownbeat: false },
];

export function firstNoteTime(samples, sampleRate) {
  let max = 0;
  const n = Math.min(samples.length, sampleRate * 5);
  for (let i = 0; i < n; ++i) {
    const a = Math.abs(samples[i]);
    if (a > max) max = a;
  }
  const thr = max * 0.01;
  for (let i = 0; i < samples.length; ++i) {
    if (Math.abs(samples[i]) > thr) return i / sampleRate;
  }
  return null;
}

export function measureScoreDir(dir) {
  const rows = [];
  for (let n = 1; n <= 3; ++n) {
    const truth = SCORE_TRUTH[n - 1];
    const file = path.join(dir, `score${n}.wav`);
    const wav = readWavFloat32(file);
    const t0 = Date.now();
    const r = analyzeSong(wav.samples, wav.sampleRate);
    const ms = Date.now() - t0;
    const firstBeat = firstNoteTime(wav.samples, wav.sampleRate);
    const bpm = r.status === 'ok' ? r.bpm : null;
    const bpmCorrect = bpm !== null && Math.abs(bpm - truth.bpm) <= 0.02;
    const candCorrect = (r.bpmCandidates || []).filter((c) => Math.abs(c.bpm - truth.bpm) <= 0.02).map((c) => c.type);
    const keyNames = (r.keys || []).map((k) => k.name);
    const keyRank = keyNames.indexOf(truth.key) + 1;
    let downbeatBeats = null;
    if (r.status === 'ok' && firstBeat !== null) {
      const P = 60 / truth.bpm;
      downbeatBeats = (r.downbeat.offset - firstBeat) / P;
    }
    rows.push({
      label: truth.label,
      truthBpm: truth.bpm,
      bpm,
      bpmCorrect,
      candidatesCorrect: candCorrect,
      truthKey: truth.key,
      keys: keyNames,
      keyRank,
      firstBeat,
      downbeat: r.status === 'ok' ? r.downbeat.offset : null,
      downbeatBeats,
      ms,
    });
    console.log(
      `${truth.label} BPM ${truth.bpm} -> ${fmt(bpm, 3)}`
      + ` ${truth.useBpm ? (bpmCorrect ? 'OK' : 'NG') : '(参考)'}`
      + ` 候補 ${candCorrect.join(',') || '—'}`
      + ` | 調 ${truth.key} -> ${keyNames.slice(0, 3).join(', ')} (${keyRank || '—'}位)`
      + ` | 1拍目 ${fmt(r.downbeat?.offset, 3)} 秒 / 最初の音 ${fmt(firstBeat, 3)} 秒`
      + ` (${downbeatBeats === null ? '—' : (Math.round(downbeatBeats * 100) / 100) + ' 拍'})`
      + ` | ${ms}ms`,
    );
  }
  return { rows };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const dir = process.argv[2];
  if (!dir) throw new Error('usage: node lab/bpm/test/measure-score.mjs <score wav dir> [json out]');
  const result = measureScoreDir(path.resolve(dir));
  if (process.argv[3]) {
    fs.mkdirSync(path.dirname(path.resolve(process.argv[3])), { recursive: true });
    fs.writeFileSync(path.resolve(process.argv[3]), JSON.stringify(result, null, 2) + '\n');
  }
}
