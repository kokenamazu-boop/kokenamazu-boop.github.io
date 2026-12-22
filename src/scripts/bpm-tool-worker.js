// SPDX-License-Identifier: AGPL-3.0-only
// 「曲の BPM と調」ページの Web Worker。
// 48kHz・モノラルにそろえた音を lab/bpm/dsp/ の analyzeSong にそのまま渡す。
// 計算はすべてブラウザの中で行い、外部への通信は無い。
import { analyzeSong } from '../../lab/bpm/dsp/index.js';

const SAMPLE_RATE = 48000;

self.onmessage = (event) => {
  const msg = event.data || {};
  try {
    const samples = msg.samples instanceof Float32Array
      ? msg.samples
      : new Float32Array(msg.samples || []);
    const result = analyzeSong(samples, SAMPLE_RATE);
    self.postMessage({ ok: true, id: msg.id, result });
  } catch (err) {
    self.postMessage({
      ok: false,
      id: msg.id,
      error: String((err && err.message) || err),
    });
  }
};
