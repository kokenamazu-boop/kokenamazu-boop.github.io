// 頭を 0 / 117 / 240 / 575 / 1000 / 2400 サンプル切り落として測り、
// BPM・1拍目・調の 1 番目が同じかを確かめる。
// 使い方: node lab/bpm/test/measure-stability.mjs <tune の wav フォルダ> <score の wav フォルダ> <w の wav フォルダ> [JSON 出力]
// フォルダには tune1.wav..tune8.wav、score1.wav..score3.wav、w01.wav..w12.wav を置く。
import fs from 'node:fs';
import path from 'node:path';
import { analyzeSong } from '../dsp/index.js';
import { readWavFloat32, fmt } from './audio-utils.mjs';

export const TRIM_OFFSETS = [0, 117, 240, 575, 1000, 2400];

export function measureStabilityJobs(jobs) {
  const rows = [];
  for (const job of jobs) {
    const wav = readWavFloat32(job.file);
    const runs = [];
    for (const off of TRIM_OFFSETS) {
      const samples = off ? wav.samples.subarray(off) : wav.samples;
      const r = analyzeSong(samples, wav.sampleRate);
      runs.push({
        off,
        status: r.status,
        bpm: r.status === 'ok' ? r.bpm : null,
        downbeat: r.status === 'ok' ? r.downbeat.offset : null,
        key1: r.keys && r.keys[0] ? r.keys[0].name : null,
      });
    }
    const r0 = runs[0];
    let bpmMax = 0;
    let downMax = 0;
    let bpmOk = r0.status === 'ok';
    let downOk = r0.status === 'ok';
    let keyOk = r0.status === 'ok';
    for (const r of runs) {
      if (r0.status !== 'ok' || r.status !== 'ok') {
        bpmOk = false; downOk = false; keyOk = false; continue;
      }
      bpmMax = Math.max(bpmMax, Math.abs(r.bpm - r0.bpm));
      const bar = 4 * (60 / r0.bpm);
      const adj = r.downbeat + r.off / wav.sampleRate;
      let d = (adj - r0.downbeat) % bar;
      if (d < 0) d += bar;
      downMax = Math.max(downMax, Math.min(d, bar - d));
      if (r.key1 !== r0.key1) keyOk = false;
    }
    if (bpmMax > 0.02) bpmOk = false;
    if (downMax > 0.01) downOk = false;
    const ok = bpmOk && downOk && keyOk;
    rows.push({
      label: job.label,
      status: r0.status,
      bpm: r0.bpm,
      key1: r0.key1,
      bpmMax,
      downMax,
      bpmOk,
      downOk,
      keyOk,
      ok,
      runs,
    });
    console.log(
      `${job.label} BPM ${fmt(r0.bpm, 3)} 差 ${fmt(bpmMax, 4)} ${bpmOk ? 'OK' : 'NG'}`
      + ` | 1拍目 差 ${fmt(downMax, 4)} 秒 ${downOk ? 'OK' : 'NG'}`
      + ` | 調 ${r0.key1} ${keyOk ? 'OK' : 'NG'}`
      + ` | ${ok ? 'OK' : 'NG'}`,
    );
  }
  return {
    summary: {
      total: rows.length,
      ok: rows.filter((r) => r.ok).length,
      bpmOk: rows.filter((r) => r.bpmOk).length,
      downOk: rows.filter((r) => r.downOk).length,
      keyOk: rows.filter((r) => r.keyOk).length,
      failed: rows.filter((r) => !r.ok).map((r) => r.label),
    },
    rows,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const [tuneDir, scoreDir, wDir, outFile] = process.argv.slice(2);
  if (!tuneDir || !scoreDir || !wDir) {
    throw new Error('usage: node lab/bpm/test/measure-stability.mjs <tuneDir> <scoreDir> <wDir> [json out]');
  }
  const jobs = [];
  for (let n = 1; n <= 8; ++n) jobs.push({ label: `調${n}`, file: path.join(path.resolve(tuneDir), `tune${n}.wav`) });
  for (let n = 1; n <= 3; ++n) jobs.push({ label: `譜${n}`, file: path.join(path.resolve(scoreDir), `score${n}.wav`) });
  for (let n = 1; n <= 12; ++n) jobs.push({ label: `w${String(n).padStart(2, '0')}`, file: path.join(path.resolve(wDir), `w${String(n).padStart(2, '0')}.wav`) });
  const result = measureStabilityJobs(jobs);
  console.log(JSON.stringify(result.summary, null, 2));
  if (outFile) {
    fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
    fs.writeFileSync(path.resolve(outFile), JSON.stringify(result, null, 2) + '\n');
  }
}
