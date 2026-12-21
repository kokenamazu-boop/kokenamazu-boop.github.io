// SPDX-License-Identifier: MIT
// nama_freeze の FreezeEngine.cs / PitchSnap.cs の写し (../voice-lab/cs/) と
// lab/voice/dsp/freeze.js を同じ入力で比べる。
//   - freeze: 実声 1〜7 (モノラル)、合成ステレオ、サンプルレート違い、端の位置
//   - resample: 窓付き sinc の補間 (PitchResampler.Convert)
// 差の音量が元の音より 60dB 以上小さいことを確かめる。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  inDir, outDir, voiceLabDir, readWav, writeWavFloat32, fmt,
} from './audio-utils.mjs';
import { freeze, resamplePitch } from '../dsp/freeze.js';

const csDir = path.join(voiceLabDir, 'cs');
const refExe = path.join(csDir, 'FreezeRef.exe');
const workDir = path.join(outDir, 'freeze_ref');

function findCsc() {
  const candidates = [
    process.env.CSC_PATH,
    'C:/Windows/Microsoft.NET/Framework64/v4.0.30319/csc.exe',
    'C:/Windows/Microsoft.NET/Framework/v4.0.30319/csc.exe',
  ].filter(Boolean);
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return null;
}

export function ensureFreezeRef() {
  const sources = ['FreezeEngine.cs', 'PitchSnap.cs', 'FreezeRef.cs'].map((f) => path.join(csDir, f));
  if (fs.existsSync(refExe)) {
    const exeTime = fs.statSync(refExe).mtimeMs;
    if (sources.every((f) => !fs.existsSync(f) || fs.statSync(f).mtimeMs <= exeTime)) return refExe;
  }
  for (const f of sources) {
    if (!fs.existsSync(f)) throw new Error(`missing C# source copy: ${f}`);
  }
  const csc = findCsc();
  if (!csc) throw new Error('csc.exe not found (set CSC_PATH)');
  const r = spawnSync(csc, [
    '-nologo', '-codepage:65001', '-optimize+', '-out:' + refExe,
    ...sources,
  ], { encoding: 'utf8', windowsVerbatimArguments: false });
  if (r.status !== 0) throw new Error(`csc failed: ${r.stderr || r.stdout}`);
  return refExe;
}

function runRef(args) {
  const r = spawnSync(refExe, args, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`FreezeRef failed: ${r.stderr || r.stdout}`);
}

function diffDb(jsChannels, refChannels, originalChannels) {
  let diff = 0;
  let orig = 0;
  let maxDiff = 0;
  let maxAt = 0;
  const frames = jsChannels[0].length;
  for (let c = 0; c < originalChannels.length; ++c) {
    const src = originalChannels[c];
    for (let i = 0; i < src.length; ++i) orig += src[i] * src[i];
  }
  for (let c = 0; c < jsChannels.length; ++c) {
    const a = jsChannels[c];
    const b = refChannels[c] || new Float32Array(frames);
    for (let i = 0; i < frames; ++i) {
      const d = a[i] - b[i];
      diff += d * d;
      if (Math.abs(d) > maxDiff) { maxDiff = Math.abs(d); maxAt = i; }
    }
  }
  const db = orig > 0 ? 10 * Math.log10(Math.max(1e-300, diff) / orig) : -Infinity;
  return { diffDb: db, maxDiff, maxAt };
}

function compareFreezeCase(name, wav, position, seconds, windowMs, options = {}) {
  const id = name.replace(/[^a-zA-Z0-9_-]+/g, '_');
  const inFile = path.join(workDir, `${id}_in.wav`);
  const refFile = path.join(workDir, `${id}_ref.wav`);
  fs.mkdirSync(workDir, { recursive: true });
  writeWavFloat32(inFile, wav.channels, wav.sampleRate, wav.channels.length);
  runRef(['freeze', inFile, refFile, String(position), String(seconds), String(windowMs)]);
  const ref = readWav(refFile);
  const js = freeze(wav.channels, wav.sampleRate, { position, seconds, windowMs });
  const lengthOk = js.channels.length === ref.channels.length
    && js.channels[0].length === ref.channels[0].length;
  const d = diffDb(js.channels, ref.channels, wav.channels);
  return {
    name, kind: 'freeze', channels: wav.channels.length, sampleRate: wav.sampleRate,
    position, seconds, windowMs, frames: js.frames, refFrames: ref.channels[0].length,
    lengthOk, diffDb: d.diffDb, maxDiff: d.maxDiff, maxAtSeconds: d.maxAt / wav.sampleRate,
    pass: lengthOk && d.diffDb <= -60,
  };
}

function compareResampleCase(name, wav, ratio, frames) {
  const id = name.replace(/[^a-zA-Z0-9_-]+/g, '_');
  const inFile = path.join(workDir, `${id}_in.wav`);
  const refFile = path.join(workDir, `${id}_ref.wav`);
  fs.mkdirSync(workDir, { recursive: true });
  writeWavFloat32(inFile, wav.channels, wav.sampleRate, wav.channels.length);
  runRef(['resample', inFile, refFile, String(ratio), String(frames)]);
  const ref = readWav(refFile);
  const js = resamplePitch(wav.channels, wav.sampleRate, ratio, frames);
  const lengthOk = js.channels.length === ref.channels.length
    && js.channels[0].length === ref.channels[0].length;
  const d = diffDb(js.channels, ref.channels, wav.channels);
  return {
    name, kind: 'resample', channels: wav.channels.length, sampleRate: wav.sampleRate,
    ratio, frames, lengthOk, diffDb: d.diffDb, maxDiff: d.maxDiff,
    maxAtSeconds: d.maxAt / wav.sampleRate, pass: lengthOk && d.diffDb <= -60,
  };
}

function sineWav(sr, channels, seconds, fn) {
  const n = Math.round(sr * seconds);
  const list = [];
  for (let c = 0; c < channels; ++c) {
    const a = new Float32Array(n);
    for (let i = 0; i < n; ++i) a[i] = fn(i, c, sr);
    list.push(a);
  }
  return { sampleRate: sr, channels: list };
}

export function runFreezeComparison() {
  ensureFreezeRef();
  const rows = [];
  for (let k = 1; k <= 7; ++k) {
    const wav = readWav(path.join(inDir, `real${k}.wav`));
    const dur = wav.channels[0].length / wav.sampleRate;
    const pos = Math.min(1.0, dur * 0.35);
    rows.push(compareFreezeCase(`実声${k} 1.0秒 幅60`, wav, pos, 1.0, 60));
    rows.push(compareFreezeCase(`実声${k} 2.35秒 幅20`, wav, Math.min(dur - 0.01, pos + 0.2), 2.35, 20));
  }
  const r1 = readWav(path.join(inDir, 'real1.wav'));
  rows.push(compareFreezeCase('実声1 幅150', r1, 0.5, 0.5, 150));
  rows.push(compareFreezeCase('実声1 端 0秒', r1, 0, 0.25, 60));
  rows.push(compareFreezeCase('実声1 端 末尾', r1, r1.channels[0].length / r1.sampleRate, 0.25, 60));

  const antiphase = sineWav(48000, 2, 1.2, (i, c, sr) => (c === 0 ? 1 : -1) * 0.3 * Math.sin(2 * Math.PI * 183.7 * i / sr));
  rows.push(compareFreezeCase('ステレオ 逆相', antiphase, 0.5, 0.75, 60));
  const rightOnly = sineWav(48000, 2, 1.2, (i, c, sr) => (c === 0 ? 0 : 0.25 * Math.sin(2 * Math.PI * 302.19 * i / sr)));
  rows.push(compareFreezeCase('ステレオ 右だけ', rightOnly, 0.6, 0.5, 60));
  const stereoMix = sineWav(48000, 2, 1.5, (i, c, sr) => 0.22 * Math.sin(2 * Math.PI * (220 + 37 * c) * i / sr) + 0.08 * Math.sin(2 * Math.PI * (510 - 90 * c) * i / sr));
  rows.push(compareFreezeCase('ステレオ 2音', stereoMix, 0.7, 1.25, 60));

  for (const sr of [44100, 96000]) {
    const wav = sineWav(sr, 1, 1.0, (i, c, s) => 0.28 * Math.sin(2 * Math.PI * 237.37 * i / s));
    rows.push(compareFreezeCase(`サンプルレート ${sr}`, wav, 0.4, 0.5, 60));
  }

  for (const ratio of [0.75, 0.9438743126816935, 1.12, 1.3348398541700344, 1.5]) {
    const frames = 36000;
    rows.push(compareResampleCase(`補間 ratio ${ratio.toFixed(4)}`, r1, ratio, frames));
  }
  const stereoResample = sineWav(48000, 2, 1.5, (i, c, sr) => 0.25 * Math.sin(2 * Math.PI * (260 + 80 * c) * i / sr));
  rows.push(compareResampleCase('補間 ステレオ', stereoResample, 1.2, 48000));
  return rows;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const rows = runFreezeComparison();
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'compare_freeze.json'), JSON.stringify(rows, null, 2) + '\n');
  console.log('| 確認 | 種類 | 差 (元の音比) | 最大差 | 長さ | 判定 |');
  console.log('| --- | --- | ---: | ---: | --- | --- |');
  for (const r of rows) {
    console.log(`| ${r.name} | ${r.kind} | ${Number.isFinite(r.diffDb) ? fmt(r.diffDb, 2) + ' dB' : '-∞ dB'} | ${r.maxDiff.toExponential(2)} | ${r.lengthOk ? '一致' : '不一致'} | ${r.pass ? '合格' : '不合格'} |`);
  }
  const failed = rows.filter((r) => !r.pass);
  console.log(`\n60dB 以上小さい (合格): ${rows.length - failed.length}/${rows.length}`);
  if (failed.length) process.exitCode = 1;
}
