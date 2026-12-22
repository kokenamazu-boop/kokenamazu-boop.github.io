// 4 分の曲の解析時間を Node で測る。
// 使い方: node lab/bpm/test/timing.mjs [wavファイル]
// 引数を省略した時は、合成の曲を 4 分にして使う (WAV はリポジトリ外)。
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { analyzeSong } from '../dsp/index.js';
import {
  readWavFloat32, writeWavFloat32, outDir, fmt,
} from './audio-utils.mjs';
import { renderSong, TUNING_CONFIGS } from './synth.mjs';

export function ensureFourMinute() {
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, 'timing_4min.wav');
  if (fs.existsSync(file)) return file;
  const cfg = { ...TUNING_CONFIGS[0], id: 'timing_4min', dur: 240 };
  const r = renderSong(cfg);
  writeWavFloat32(file, r.samples, r.sampleRate);
  return file;
}

export function timeNode(file) {
  const wav = readWavFloat32(file);
  analyzeSong(wav.samples, wav.sampleRate);
  const runs = [];
  let result = null;
  for (let r = 0; r < 3; ++r) {
    const t0 = performance.now();
    result = analyzeSong(wav.samples, wav.sampleRate);
    runs.push(performance.now() - t0);
  }
  runs.sort((a, b) => a - b);
  return {
    platform: 'Node',
    node: process.version,
    sampleRate: wav.sampleRate,
    samples: wav.samples.length,
    seconds: wav.samples.length / wav.sampleRate,
    analyzeMs: runs[1],
    runs,
    bpm: result.bpm,
    status: result.status,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const file = process.argv[2] ? path.resolve(process.argv[2]) : ensureFourMinute();
  const result = timeNode(file);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'timing_node_bpm.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(`Node: analyzeSong ${fmt(result.analyzeMs, 1)} ms (3回中央値), ${result.seconds.toFixed(2)} 秒 ${result.sampleRate} Hz status=${result.status}`);
}
