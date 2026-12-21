// SPDX-License-Identifier: AGPL-3.0-only
// 実声 1〜7 で、フレームごとの自信 (cm) と補正の印を集計する。
import fs from 'node:fs';
import path from 'node:path';
import {
  inDir, outDir, readWav, median, percentile, fmt,
} from './audio-utils.mjs';
import { analyze, analyzeFlatten } from '../dsp/pitch.js';

const STAGES = ['tracked', 'cepstral', 'guard', 'shortLow', 'complement'];

export function runConfidence() {
  const rows = [];
  for (let k = 1; k <= 7; ++k) {
    const wav = readWav(path.join(inDir, `real${k}.wav`));
    const flat = analyzeFlatten(wav.samples, wav.samples.length, wav.sampleRate);
    const a = analyze(wav.samples, wav.samples.length, wav.sampleRate, flat.inputType);
    const voicedCm = [], unvoicedCm = [], correctedCm = [], normalCm = [];
    const stageCounts = Object.fromEntries(STAGES.map((s) => [s, 0]));
    let voiced = 0, corrected = 0;
    for (let i = 0; i < a.f0.length; ++i) {
      if (a.f0[i] > 0) {
        voiced++;
        voicedCm.push(a.cm[i]);
        if (a.corrected[i]) {
          corrected++;
          correctedCm.push(a.cm[i]);
        } else {
          normalCm.push(a.cm[i]);
        }
        for (const s of STAGES) if (a.corrections[s][i]) stageCounts[s]++;
      } else {
        unvoicedCm.push(a.cm[i]);
      }
    }
    rows.push({
      id: `real${k}`,
      inputType: flat.inputType,
      frames: a.f0.length,
      voiced,
      corrected,
      correctedPct: voiced ? 100 * corrected / voiced : NaN,
      cmVoicedMedian: median(voicedCm),
      cmVoicedP10: percentile(voicedCm, 0.1),
      cmVoicedP90: percentile(voicedCm, 0.9),
      cmUnvoicedMedian: median(unvoicedCm),
      cmCorrectedMedian: median(correctedCm),
      cmNormalMedian: median(normalCm),
      stageCounts,
    });
  }
  return rows;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const rows = runConfidence();
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'confidence.json'), JSON.stringify(rows, null, 2) + '\n');
  console.log('| 素材 | 種類 | 有声フレーム | 補正あり | cm 中央値 (有声) | cm 10% | cm 90% | cm 中央値 (無声) | 補正ありの cm | 補正なしの cm | 段ごとの数 |');
  console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |');
  for (const r of rows) {
    const stages = STAGES.map((s) => `${s} ${r.stageCounts[s]}`).join(', ');
    console.log(`| ${r.id} | ${r.inputType} | ${r.voiced} | ${r.corrected} (${fmt(r.correctedPct, 1)}%) | ${fmt(r.cmVoicedMedian, 3)} | ${fmt(r.cmVoicedP10, 3)} | ${fmt(r.cmVoicedP90, 3)} | ${fmt(r.cmUnvoicedMedian, 3)} | ${fmt(r.cmCorrectedMedian, 3)} | ${fmt(r.cmNormalMedian, 3)} | ${stages} |`);
  }
}
