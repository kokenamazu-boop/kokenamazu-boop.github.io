// SPDX-License-Identifier: AGPL-3.0-only
// C++ 版 (../voice-lab/build/ref/pitch_ref.exe) と JS 版 (pitch.js) を
// 同じ 48kHz モノラル 32bit float の WAV に通して比べる。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  inDir, synDir, outDir, refDir, voiceLabDir, readWav, fmt,
} from './audio-utils.mjs';
import { SYNTHS, writeSyntheticFiles } from './synthetic.mjs';
import { analyze, analyzeFlatten } from '../dsp/pitch.js';

const refExe = path.join(voiceLabDir, 'build', 'ref', 'pitch_ref.exe');

function runRef(wavFile, jsonFile) {
  fs.mkdirSync(path.dirname(jsonFile), { recursive: true });
  const r = spawnSync(refExe, [wavFile, jsonFile], { encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error(`pitch_ref failed (${r.status}): ${r.stderr || r.stdout}`);
  }
  return JSON.parse(fs.readFileSync(jsonFile, 'utf8'));
}

function compareSeries(refF0, jsF0, refTimes, jsTimes) {
  const n = Math.min(refF0.length, jsF0.length);
  let voicedDiff = 0, both = 0, within1 = 0, maxDiff = 0;
  const diffs = [];
  for (let i = 0; i < n; ++i) {
    const rf = refF0[i], jf = jsF0[i];
    const rv = rf > 0, jv = jf > 0;
    if (rv !== jv) {
      voicedDiff++;
      diffs.push({ idx: i, time: jsTimes ? jsTimes[i] : refTimes[i], kind: 'voiced', refF0: rf, jsF0: jf });
      continue;
    }
    if (rv && jv) {
      both++;
      const d = Math.abs(1200 * Math.log2(jf / rf));
      if (d > maxDiff) maxDiff = d;
      if (d <= 1.0) within1++;
      else diffs.push({ idx: i, time: jsTimes ? jsTimes[i] : refTimes[i], kind: 'cents', refF0: rf, jsF0: jf, cents: d });
    }
  }
  const frames = Math.max(refF0.length, jsF0.length);
  const lengthDiff = refF0.length !== jsF0.length ? Math.abs(refF0.length - jsF0.length) : 0;
  return {
    frames, lengthDiff,
    voicedDiff, voicedAgreePct: frames ? 100 * (frames - voicedDiff - lengthDiff) / frames : 100,
    both, within1, within1Pct: both ? 100 * within1 / both : 100,
    maxDiffCents: maxDiff, diffs,
  };
}

function compareOne(id, wavFile) {
  const wav = readWav(wavFile);
  const ref = runRef(wavFile, path.join(refDir, `${id}.json`));
  const flatJs = analyzeFlatten(wav.samples, wav.samples.length, wav.sampleRate);
  const flatRef = ref.flatten;

  const types = [];
  const allDiffs = [];
  let selTypeStats = null;
  for (let t = 0; t <= 4; ++t) {
    const js = analyze(wav.samples, wav.samples.length, wav.sampleRate, t);
    const r = ref.types[t];
    const stats = compareSeries(r.f0, js.f0, r.times, js.times);
    const marksOk = r.marksCount === js.marks.length;
    const guardOk = r.guardActive.every((v, i) => v === js.guardActive[i])
      && r.guardHold.every((v, i) => v === js.guardHold[i]);
    types.push({
      type: t,
      voicedDiff: stats.voicedDiff,
      voicedAgreePct: stats.voicedAgreePct,
      both: stats.both,
      within1Pct: stats.within1Pct,
      maxDiffCents: stats.maxDiffCents,
      marksOk, guardOk,
    });
    if (t === flatRef.inputType) selTypeStats = stats;
    for (const d of stats.diffs) {
      const arrR = r.f0, arrJ = js.f0;
      allDiffs.push({
        id, type: t, time: d.time, kind: d.kind, refF0: d.refF0, jsF0: d.jsF0,
        cents: d.cents,
        before: { ref: arrR[d.idx - 1], js: arrJ[d.idx - 1] },
        after: { ref: arrR[d.idx + 1], js: arrJ[d.idx + 1] },
      });
    }
  }
  if (!selTypeStats) selTypeStats = compareSeries(ref.types[flatRef.inputType].f0,
    analyze(wav.samples, wav.samples.length, wav.sampleRate, flatRef.inputType).f0,
    ref.types[flatRef.inputType].times, null);

  const flatCompare = compareSeries(
    flatRef.voiced.map((v, i) => (v ? 2 ** ((flatRef.pitchCents[i] / 100 - 69) / 12) * 440 : 0)),
    flatJs.voiced.map((v, i) => (v ? 2 ** ((flatJs.pitchCents[i] / 100 - 69) / 12) * 440 : 0)),
    Array.from({ length: flatRef.voiced.length }, (_, i) => i * 0.005),
    Array.from({ length: flatJs.voiced.length }, (_, i) => i * 0.005));

  return {
    id,
    sampleRate: wav.sampleRate,
    samples: wav.samples.length,
    typeRef: flatRef.inputType,
    typeJs: flatJs.inputType,
    typeOk: flatRef.inputType === flatJs.inputType,
    stateRef: flatRef.state,
    stateJs: flatJs.state,
    stateOk: flatRef.state === flatJs.state,
    noteStartsRef: flatRef.noteStarts.length,
    noteStartsJs: flatJs.noteStarts.length,
    noteStartsOk: flatRef.noteStarts.length === flatJs.noteStarts.length,
    noteTargetsOk: JSON.stringify(flatRef.noteTargets) === JSON.stringify(flatJs.noteTargets),
    medianNoteDiff: Math.abs(flatRef.medianNote - flatJs.medianNote),
    selected: {
      frames: selTypeStats.frames,
      voicedDiff: selTypeStats.voicedDiff,
      voicedAgreePct: selTypeStats.voicedAgreePct,
      both: selTypeStats.both,
      within1Pct: selTypeStats.within1Pct,
      maxDiffCents: selTypeStats.maxDiffCents,
    },
    flattenGrid: {
      frames: flatCompare.frames,
      voicedDiff: flatCompare.voicedDiff,
      voicedAgreePct: flatCompare.voicedAgreePct,
      within1Pct: flatCompare.within1Pct,
      maxDiffCents: flatCompare.maxDiffCents,
    },
    allTypes: types,
    differs: allDiffs,
  };
}

export function runComparison() {
  writeSyntheticFiles(48000);
  const items = [];
  for (let i = 1; i <= 7; ++i) items.push({ id: `real${i}`, wav: path.join(inDir, `real${i}.wav`) });
  for (const spec of SYNTHS) items.push({ id: `synth_${spec.id}`, wav: path.join(synDir, `synth_${spec.id}.wav`) });
  const results = items.map((it) => compareOne(it.id, it.wav));
  return results;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const results = runComparison();
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'compare_cpp.json'), JSON.stringify(results, null, 2) + '\n');

  console.log('| 素材 | 種類 C++/JS | 声の一致 | 両方有声の 1 cent 以内 | 最大差 | 区切り C++/JS | 全種類の声不一致 |');
  console.log('| --- | --- | ---: | ---: | ---: | ---: | ---: |');
  for (const r of results) {
    const anyTypeDiff = r.allTypes.reduce((s, t) => s + t.voicedDiff, 0);
    console.log(`| ${r.id} | ${r.typeRef}/${r.typeJs} | ${fmt(r.selected.voicedAgreePct, 2)}% (${r.selected.voicedDiff}) | ${fmt(r.selected.within1Pct, 3)}% | ${fmt(r.selected.maxDiffCents, 4)} cent | ${r.noteStartsRef}/${r.noteStartsJs} | ${anyTypeDiff} |`);
  }
  const allDiff = results.flatMap((r) => r.differs);
  console.log(`\n基準 (1 cent 超 or 有声判定違い) の差: ${allDiff.length} フレーム`);
  if (allDiff.length > 0) {
    console.log('| 素材 | 種類 | 時刻 | 種類 | C++ Hz | JS Hz | 差 cent | 前 C++/JS | 後 C++/JS |');
    console.log('| --- | ---: | ---: | --- | ---: | ---: | ---: | --- | --- |');
    for (const d of allDiff.slice(0, 80)) {
      console.log(`| ${d.id} | ${d.type} | ${fmt(d.time, 4)} | ${d.kind} | ${fmt(d.refF0, 3)} | ${fmt(d.jsF0, 3)} | ${fmt(d.cents, 2)} | ${fmt(d.before.ref, 2)} / ${fmt(d.before.js, 2)} | ${fmt(d.after.ref, 2)} / ${fmt(d.after.js, 2)} |`);
    }
  }
}
