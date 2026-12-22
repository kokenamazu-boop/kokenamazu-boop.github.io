// テスト用の WAV の読み書きと集計。Node の標準機能だけで動く。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const testDir = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(testDir, '../../..');
export const bpmLabDir = path.resolve(repoRoot, '../bpm-lab');
export const synthDir = path.join(bpmLabDir, 'synth');
export const outDir = path.join(bpmLabDir, 'out');

export function writeWavFloat32(file, samples, sampleRate = 48000) {
  const frames = samples.length;
  const dataBytes = frames * 4;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(3, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(32, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);
  let p = 44;
  for (let i = 0; i < frames; ++i) {
    const v = Number.isFinite(samples[i]) ? Math.max(-1, Math.min(1, samples[i])) : 0;
    buf.writeFloatLE(v, p);
    p += 4;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buf);
}

export function readWavFloat32(file) {
  const b = fs.readFileSync(file);
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('not RIFF/WAVE');
  }
  let pos = 12;
  let format = 0, channels = 0, sampleRate = 0, bits = 0;
  let dataOffset = -1, dataSize = 0;
  while (pos + 8 <= b.length) {
    const id = b.toString('ascii', pos, pos + 4);
    const size = b.readUInt32LE(pos + 4);
    const body = pos + 8;
    if (id === 'fmt ') {
      format = b.readUInt16LE(body);
      channels = b.readUInt16LE(body + 2);
      sampleRate = b.readUInt32LE(body + 4);
      bits = b.readUInt16LE(body + 14);
      if (format === 0xfffe && size >= 40) format = b.readUInt16LE(body + 24);
    } else if (id === 'data') {
      dataOffset = body;
      dataSize = Math.min(size, b.length - body);
      break;
    }
    pos = body + size + (size & 1);
  }
  if (dataOffset < 0 || format !== 3 || bits !== 32) {
    throw new Error(`unsupported WAV: format=${format} bits=${bits}`);
  }
  const frameCount = Math.floor(dataSize / (4 * channels));
  const samples = new Float32Array(frameCount);
  for (let i = 0; i < frameCount; ++i) {
    let s = 0;
    for (let c = 0; c < channels; ++c) s += b.readFloatLE(dataOffset + (i * channels + c) * 4);
    samples[i] = s / channels;
  }
  return { sampleRate, samples, channels };
}

export function fmt(n, digits = 3) {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return Number(n).toFixed(digits);
}

export function median(values) {
  if (!values.length) return NaN;
  const v = Array.from(values).sort((a, b) => a - b);
  const n = v.length;
  return n % 2 === 1 ? v[n >> 1] : 0.5 * (v[(n >> 1) - 1] + v[n >> 1]);
}
