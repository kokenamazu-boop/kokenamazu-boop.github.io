// SPDX-License-Identifier: AGPL-3.0-only
// Edge の Web Worker で flattenNatural を読み、10 秒音声の
// 検出から仕上げまでの時間を測る。
import { analyze, analyzeFlatten } from '../dsp/pitch.js';
import { flattenNatural } from '../dsp/natural.js';

function parseWavFloat32(buffer) {
  const dv = new DataView(buffer);
  const tag = (o) => String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('not RIFF/WAVE');
  let pos = 12;
  let rate = 0, channels = 0, bits = 0, format = 0;
  let dataOffset = -1, dataSize = 0;
  while (pos + 8 <= buffer.byteLength) {
    const id = tag(pos);
    const size = dv.getUint32(pos + 4, true);
    const body = pos + 8;
    if (id === 'fmt ') {
      format = dv.getUint16(body, true);
      channels = dv.getUint16(body + 2, true);
      rate = dv.getUint32(body + 4, true);
      bits = dv.getUint16(body + 14, true);
      if (format === 0xfffe && size >= 40) format = dv.getUint16(body + 24, true);
    } else if (id === 'data') {
      dataOffset = body;
      dataSize = Math.min(size, buffer.byteLength - body);
      break;
    }
    pos = body + size + (size & 1);
  }
  if (format !== 3 || channels !== 1 || bits !== 32 || dataOffset < 0) {
    throw new Error(`unsupported WAV: format=${format} ch=${channels} bits=${bits}`);
  }
  const n = Math.floor(dataSize / 4);
  const samples = new Float32Array(n);
  for (let i = 0; i < n; ++i) samples[i] = dv.getFloat32(dataOffset + i * 4, true);
  return { sampleRate: rate, samples };
}

function peakOf(samples) {
  let p = 0;
  for (let i = 0; i < samples.length; ++i) p = Math.max(p, Math.abs(samples[i]));
  return p;
}

function pipeline(samples, sr) {
  const flat = analyzeFlatten(samples, samples.length, sr, { raiseCorrections: false });
  const type = flat.inputType;
  const analysis = analyze(samples, samples.length, sr, type, { raiseCorrections: false });
  const note = flat.medianNote > 0 ? Math.round(flat.medianNote) : 60;
  const result = flattenNatural(samples, sr, analysis, { note, strength: 1.0 });
  return { flat, type, analysis, note, result };
}

self.onmessage = async (event) => {
  try {
    const response = await fetch(event.data.wavUrl);
    if (!response.ok) throw new Error(`fetch failed: ${response.status}`);
    const wav = parseWavFloat32(await response.arrayBuffer());
    const med = (v) => v.slice().sort((a, b) => a - b)[Math.floor(v.length / 2)];

    // ならす
    const warm = pipeline(wav.samples, wav.sampleRate);
    const totalRuns = [];
    let last = null;
    for (let r = 0; r < 3; ++r) {
      const t0 = performance.now();
      last = pipeline(wav.samples, wav.sampleRate);
      totalRuns.push(performance.now() - t0);
    }
    const naturalRuns = [];
    for (let r = 0; r < 3; ++r) {
      const t0 = performance.now();
      flattenNatural(wav.samples, wav.sampleRate, last.analysis, {
        note: last.note, strength: 1.0,
      });
      naturalRuns.push(performance.now() - t0);
    }
    self.postMessage({
      ok: true,
      result: {
        platform: 'Edge Web Worker',
        userAgent: navigator.userAgent,
        sampleRate: wav.sampleRate,
        samples: wav.samples.length,
        seconds: wav.samples.length / wav.sampleRate,
        inputType: last.type,
        note: last.note,
        totalMs: med(totalRuns),
        totalRuns,
        naturalMs: med(naturalRuns),
        naturalRuns,
        peak: peakOf(last.result.samples),
        warmPeak: peakOf(warm.result.samples),
      },
    });
  } catch (err) {
    self.postMessage({ ok: false, error: String(err && err.stack || err) });
  }
};
