// SPDX-License-Identifier: AGPL-3.0-only
// 10 秒の音声で、Node と Edge (Web Worker) の解析時間を測る。
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import {
  inDir, outDir, readWav, writeWavFloat32, fmt,
} from './audio-utils.mjs';
import { analyze, analyzeFlatten } from '../dsp/pitch.js';

export function ensureLong10s() {
  const file = path.join(inDir, 'long10s.wav');
  if (fs.existsSync(file)) return file;
  // リポジトリ外の変換済み素材から 10 秒ぶんをつなぐ (ファイルは commit しない)
  const a = readWav(path.join(inDir, 'real6.wav'));
  const b = readWav(path.join(inDir, 'real7.wav'));
  const need = Math.round(10.0 * a.sampleRate);
  const out = new Float32Array(need);
  let p = 0;
  for (const w of [a, b]) {
    const n = Math.min(w.samples.length, need - p);
    out.set(w.samples.subarray(0, n), p);
    p += n;
    if (p >= need) break;
  }
  if (p < need) throw new Error('not enough samples for 10s');
  writeWavFloat32(file, out, a.sampleRate, 1);
  return file;
}

function timeNode(file) {
  const wav = readWav(file);
  // 1 回ならしてから 3 回計測し、中央値を出す。
  analyzeFlatten(wav.samples, wav.samples.length, wav.sampleRate);
  const flatRuns = [];
  const analyzeRuns = [];
  for (let r = 0; r < 3; ++r) {
    let t0 = performance.now();
    const flat = analyzeFlatten(wav.samples, wav.samples.length, wav.sampleRate);
    flatRuns.push(performance.now() - t0);
    t0 = performance.now();
    const a = analyze(wav.samples, wav.samples.length, wav.sampleRate, flat.inputType);
    analyzeRuns.push(performance.now() - t0);
    if (r === 0 && a.f0.length === 0) throw new Error('empty analysis');
  }
  const med = (v) => v.slice().sort((x, y) => x - y)[Math.floor(v.length / 2)];
  return {
    platform: 'Node',
    node: process.version,
    sampleRate: wav.sampleRate,
    samples: wav.samples.length,
    seconds: wav.samples.length / wav.sampleRate,
    analyzeFlattenMs: med(flatRuns),
    analyzeFlattenRuns: flatRuns,
    analyzeOneTypeMs: med(analyzeRuns),
    analyzeOneTypeRuns: analyzeRuns,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const file = ensureLong10s();
  const result = timeNode(file);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'timing_node.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(`Node: analyzeFlatten ${fmt(result.analyzeFlattenMs, 1)} ms (3回中央値), 1種類 analyze ${fmt(result.analyzeOneTypeMs, 1)} ms, ${result.seconds.toFixed(2)} 秒 ${result.sampleRate} Hz`);
}
