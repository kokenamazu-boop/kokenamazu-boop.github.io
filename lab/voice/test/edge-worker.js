// SPDX-License-Identifier: AGPL-3.0-only
// Edge の Web Worker で pitch.js を読み、WAV を解析して時間を返す。
import { analyze, analyzeFlatten } from '../dsp/pitch.js';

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

self.onmessage = async (event) => {
  try {
    const url = event.data.wavUrl;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`fetch failed: ${response.status}`);
    const wav = parseWavFloat32(await response.arrayBuffer());
    // 1 回ならしてから 3 回計測
    analyzeFlatten(wav.samples, wav.samples.length, wav.sampleRate);
    const flatRuns = [];
    const analyzeRuns = [];
    let type = 3;
    for (let r = 0; r < 3; ++r) {
      let t0 = performance.now();
      const flat = analyzeFlatten(wav.samples, wav.samples.length, wav.sampleRate);
      flatRuns.push(performance.now() - t0);
      type = flat.inputType;
      t0 = performance.now();
      analyze(wav.samples, wav.samples.length, wav.sampleRate, type);
      analyzeRuns.push(performance.now() - t0);
    }
    const med = (v) => v.slice().sort((a, b) => a - b)[Math.floor(v.length / 2)];
    self.postMessage({
      ok: true,
      result: {
        platform: 'Edge Web Worker',
        userAgent: navigator.userAgent,
        sampleRate: wav.sampleRate,
        samples: wav.samples.length,
        seconds: wav.samples.length / wav.sampleRate,
        inputType: type,
        analyzeFlattenMs: med(flatRuns),
        analyzeFlattenRuns: flatRuns,
        analyzeOneTypeMs: med(analyzeRuns),
        analyzeOneTypeRuns: analyzeRuns,
      },
    });
  } catch (err) {
    self.postMessage({ ok: false, error: String(err && err.stack || err) });
  }
};
