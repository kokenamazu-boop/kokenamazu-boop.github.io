// SPDX-License-Identifier: AGPL-3.0-only
// テスト用の WAV (32bit float モノラル/ステレオ) の読み書きと小さな集計。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const testDir = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(testDir, '../../..');
export const voiceLabDir = path.resolve(repoRoot, '../voice-lab');
export const inDir = path.join(voiceLabDir, 'in');
export const synDir = path.join(voiceLabDir, 'syn');
export const outDir = path.join(voiceLabDir, 'out');
export const refDir = path.join(outDir, 'ref');

export function readWav(file) {
  const b = fs.readFileSync(file);
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error(`not RIFF/WAVE: ${file}`);
  }
  let pos = 12;
  let fmt = null;
  let data = null;
  while (pos + 8 <= b.length) {
    const id = b.toString('ascii', pos, pos + 4);
    const size = b.readUInt32LE(pos + 4);
    const body = pos + 8;
    if (id === 'fmt ') {
      let format = b.readUInt16LE(body);
      if (format === 0xfffe && size >= 40) format = b.readUInt16LE(body + 24);
      fmt = {
        format,
        channels: b.readUInt16LE(body + 2),
        sampleRate: b.readUInt32LE(body + 4),
        blockAlign: b.readUInt16LE(body + 12),
        bits: b.readUInt16LE(body + 14),
      };
    } else if (id === 'data') {
      data = b.subarray(body, body + Math.min(size, b.length - body));
      break;
    }
    pos = body + size + (size & 1);
  }
  if (!fmt || !data) throw new Error(`missing fmt/data: ${file}`);
  if (fmt.format !== 3 || fmt.bits !== 32) {
    throw new Error(`expected 32bit float WAV: ${file}`);
  }
  const frameCount = Math.floor(data.length / (4 * fmt.channels));
  const channels = [];
  for (let c = 0; c < fmt.channels; ++c) channels.push(new Float32Array(frameCount));
  for (let i = 0; i < frameCount; ++i) {
    for (let c = 0; c < fmt.channels; ++c) {
      channels[c][i] = data.readFloatLE((i * fmt.channels + c) * 4);
    }
  }
  return { sampleRate: fmt.sampleRate, channels, samples: channels[0] };
}

export function writeWavFloat32(file, samples, sampleRate = 48000, channels = 1) {
  const src = Array.isArray(samples) ? samples : [samples];
  if (src.length !== channels) throw new Error('channel count mismatch');
  const frames = src[0].length;
  const dataBytes = frames * channels * 4;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(3, 20); // IEEE float
  buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * channels * 4, 28);
  buf.writeUInt16LE(channels * 4, 32);
  buf.writeUInt16LE(32, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);
  let p = 44;
  for (let i = 0; i < frames; ++i) {
    for (let c = 0; c < channels; ++c) {
      buf.writeFloatLE(src[c][i], p);
      p += 4;
    }
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buf);
}

export function centsBetween(f, ref) {
  return 1200 * Math.log2(f / ref);
}

export function hzToMidiNote(hz) {
  return 69 + 12 * Math.log2(hz / 440);
}

export function hzToCents(hz) {
  return hzToMidiNote(hz) * 100;
}

export function median(values) {
  if (values.length === 0) return NaN;
  const v = Array.from(values).sort((a, b) => a - b);
  const n = v.length;
  return n % 2 === 1 ? v[n >> 1] : 0.5 * (v[(n >> 1) - 1] + v[n >> 1]);
}

export function percentile(values, p) {
  if (values.length === 0) return NaN;
  const v = Array.from(values).sort((a, b) => a - b);
  const idx = p * (v.length - 1);
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return v[lo] + (v[hi] - v[lo]) * (idx - lo);
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function rms(samples, from = 0, to = samples.length) {
  let s = 0;
  for (let i = from; i < to; ++i) s += samples[i] * samples[i];
  return Math.sqrt(s / Math.max(1, to - from));
}

export function fmt(n, digits = 3) {
  if (!Number.isFinite(n)) return '—';
  return Number(n).toFixed(digits);
}

export function writeWavInt24(file, samples, sampleRate = 48000) {
  const frames = samples.length;
  const dataBytes = frames * 3;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 3, 28);
  buf.writeUInt16LE(3, 32);
  buf.writeUInt16LE(24, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);
  let p = 44;
  for (let i = 0; i < frames; ++i) {
    const v = Math.max(-1, Math.min(1, Number.isFinite(samples[i]) ? samples[i] : 0));
    const iv = Math.round(v * 8388607);
    buf.writeIntLE(iv, p, 3);
    p += 3;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buf);
}

export function readWavInt24(file) {
  const b = fs.readFileSync(file);
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error(`not RIFF/WAVE: ${file}`);
  }
  let pos = 12;
  let fmt = null;
  let data = null;
  while (pos + 8 <= b.length) {
    const id = b.toString('ascii', pos, pos + 4);
    const size = b.readUInt32LE(pos + 4);
    const body = pos + 8;
    if (id === 'fmt ') {
      let format = b.readUInt16LE(body);
      if (format === 0xfffe && size >= 40) format = b.readUInt16LE(body + 24);
      fmt = {
        format,
        channels: b.readUInt16LE(body + 2),
        sampleRate: b.readUInt32LE(body + 4),
        bits: b.readUInt16LE(body + 14),
      };
    } else if (id === 'data') {
      data = b.subarray(body, body + Math.min(size, b.length - body));
      break;
    }
    pos = body + size + (size & 1);
  }
  if (!fmt || !data) throw new Error(`missing fmt/data: ${file}`);
  if (fmt.format !== 1 || fmt.bits !== 24 || fmt.channels !== 1) {
    throw new Error(`expected 24bit mono PCM WAV: ${file}`);
  }
  const n = Math.floor(data.length / 3);
  const samples = new Float32Array(n);
  for (let i = 0; i < n; ++i) samples[i] = data.readIntLE(i * 3, 3) / 8388608;
  return { sampleRate: fmt.sampleRate, samples };
}
