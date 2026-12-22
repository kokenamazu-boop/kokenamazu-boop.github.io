// Edge の Web Worker の中で 4 分の曲を解析し、時間を返す。
import { analyzeSong } from '../dsp/index.js';

function parseWavFloat32(buffer) {
  const view = new DataView(buffer);
  const text = (offset, len) => String.fromCharCode(...new Uint8Array(buffer, offset, len));
  if (text(0, 4) !== 'RIFF' || text(8, 4) !== 'WAVE') throw new Error('not RIFF/WAVE');
  let pos = 12;
  let format = 0, channels = 0, sampleRate = 0, bits = 0;
  let dataOffset = -1, dataSize = 0;
  while (pos + 8 <= view.byteLength) {
    const id = text(pos, 4);
    const size = view.getUint32(pos + 4, true);
    const body = pos + 8;
    if (id === 'fmt ') {
      format = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      bits = view.getUint16(body + 14, true);
      if (format === 0xfffe && size >= 40) format = view.getUint16(body + 24, true);
    } else if (id === 'data') {
      dataOffset = body;
      dataSize = Math.min(size, view.byteLength - body);
      break;
    }
    pos = body + size + (size & 1);
  }
  if (dataOffset < 0 || format !== 3 || bits !== 32) {
    throw new Error(`unsupported WAV: format=${format} bits=${bits}`);
  }
  const frames = Math.floor(dataSize / (4 * channels));
  const samples = new Float32Array(frames);
  for (let i = 0; i < frames; ++i) {
    let s = 0;
    for (let c = 0; c < channels; ++c) {
      s += view.getFloat32(dataOffset + (i * channels + c) * 4, true);
    }
    samples[i] = s / channels;
  }
  return { samples, sampleRate, channels };
}

self.onmessage = async (ev) => {
  try {
    const { wavUrl } = ev.data;
    const res = await fetch(wavUrl);
    if (!res.ok) throw new Error('fetch failed: ' + res.status);
    const arrayBuffer = await res.arrayBuffer();
    const wav = parseWavFloat32(arrayBuffer);
    analyzeSong(wav.samples, wav.sampleRate);
    const runs = [];
    let result = null;
    for (let r = 0; r < 3; ++r) {
      const t0 = performance.now();
      result = analyzeSong(wav.samples, wav.sampleRate);
      runs.push(performance.now() - t0);
    }
    runs.sort((a, b) => a - b);
    self.postMessage({
      ok: true,
      result: {
        platform: 'Microsoft Edge (Web Worker)',
        sampleRate: wav.sampleRate,
        samples: wav.samples.length,
        seconds: wav.samples.length / wav.sampleRate,
        analyzeMs: runs[1],
        runs,
        bpm: result.bpm,
        status: result.status,
      },
    });
  } catch (err) {
    self.postMessage({ ok: false, error: String(err && err.stack ? err.stack : err) });
  }
};
