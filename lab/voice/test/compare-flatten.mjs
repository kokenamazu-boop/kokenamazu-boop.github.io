// SPDX-License-Identifier: AGPL-3.0-only
// C++ 版 (../voice-lab/build/ref/flatten_ref.exe) と JS 版 (flatten.js) を
// 同じ 48kHz モノラル 32bit float の WAV に通して比べる (VST の設定 = raiseCorrections true)。
// 強さ 100% と 50%、実声 1〜7 と合成音 9 本。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  inDir, synDir, outDir, refDir, voiceLabDir, readWav, fmt,
} from './audio-utils.mjs';
import { SYNTHS, writeSyntheticFiles } from './synthetic.mjs';
import { analyze, analyzeFlatten } from '../dsp/pitch.js';
import { flatten } from '../dsp/flatten.js';

const refExe = path.join(voiceLabDir, 'build', 'ref', 'flatten_ref.exe');

export function materialList() {
  const items = [];
  for (let i = 1; i <= 7; ++i) {
    items.push({ id: `real${i}`, label: `実声${i}`, file: path.join(inDir, `real${i}.wav`) });
  }
  for (const spec of SYNTHS) {
    items.push({
      id: `synth_${spec.id}`, label: `合成音 ${spec.label}`,
      file: path.join(synDir, `synth_${spec.id}.wav`),
    });
  }
  return items;
}

export function targetNoteFor(flat) {
  return flat.medianNote > 0 ? Math.round(flat.medianNote) : 60;
}

export function runFlattenComparison() {
  writeSyntheticFiles(48000);
  const items = materialList();
  const rows = [];
  for (const item of items) {
    const wav = readWav(item.file);
    const flat = analyzeFlatten(wav.samples, wav.samples.length, wav.sampleRate);
    const type = flat.inputType;
    const note = targetNoteFor(flat);
    const analysis = analyze(wav.samples, wav.samples.length, wav.sampleRate, type);
    const entry = { id: item.id, label: item.label, type, note, strength: {} };
    for (const strength of [1.0, 0.5]) {
      const refWav = path.join(refDir, 'flatten', `${item.id}_s${strength}.wav`);
      fs.mkdirSync(path.dirname(refWav), { recursive: true });
      const r = spawnSync(refExe, [item.file, refWav, String(note), String(strength), String(type)],
        { encoding: 'utf8' });
      if (r.status !== 0) throw new Error(`flatten_ref failed: ${r.stderr || r.stdout}`);
      const cpp = readWav(refWav).samples;
      const js = flatten(wav.samples, wav.sampleRate, analysis, { note, strength }).samples;
      let diff = 0, orig = 0, maxDiff = 0, maxAt = 0;
      for (let i = 0; i < js.length; ++i) {
        const d = js[i] - cpp[i];
        diff += d * d;
        orig += wav.samples[i] * wav.samples[i];
        if (Math.abs(d) > maxDiff) { maxDiff = Math.abs(d); maxAt = i; }
      }
      const diffDb = orig > 0 ? 10 * Math.log10(Math.max(1e-300, diff) / orig) : -Infinity;
      entry.strength[String(strength)] = {
        diffDb, maxDiff, maxAtSeconds: maxAt / wav.sampleRate,
        pass: diffDb <= -50,
      };
    }
    rows.push(entry);
  }
  return rows;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const rows = runFlattenComparison();
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'compare_flatten.json'), JSON.stringify(rows, null, 2) + '\n');
  console.log('| 素材 | 種類 | 目標 | 100% 差 (元の音比) | 100% 判定 | 50% 差 (元の音比) | 50% 判定 |');
  console.log('| --- | ---: | ---: | ---: | --- | ---: | --- |');
  for (const r of rows) {
    const a = r.strength['1'], b = r.strength['0.5'];
    const fd = (v) => (Number.isFinite(v) ? `${fmt(v, 2)} dB` : '−∞ dB');
    console.log(`| ${r.label} | ${r.type} | ${r.note} | ${fd(a.diffDb)} | ${a.pass ? '合格' : '不合格'} | ${fd(b.diffDb)} | ${b.pass ? '合格' : '不合格'} |`);
  }
  const failed = rows.filter((r) => !r.strength['1'].pass || !r.strength['0.5'].pass);
  console.log(`\n50dB 以上小さい (合格): ${rows.filter((r) => r.strength['1'].pass).length}/${rows.length} (100%), ${rows.filter((r) => r.strength['0.5'].pass).length}/${rows.length} (50%)`);
  for (const r of failed) {
    console.log(`不合格 ${r.label}: 100% ${fmt(r.strength['1'].diffDb, 2)} dB (最大差 ${fmt(r.strength['1'].maxAtSeconds, 3)} 秒), 50% ${fmt(r.strength['0.5'].diffDb, 2)} dB (最大差 ${fmt(r.strength['0.5'].maxAtSeconds, 3)} 秒)`);
  }
}
