// 調整用の実際の曲 8 曲 (48kHz の WAV、番号順) で analyzeSong を測る。
// 使い方: node lab/bpm/test/measure-tune.mjs <wav のあるフォルダ> [結果の JSON のパス]
// フォルダには tune1.wav ... tune8.wav を置く。曲名や元のファイル名は使わない。
import fs from 'node:fs';
import path from 'node:path';
import { analyzeSong } from '../dsp/index.js';
import { readWavFloat32, fmt } from './audio-utils.mjs';

// 公開値 (番号順)。0.02 BPM 以内を正解とする。
const PUBLIC_BPM = [220, 172, 160, 135, 122, 95, 78, 72];

export function measureTuneDir(dir, maxCount = 8) {
  const rows = [];
  for (let n = 1; n <= maxCount; ++n) {
    const file = path.join(dir, `tune${n}.wav`);
    if (!fs.existsSync(file)) throw new Error(`missing tune${n}.wav`);
    const wav = readWavFloat32(file);
    const t0 = Date.now();
    const result = analyzeSong(wav.samples, wav.sampleRate);
    const ms = Date.now() - t0;
    const publicBpm = PUBLIC_BPM[n - 1];
    const bpm = result.status === 'ok' ? result.bpm : null;
    const firstCorrect = bpm !== null && Math.abs(bpm - publicBpm) <= 0.02;
    let fixedBy = null;
    let correctedBpm = bpm;
    if (bpm !== null) {
      if (firstCorrect) fixedBy = 'same';
      else {
        for (const c of result.bpmCandidates || []) {
          if (Math.abs(c.bpm - publicBpm) <= 0.02 * Math.max(1, c.bpm / publicBpm)) {
            fixedBy = c.type;
            correctedBpm = c.bpm;
            break;
          }
        }
      }
    }
    rows.push({
      label: `調${n}`,
      publicBpm,
      bpm,
      firstCorrect,
      fixedBy,
      anyLevelCorrect: fixedBy !== null,
      correctedBpm,
      differsFromPublicBy02: bpm !== null && Math.abs(bpm - publicBpm) >= 0.02,
      beatOffset: result.beatOffset,
      downbeat: result.downbeat,
      keys: result.keys,
      tuningCents: result.tuningCents,
      drift: result.drift,
      bpmCandidates: result.bpmCandidates,
      confidence: result.confidence,
      status: result.status,
      reason: result.reason,
      ms,
    });
    console.log(
      `${`調${n}`} 公開 ${publicBpm} -> ${bpm === null ? '—' : fmt(bpm, 3)}`
      + ` | 最初から ${firstCorrect ? 'OK' : 'NG'} 半分/倍 ${fixedBy || '—'}`
      + ` | 拍頭 ${fmt(result.beatOffset, 3)} 1拍目 ${fmt(result.downbeat?.offset, 3)}`
      + ` | 調 ${result.keys.map((k) => `${k.name}(${k.score})`).join(', ')}`
      + ` | 調律 ${fmt(result.tuningCents, 1)} cent`
      + ` | steady ${result.drift?.steady} dev ${fmt(result.drift?.maxBpmDeviation, 2)} shift ${fmt(result.drift?.maxShift, 3)}`
      + ` | ${ms}ms`
    );
  }
  const summary = {
    total: rows.length,
    firstCorrect: rows.filter((r) => r.firstCorrect).length,
    anyLevelCorrect: rows.filter((r) => r.anyLevelCorrect).length,
    differsBy02: rows.filter((r) => r.differsFromPublicBy02).map((r) => r.label),
  };
  console.log(JSON.stringify(summary, null, 2));
  return { summary, rows };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const dir = process.argv[2];
  if (!dir) throw new Error('usage: node lab/bpm/test/measure-tune.mjs <wav dir> [json out]');
  const out = measureTuneDir(path.resolve(dir));
  if (process.argv[3]) {
    fs.mkdirSync(path.dirname(path.resolve(process.argv[3])), { recursive: true });
    fs.writeFileSync(path.resolve(process.argv[3]), JSON.stringify(out, null, 2) + '\n');
  }
}
