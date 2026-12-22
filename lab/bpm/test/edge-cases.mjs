// 無音・雑音だけ・3 秒の音・拍の無い持続音で、例外や NaN が出ないことを確かめる。
// 拍が分からない入力では status が unknown になることも見る。
import fs from 'node:fs';
import path from 'node:path';
import { analyzeSong } from '../dsp/index.js';
import { outDir } from './audio-utils.mjs';

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function findNonFinite(value, where = 'result') {
  if (value === null || value === undefined) return [];
  if (typeof value === 'number') return Number.isFinite(value) ? [] : [where];
  if (Array.isArray(value)) {
    return value.flatMap((v, i) => findNonFinite(v, `${where}[${i}]`));
  }
  if (typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => findNonFinite(v, `${where}.${k}`));
  }
  return [];
}

const sr = 48000;
const rngNoise = mulberry32(42);
const noise = new Float32Array(sr * 5);
for (let i = 0; i < noise.length; ++i) noise[i] = (rngNoise() * 2 - 1) * 0.3;

const short3 = new Float32Array(sr * 3);
for (let i = 0; i < short3.length; ++i) {
  const t = i / sr;
  short3[i] = 0.3 * Math.sin(2 * Math.PI * 120 * t) * Math.exp(-((t % 0.5) * 8));
}

const tone = new Float32Array(sr * 10);
for (let i = 0; i < tone.length; ++i) {
  const t = i / sr;
  tone[i] = 0.2 * Math.sin(2 * Math.PI * 220 * t)
    + 0.1 * Math.sin(2 * Math.PI * 330 * t)
    + 0.05 * Math.sin(2 * Math.PI * 660 * t);
}

const cases = [
  { name: '無音 5 秒', samples: new Float32Array(sr * 5) },
  { name: '雑音だけ 5 秒', samples: noise },
  { name: '3 秒の音', samples: short3 },
  { name: '拍の無い持続音 10 秒', samples: tone },
  { name: '空 (0 サンプル)', samples: new Float32Array(0) },
];

const rows = [];
let failed = false;
for (const c of cases) {
  let result;
  let error = null;
  try {
    result = analyzeSong(c.samples, sr);
  } catch (err) {
    error = String(err);
    failed = true;
  }
  const bad = result ? findNonFinite(result) : [];
  if (bad.length) failed = true;
  if (result && result.status !== 'unknown') failed = true;
  if (!result || !Number.isFinite(result.confidence?.bpm)
    || !Number.isFinite(result.confidence?.downbeat)
    || !Number.isFinite(result.confidence?.key)) {
    failed = true;
  }
  rows.push({
    name: c.name,
    status: result ? result.status : 'error',
    reason: result ? result.reason : error,
    nonFinite: bad.length,
    exception: error,
  });
}

const summary = { failed, rows };
console.log('入力 | status | reason | 非有限の数 | 例外');
for (const r of rows) {
  console.log(`${r.name} | ${r.status} | ${r.reason} | ${r.nonFinite} | ${r.exception || 'なし'}`);
}
console.log(failed ? 'NG' : 'OK');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'edge_cases_bpm.json'), JSON.stringify(summary, null, 2) + '\n');
if (failed) process.exitCode = 1;
