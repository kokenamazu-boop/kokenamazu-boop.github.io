// 確認用の合成の曲を作る。乱数の種は決まっている。
// 出力はリポジトリの外 (../bpm-lab/synth/) で、commit しない。
import fs from 'node:fs';
import path from 'node:path';
import { synthDir, writeWavFloat32 } from './audio-utils.mjs';

const SR = 48000;

const MAJOR_PROG_TONIC = [[0, 'M'], [5, 'M'], [7, 'M'], [9, 'm']];
const MAJOR_PROG_NON = [[7, 'M'], [9, 'm'], [5, 'M'], [0, 'M']];
const MINOR_PROG_TONIC = [[0, 'm'], [8, 'M'], [3, 'M'], [10, 'M']];
const MINOR_PROG_NON = [[5, 'm'], [8, 'M'], [3, 'M'], [0, 'm']];

export const TUNING_CONFIGS = [
  { id: 't01', seed: 101, bpm: 92.5, tonic: 0, mode: 'major', tune: 0, dur: 100, silence: 0, pickup: false, drums: 'normal', startTonic: true, melody: true, arrange: 'full', arp: 'eighth', compress: 'medium', reverb: 0.16 },
  { id: 't02', seed: 102, bpm: 128.1, tonic: 9, mode: 'minor', tune: 20, dur: 120, silence: 1.5, pickup: true, drums: 'normal', startTonic: false, melody: true, arrange: 'breakdown', arp: 'sixteenth', compress: 'strong', reverb: 0.22 },
  { id: 't03', seed: 103, bpm: 174.35, tonic: 2, mode: 'major', tune: 0, dur: 110, silence: 0, pickup: false, drums: 'late', startTonic: true, melody: true, arrange: 'build', arp: 'off', compress: 'medium', reverb: 0.15 },
  { id: 't04', seed: 104, bpm: 70, tonic: 4, mode: 'minor', tune: 20, dur: 130, silence: 2.5, pickup: false, drums: 'normal', startTonic: false, melody: true, arrange: 'duet', arp: 'eighth', compress: 'strong', reverb: 0.25 },
  { id: 't05', seed: 105, bpm: 220, tonic: 5, mode: 'major', tune: 0, dur: 95, silence: 0.5, pickup: true, drums: 'normal', startTonic: false, melody: true, arrange: 'full', arp: 'sixteenth', compress: 'medium', reverb: 0.12 },
  { id: 't06', seed: 106, bpm: 110, tonic: 7, mode: 'minor', tune: -20, dur: 140, silence: 0, pickup: false, drums: 'none', startTonic: true, melody: true, arrange: 'build', arp: 'eighth', compress: 'medium', reverb: 0.20 },
  { id: 't07', seed: 107, bpm: 150, tonic: 10, mode: 'major', tune: 0, dur: 105, silence: 3, pickup: false, drums: 'strongOffbeat', startTonic: false, melody: true, arrange: 'full', arp: 'off', compress: 'strong', reverb: 0.18 },
  { id: 't08', seed: 108, bpm: 85, tonic: 1, mode: 'minor', tune: 20, dur: 150, silence: 0, pickup: true, drums: 'bassOffbeat', startTonic: false, melody: true, arrange: 'breakdown', arp: 'sixteenth', compress: 'medium', reverb: 0.22 },
  { id: 't09', seed: 109, bpm: 160, tonic: 4, mode: 'major', tune: 0, dur: 115, silence: 1.2, pickup: false, drums: 'none', startTonic: false, melody: true, arrange: 'duet', arp: 'eighth', compress: 'medium', reverb: 0.17 },
  { id: 't10', seed: 110, bpm: 140, tonic: 6, mode: 'minor', tune: 20, dur: 125, silence: 0.8, pickup: false, drums: 'late', startTonic: true, melody: true, arrange: 'build', arp: 'sixteenth', compress: 'strong', reverb: 0.20 },
  { id: 't11', seed: 111, bpm: 200, tonic: 8, mode: 'major', tune: 0, dur: 100, silence: 0, pickup: true, drums: 'strongOffbeat', startTonic: true, melody: false, arrange: 'full', arp: 'eighth', compress: 'medium', reverb: 0.14 },
  { id: 't12', seed: 112, bpm: 80, tonic: 7, mode: 'major', tune: -20, dur: 160, silence: 2, pickup: true, drums: 'bassOffbeat', startTonic: false, melody: true, arrange: 'duet', arp: 'eighth', compress: 'strong', reverb: 0.24 },
];

export const VALIDATION_CONFIGS = [
  { id: 'v01', seed: 201, bpm: 75, tonic: 2, mode: 'minor', tune: 0, dur: 120, silence: 0, pickup: false, drums: 'normal', startTonic: false, melody: true, arrange: 'full', arp: 'eighth', compress: 'medium', reverb: 0.18 },
  { id: 'v02', seed: 202, bpm: 101.6, tonic: 5, mode: 'major', tune: 20, dur: 110, silence: 1.8, pickup: true, drums: 'late', startTonic: true, melody: true, arrange: 'build', arp: 'sixteenth', compress: 'strong', reverb: 0.20 },
  { id: 'v03', seed: 203, bpm: 137.25, tonic: 8, mode: 'minor', tune: 0, dur: 135, silence: 0.5, pickup: false, drums: 'strongOffbeat', startTonic: false, melody: true, arrange: 'breakdown', arp: 'off', compress: 'medium', reverb: 0.20 },
  { id: 'v04', seed: 204, bpm: 162.7, tonic: 9, mode: 'major', tune: 20, dur: 100, silence: 2.7, pickup: true, drums: 'bassOffbeat', startTonic: true, melody: true, arrange: 'duet', arp: 'sixteenth', compress: 'strong', reverb: 0.22 },
  { id: 'v05', seed: 205, bpm: 196.4, tonic: 0, mode: 'minor', tune: 0, dur: 95, silence: 0, pickup: false, drums: 'none', startTonic: false, melody: true, arrange: 'full', arp: 'eighth', compress: 'medium', reverb: 0.16 },
  { id: 'v06', seed: 206, bpm: 88, tonic: 10, mode: 'major', tune: -20, dur: 150, silence: 3, pickup: false, drums: 'normal', startTonic: false, melody: true, arrange: 'build', arp: 'eighth', compress: 'strong', reverb: 0.23 },
  { id: 'v07', seed: 207, bpm: 120.4, tonic: 4, mode: 'minor', tune: 0, dur: 125, silence: 0, pickup: true, drums: 'late', startTonic: true, melody: true, arrange: 'breakdown', arp: 'sixteenth', compress: 'medium', reverb: 0.19 },
  { id: 'v08', seed: 208, bpm: 145.5, tonic: 6, mode: 'major', tune: 20, dur: 115, silence: 1.0, pickup: false, drums: 'normal', startTonic: false, melody: false, arrange: 'full', arp: 'eighth', compress: 'strong', reverb: 0.17 },
  { id: 'v09', seed: 209, bpm: 182, tonic: 0, mode: 'major', tune: 0, dur: 105, silence: 0.3, pickup: false, drums: 'strongOffbeat', startTonic: true, melody: true, arrange: 'duet', arp: 'off', compress: 'medium', reverb: 0.15 },
  { id: 'v10', seed: 210, bpm: 96, tonic: 7, mode: 'minor', tune: -20, dur: 140, silence: 2.2, pickup: true, drums: 'bassOffbeat', startTonic: false, melody: true, arrange: 'build', arp: 'sixteenth', compress: 'strong', reverb: 0.21 },
  { id: 'v11', seed: 211, bpm: 208, tonic: 2, mode: 'major', tune: 0, dur: 92, silence: 0, pickup: false, drums: 'none', startTonic: false, melody: true, arrange: 'duet', arp: 'eighth', compress: 'medium', reverb: 0.14 },
  { id: 'v12', seed: 212, bpm: 112.5, tonic: 9, mode: 'major', tune: 20, dur: 145, silence: 1.4, pickup: true, drums: 'normal', startTonic: true, melody: true, arrange: 'breakdown', arp: 'sixteenth', compress: 'strong', reverb: 0.20 },
];

// 新しい確認用の合成の曲 (w01〜w12)。乱数の種を別にした。
// 3+3+2 と付点の刻み、長調と短調が混じるブルース風の音階、7 度の和音、
// 225〜235 の速い曲を混ぜている。結果を見てしきい値を合わせるためには使わない。
export const W_CONFIGS = [
  { id: 'w01', seed: 401, bpm: 128, tonic: 0, mode: 'major', tune: 0, dur: 110, silence: 0, pickup: false, drums: 'normal', startTonic: true, melody: true, arrange: 'full', arp: 'eighth', rhythm: '3+3+2', compress: 'medium', reverb: 0.16 },
  { id: 'w02', seed: 402, bpm: 150, tonic: 9, mode: 'minor', tune: 20, dur: 105, silence: 1.2, pickup: true, drums: 'late', startTonic: false, melody: true, arrange: 'build', arp: 'sixteenth', rhythm: '3+3+2', compress: 'strong', reverb: 0.20 },
  { id: 'w03', seed: 403, bpm: 100, tonic: 5, mode: 'major', tune: 0, dur: 125, silence: 0.4, pickup: false, drums: 'normal', startTonic: false, melody: true, arrange: 'duet', arp: 'off', blues: true, compress: 'medium', reverb: 0.18 },
  { id: 'w04', seed: 404, bpm: 84, tonic: 2, mode: 'minor', tune: -20, dur: 135, silence: 2.0, pickup: false, drums: 'bassOffbeat', startTonic: false, melody: true, arrange: 'breakdown', arp: 'eighth', blues: true, compress: 'strong', reverb: 0.22 },
  { id: 'w05', seed: 405, bpm: 116, tonic: 7, mode: 'major', tune: 0, dur: 120, silence: 0, pickup: true, drums: 'normal', startTonic: true, melody: true, arrange: 'full', arp: 'eighth', sevenths: true, compress: 'medium', reverb: 0.17 },
  { id: 'w06', seed: 406, bpm: 132.5, tonic: 4, mode: 'minor', tune: 20, dur: 115, silence: 1.5, pickup: false, drums: 'strongOffbeat', startTonic: false, melody: true, arrange: 'build', arp: 'sixteenth', sevenths: true, compress: 'strong', reverb: 0.19 },
  { id: 'w07', seed: 407, bpm: 225, tonic: 10, mode: 'major', tune: 0, dur: 95, silence: 0.3, pickup: false, drums: 'normal', startTonic: true, melody: true, arrange: 'full', arp: 'eighth', compress: 'medium', reverb: 0.14 },
  { id: 'w08', seed: 408, bpm: 229.5, tonic: 1, mode: 'minor', tune: -20, dur: 100, silence: 0, pickup: true, drums: 'late', startTonic: false, melody: true, arrange: 'duet', arp: 'off', compress: 'strong', reverb: 0.18 },
  { id: 'w09', seed: 409, bpm: 233, tonic: 8, mode: 'major', tune: 20, dur: 95, silence: 1.0, pickup: false, drums: 'normal', startTonic: false, melody: true, arrange: 'full', arp: 'eighth', rhythm: 'dotted', compress: 'medium', reverb: 0.15 },
  { id: 'w10', seed: 410, bpm: 92, tonic: 11, mode: 'major', tune: 0, dur: 130, silence: 1.4, pickup: true, drums: 'strongOffbeat', startTonic: false, melody: true, arrange: 'breakdown', arp: 'off', rhythm: 'dotted', compress: 'strong', reverb: 0.21 },
  { id: 'w11', seed: 411, bpm: 176.4, tonic: 6, mode: 'minor', tune: 0, dur: 110, silence: 2.4, pickup: false, drums: 'normal', startTonic: true, melody: false, arrange: 'build', arp: 'sixteenth', sevenths: true, compress: 'medium', reverb: 0.20 },
  { id: 'w12', seed: 412, bpm: 110.2, tonic: 3, mode: 'major', tune: -20, dur: 125, silence: 0.6, pickup: false, drums: 'bassOffbeat', startTonic: false, melody: true, arrange: 'full', arp: 'eighth', rhythm: '3+3+2', blues: true, sevenths: true, compress: 'strong', reverb: 0.18 },
];

export const SPECIAL_CONFIGS = [
  { id: 's_wobble', seed: 301, bpm: 118, tonic: 2, mode: 'major', tune: 0, dur: 120, silence: 0.5, pickup: false, drums: 'normal', startTonic: false, tempoKind: 'wobble', melody: true, arrange: 'full', arp: 'eighth', compress: 'medium', reverb: 0.15 },
  { id: 's_change', seed: 302, bpm: 100, bpm2: 116, tonic: 4, mode: 'minor', tune: 0, dur: 120, silence: 0.5, pickup: false, drums: 'normal', startTonic: false, tempoKind: 'change', melody: true, arrange: 'full', arp: 'eighth', compress: 'medium', reverb: 0.15 },
  { id: 's_waltz', seed: 303, bpm: 108, tonic: 7, mode: 'major', tune: 0, dur: 100, silence: 1.0, pickup: false, drums: 'normal', startTonic: false, beatsPerBar: 3, tempoKind: 'steady', melody: true, arrange: 'full', arp: 'eighth', compress: 'medium', reverb: 0.15 },
];

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function noteHz(midi, tuneCents) {
  return 440 * Math.pow(2, (midi - 69) / 12 + tuneCents / 1200);
}

function addTone(buf, startSec, durSec, freq, amp, opts = {}) {
  const sr = SR;
  const start = Math.max(0, Math.round(startSec * sr));
  const len = Math.min(buf.length - start, Math.round(durSec * sr));
  if (len <= 0 || !(freq > 0) || freq >= sr * 0.45) return;
  const w = 2 * Math.PI * freq / sr;
  const phase = opts.phase || 0;
  const attack = Math.max(1, Math.round((opts.attack ?? 0.008) * sr));
  const release = Math.max(1, Math.round((opts.release ?? 0.03) * sr));
  const decay = opts.decay ?? 0;
  const h2 = opts.harmonic2 ?? 0;
  let sPrev = Math.sin(phase - w);
  let sCur = Math.sin(phase);
  const c2 = 2 * Math.cos(w);
  let hPrev = 0, hCur = 0, cH = 0;
  if (h2 > 0) {
    const w2 = 2 * w;
    hPrev = Math.sin(phase - w2);
    hCur = Math.sin(phase);
    cH = 2 * Math.cos(w2);
  }
  let envDecay = 1;
  const decayStep = decay > 0 ? Math.exp(-decay / sr) : 1;
  for (let i = 0; i < len; ++i) {
    let env = envDecay;
    if (i < attack) env *= i / attack;
    if (i > len - release) env *= (len - i) / release;
    let v = sCur;
    if (h2 > 0) v += h2 * hCur;
    buf[start + i] += v * amp * env;
    const sNext = c2 * sCur - sPrev;
    sPrev = sCur; sCur = sNext;
    if (h2 > 0) {
      const hNext = cH * hCur - hPrev;
      hPrev = hCur; hCur = hNext;
    }
    if (decay > 0) envDecay *= decayStep;
  }
}

function addKick(buf, startSec, amp) {
  const sr = SR;
  const start = Math.max(0, Math.round(startSec * sr));
  const dur = 0.14;
  const len = Math.min(buf.length - start, Math.round(dur * sr));
  let ph = 0;
  for (let i = 0; i < len; ++i) {
    const t = i / sr;
    const f = 130 * Math.exp(-t * 28) + 48;
    ph += 2 * Math.PI * f / sr;
    const env = Math.exp(-t * 24) * Math.min(1, i / (0.002 * sr));
    buf[start + i] += Math.sin(ph) * amp * env;
  }
}

function addSnare(buf, startSec, amp, rng) {
  const sr = SR;
  const start = Math.max(0, Math.round(startSec * sr));
  const dur = 0.11;
  const len = Math.min(buf.length - start, Math.round(dur * sr));
  let last = 0;
  for (let i = 0; i < len; ++i) {
    const t = i / sr;
    const n = rng() * 2 - 1;
    const hp = n - last * 0.7;
    last = n;
    const env = Math.exp(-t * 32) * Math.min(1, i / (0.001 * sr));
    const tone = Math.sin(2 * Math.PI * 185 * t) * 0.35;
    buf[start + i] += (hp * 0.7 + tone) * amp * env;
  }
}

function addHat(buf, startSec, amp, rng, dur = 0.035) {
  const sr = SR;
  const start = Math.max(0, Math.round(startSec * sr));
  const len = Math.min(buf.length - start, Math.round(dur * sr));
  let last = 0;
  for (let i = 0; i < len; ++i) {
    const t = i / sr;
    const n = rng() * 2 - 1;
    const hp = n - last;
    last = n;
    const env = Math.exp(-t * 90);
    buf[start + i] += hp * amp * env * 0.5;
  }
}

function addVibratoTone(buf, startSec, durSec, freq, amp, opts = {}) {
  const sr = SR;
  const start = Math.max(0, Math.round(startSec * sr));
  const len = Math.min(buf.length - start, Math.round(durSec * sr));
  if (len <= 0 || !(freq > 0) || freq >= sr * 0.45) return;
  const attack = Math.max(1, Math.round((opts.attack ?? 0.035) * sr));
  const release = Math.max(1, Math.round((opts.release ?? 0.06) * sr));
  const vibRate = opts.vibRate ?? 5.4;
  const vibCents = opts.vibCents ?? 18;
  const vibDelay = Math.max(1, Math.round((opts.vibDelay ?? 0.09) * sr));
  const h2 = opts.harmonic2 ?? 0.24;
  const h3 = opts.harmonic3 ?? 0.08;
  let ph = opts.phase || 0;
  for (let i = 0; i < len; ++i) {
    const t = i / sr;
    const vf = Math.min(1, i / vibDelay);
    const cents = vibCents * vf * Math.sin(2 * Math.PI * vibRate * t);
    const f = freq * Math.pow(2, cents / 1200);
    ph += 2 * Math.PI * f / sr;
    let env = 1;
    if (i < attack) env *= i / attack;
    if (i > len - release) env *= (len - i) / release;
    // 子音らしい短い息の成分を頭に少しだけ足す
    let v = Math.sin(ph) + h2 * Math.sin(2 * ph + 0.2) + h3 * Math.sin(3 * ph + 0.4);
    if (i < 0.018 * sr) {
      const breath = Math.sin(ph * 7.31 + i * 0.37) * 0.08 * (1 - i / (0.018 * sr));
      v += breath;
    }
    buf[start + i] += v * amp * env;
  }
}

function applyReverb(buf, sr, wet, seed) {
  if (!(wet > 0)) return;
  const n = buf.length;
  const rng = mulberry32(seed ^ 0x9e3779b9);
  const combLens = [0.0297, 0.0371, 0.0411, 0.0437].map((d) => Math.max(1, Math.round(d * sr)));
  const apLens = [0.005, 0.0017].map((d) => Math.max(1, Math.round(d * sr)));
  const combs = combLens.map((len) => ({ buf: new Float32Array(len), pos: 0, store: 0 }));
  const aps = apLens.map((len) => ({ buf: new Float32Array(len), pos: 0 }));
  const wetBuf = new Float32Array(n);
  for (let i = 0; i < n; ++i) {
    const x = buf[i] * 0.45;
    let acc = 0;
    for (const c of combs) {
      const y = c.buf[c.pos];
      c.store = y * 0.72 + c.store * 0.28;
      c.buf[c.pos] = x + c.store * 0.78;
      c.pos = (c.pos + 1) % c.buf.length;
      acc += y;
    }
    acc *= 0.25;
    for (const a of aps) {
      const b = a.buf[a.pos];
      const y = -acc + b;
      a.buf[a.pos] = acc + b * 0.5;
      a.pos = (a.pos + 1) % a.buf.length;
      acc = y;
    }
    wetBuf[i] = acc;
  }
  // 少し減衰を付けて残響の裾を短くする
  for (let i = 0; i < n; ++i) {
    buf[i] += wetBuf[i] * wet * 1.6;
  }
}

function applyCompressor(buf, sr, strong) {
  const n = buf.length;
  let peak = 0;
  for (let i = 0; i < n; ++i) {
    const a = Math.abs(buf[i]);
    if (a > peak) peak = a;
  }
  if (!(peak > 0)) return;
  const pre = 0.9 / peak;
  for (let i = 0; i < n; ++i) buf[i] *= pre;
  const threshold = strong ? 0.09 : 0.16;
  const ratio = strong ? 5.5 : 3.0;
  const att = Math.exp(-1 / (sr * (strong ? 0.0025 : 0.004)));
  const rel = Math.exp(-1 / (sr * (strong ? 0.09 : 0.14)));
  let env = 0;
  let gain = 1;
  const out = new Float32Array(n);
  for (let i = 0; i < n; ++i) {
    const v = buf[i];
    const a = Math.abs(v);
    env = a > env ? att * env + (1 - att) * a : rel * env + (1 - rel) * a;
    let target = 1;
    if (env > threshold) {
      const compressed = threshold + (env - threshold) / ratio;
      target = compressed / env;
    }
    const gs = target < gain ? att : rel;
    gain = gs * gain + (1 - gs) * target;
    out[i] = v * gain;
  }
  peak = 0;
  for (let i = 0; i < n; ++i) {
    const a = Math.abs(out[i]);
    if (a > peak) peak = a;
  }
  const post = peak > 0 ? 0.86 / peak : 1;
  for (let i = 0; i < n; ++i) buf[i] = out[i] * post;
}

function sectionState(cfg, bar, totalBars) {
  const frac = bar / Math.max(1, totalBars);
  const style = cfg.arrange || 'full';
  const drumsOn = cfg.drums !== 'none' && !(cfg.drums === 'late' && frac < 0.5);
  if (style === 'build') {
    return {
      melody: frac >= 0.25,
      arp: frac >= 0.45,
      drums: drumsOn,
      pad: true,
      extra: frac >= 0.65,
    };
  }
  if (style === 'breakdown') {
    const inBreak = frac >= 0.42 && frac < 0.58;
    return {
      melody: !inBreak ? true : true,
      arp: !inBreak,
      drums: drumsOn && !inBreak,
      pad: true,
      extra: !inBreak && frac >= 0.6,
    };
  }
  if (style === 'duet') {
    return {
      melody: frac >= 0.35,
      arp: true,
      drums: drumsOn,
      pad: true,
      extra: frac >= 0.55,
    };
  }
  return {
    melody: true,
    arp: true,
    drums: drumsOn,
    pad: true,
    extra: frac >= 0.7,
  };
}

function chordForBar(cfg, barIndex, totalBars, beatsPerBar) {
  const tonic = cfg.tonic;
  const isMinor = cfg.mode === 'minor';
  let prog;
  if (isMinor) prog = cfg.startTonic ? MINOR_PROG_TONIC : MINOR_PROG_NON;
  else prog = cfg.startTonic ? MAJOR_PROG_TONIC : MAJOR_PROG_NON;
  let entry = prog[barIndex % prog.length];
  // 終わりは主和音で締める (最後の 2 小節)。
  if (barIndex >= totalBars - 2) entry = [0, isMinor ? 'm' : 'M'];
  const [degree, quality] = entry;
  let intervals = quality === 'm' ? [0, 3, 7] : [0, 4, 7];
  if (cfg.sevenths) {
    const seventh = (cfg.sevenths === 'major7' && !isMinor) ? 11 : 10;
    intervals = intervals.concat([seventh]);
  } else if (cfg.blues) {
    intervals = intervals.concat([10]);
  }
  const rootPc = (tonic + degree) % 12;
  return { rootPc, intervals, quality };
}

// テンポが一定でない曲も含めて、拍の時刻を作る。
function makeBeatTimes(cfg, t0, duration) {
  const beats = [];
  if (cfg.tempoKind === 'wobble') {
    const amp = 0.04;
    const rate = 0.05;
    let t = t0;
    let n = 0;
    while (t < duration - 0.3) {
      beats.push(t);
      const tt = t - t0;
      const instBpm = cfg.bpm * (1 + amp * Math.sin(2 * Math.PI * rate * tt));
      t += 60 / instBpm;
      if (++n > 10000) break;
    }
  } else if (cfg.tempoKind === 'change') {
    const mid = duration * 0.5;
    let t = t0;
    let n = 0;
    while (t < duration - 0.3) {
      beats.push(t);
      const cur = t < mid ? cfg.bpm : cfg.bpm2;
      t += 60 / cur;
      if (++n > 10000) break;
    }
  } else {
    const P = 60 / cfg.bpm;
    for (let n = 0; ; ++n) {
      const t = t0 + n * P;
      if (t >= duration - 0.3) break;
      beats.push(t);
    }
  }
  return beats;
}

export function renderSong(cfg) {
  const sr = SR;
  const duration = cfg.dur;
  const n = Math.round(duration * sr);
  const buf = new Float32Array(n);
  const rng = mulberry32(cfg.seed);
  const beatsPerBar = cfg.beatsPerBar || 4;
  const lead = cfg.silence || 0;
  const pickup = !!cfg.pickup;
  const t0 = lead + (pickup ? 0.35 : 0);
  const beats = makeBeatTimes(cfg, t0, duration);
  const totalBars = Math.ceil(beats.length / beatsPerBar);
  const tune = cfg.tune || 0;
  const isMinor = cfg.mode === 'minor';
  let scaleIntervals = isMinor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
  if (cfg.blues) {
    // 長調と短調の 3 度、および短 7 度を混ぜる (ブルース風)。
    scaleIntervals = isMinor ? [0, 2, 3, 4, 5, 7, 8, 10] : [0, 2, 3, 4, 5, 7, 9, 10];
  }
  const scalePcs = scaleIntervals.map((x) => (cfg.tonic + x) % 12);

  // 頭の前に音がある始まり: 最初の拍の前に短い音。
  if (pickup) {
    addHat(buf, t0 - 0.30, 0.22, rng, 0.06);
    addTone(buf, t0 - 0.28, 0.12, noteHz(72 + cfg.tonic, tune), 0.08, { attack: 0.005, release: 0.04 });
  }

  let curBar = -1;
  let curChord = null;
  let melodyMidi = 60 + cfg.tonic + 7;
  const arpOrder = [0, 1, 2, 1, 0, 2, 1, 2];

  function mod12(v) { return ((v % 12) + 12) % 12; }
  function nearestChordMidi(pc, around) {
    const base = 60 + mod12(pc - 60);
    const opts = [base - 12, base, base + 12, base + 24];
    let best = opts[0];
    let bd = Infinity;
    for (const o of opts) {
      const d = Math.abs(o - around);
      if (d < bd) { bd = d; best = o; }
    }
    return best;
  }

  function scheduleMelody(barStart, barP, chord) {
    const slots = beatsPerBar * 2;
    const chordPcs = chord.intervals.map((iv) => (chord.rootPc + iv) % 12);
    let pos = 0;
    while (pos < slots) {
      if (rng() < 0.18) { pos += 1; continue; }
      let dur = rng() < 0.32 ? 2 : 1;
      if (pos + dur > slots) dur = slots - pos;
      const useChord = rng() < 0.62;
      let midi;
      if (useChord) {
        const pc = chordPcs[Math.floor(rng() * chordPcs.length)];
        const preferred = nearestChordMidi(pc, melodyMidi);
        const alt = preferred + (rng() < 0.5 ? 12 : -12);
        midi = Math.abs(alt - melodyMidi) < Math.abs(preferred - melodyMidi) && alt >= 57 && alt <= 84 ? alt : preferred;
      } else {
        let curPc = mod12(Math.round(melodyMidi));
        let idx = 0, bd = 99;
        for (let k = 0; k < scalePcs.length; ++k) {
          const d = Math.min((scalePcs[k] - curPc + 12) % 12, (curPc - scalePcs[k] + 12) % 12);
          if (d < bd) { bd = d; idx = k; }
        }
        const step = rng() < 0.5 ? -1 : 1;
        const ni = (idx + step + scalePcs.length) % scalePcs.length;
        const pc = scalePcs[ni];
        midi = nearestChordMidi(pc, melodyMidi);
        if (midi - melodyMidi > 7) midi -= 12;
        if (melodyMidi - midi > 7) midi += 12;
      }
      if (midi < 57) midi += 12;
      if (midi > 84) midi -= 12;
      melodyMidi = midi;
      const startT = barStart + pos * (barP / 2);
      const durSec = Math.max(0.08, dur * (barP / 2) * 0.92);
      if (startT < duration - 0.1) {
        addVibratoTone(buf, startT, durSec, noteHz(midi, tune), 0.085, {
          attack: 0.03, release: 0.055,
          vibRate: 4.9 + rng() * 1.4,
          vibCents: 13 + rng() * 12,
          harmonic2: 0.22, harmonic3: 0.07,
        });
      }
      pos += dur;
    }
  }

  function scheduleArp(barStart, barP, chord, sec) {
    if (!sec.arp || cfg.arp === 'off') return;
    const sub = cfg.arp === 'sixteenth' ? 4 : 2;
    const slots = beatsPerBar * sub;
    const stepSec = barP / sub;
    const notes = (cfg.sevenths || cfg.blues) ? chord.intervals.slice(0, 4) : chord.intervals.slice(0, 3);
    const order = notes.length >= 4 ? [0, 1, 2, 3, 1, 2, 0, 3] : arpOrder;
    for (let j = 0; j < slots; ++j) {
      const t = barStart + j * stepSec;
      if (t >= duration - 0.05) break;
      const note = notes[order[(j + (curBar % 3)) % order.length] % notes.length];
      const midi = 60 + chord.rootPc + note;
      const acc = j % sub === 0 ? 1.0 : 0.8;
      addTone(buf, t, Math.min(0.28, stepSec * 1.6), noteHz(midi, tune), 0.042 * acc, {
        attack: 0.004, release: 0.025, decay: 8.0, harmonic2: 0.2,
      });
      if (sec.extra && j % sub === 0) {
        addTone(buf, t, Math.min(0.22, stepSec * 1.4), noteHz(midi + 12, tune), 0.018, {
          attack: 0.004, release: 0.025, decay: 9.0,
        });
      }
    }
  }

  for (let i = 0; i < beats.length; ++i) {
    const t = beats[i];
    const bar = Math.floor(i / beatsPerBar);
    const inBar = i % beatsPerBar;
    const nextT = i + 1 < beats.length ? beats[i + 1] : Math.min(duration, t + 60 / cfg.bpm);
    const beatDur = Math.max(0.05, nextT - t);
    const P = beatDur;
    const sec = sectionState(cfg, bar, totalBars);
    if (bar !== curBar) {
      curBar = bar;
      curChord = chordForBar(cfg, bar, totalBars, beatsPerBar);
      const baseP = 60 / cfg.bpm;
      const mixP = cfg.tempoKind && cfg.tempoKind !== 'steady' ? baseP : P;
      // 和音 (小節の頭から鳴らす)。少しずつ高さの違う 2 本を重ねて厚みを出す。
      const rootMidi = 48 + curChord.rootPc;
      const chordDur = Math.min(duration - t, beatsPerBar * P * 1.03);
      if (chordDur > 0.05 && sec.pad) {
        for (let k = 0; k < curChord.intervals.length; ++k) {
          const midi = rootMidi + curChord.intervals[k];
          const f = noteHz(midi, tune);
          addTone(buf, t, chordDur, f * Math.pow(2, -3.5 / 1200), 0.060, {
            attack: 0.028, release: 0.13, decay: 0.20, harmonic2: 0.20,
          });
          addTone(buf, t, chordDur, f * Math.pow(2, 3.5 / 1200), 0.055, {
            attack: 0.032, release: 0.13, decay: 0.22, harmonic2: 0.14,
          });
        }
        addTone(buf, t, chordDur, noteHz(rootMidi + 12, tune), 0.032, {
          attack: 0.03, release: 0.12, decay: 0.25, harmonic2: 0.1,
        });
      }
      scheduleArp(t, mixP, curChord, sec);
      if (cfg.melody && sec.melody) scheduleMelody(t, mixP, curChord);
      if (cfg.rhythm === '3+3+2' || cfg.rhythm === 'dotted') {
        const hitOffsets = [];
        if (cfg.rhythm === '3+3+2') {
          if (beatsPerBar === 4) hitOffsets.push(0, 1.5, 3.0);
          else hitOffsets.push(0, 1.5);
        } else if (beatsPerBar === 4) {
          // 付点4分 (1.5 拍) ごとの刻み。小節をまたいで 3+3+3+3 になる。
          const barBeat = bar * beatsPerBar;
          for (let k = 0; k < 64; ++k) {
            const hitBeat = k * 1.5 - barBeat;
            if (hitBeat >= -1e-6 && hitBeat < beatsPerBar - 1e-6) hitOffsets.push(hitBeat);
            if (hitBeat >= beatsPerBar) break;
          }
        }
        const hitRoot = 60 + curChord.rootPc;
        for (const off of hitOffsets) {
          const th = t + off * P;
          if (th >= duration - 0.12) continue;
          for (let k = 0; k < curChord.intervals.length; ++k) {
            addTone(buf, th, Math.min(0.16, P * 0.35), noteHz(hitRoot + curChord.intervals[k], tune), 0.075, {
              attack: 0.004, release: 0.03, decay: 6.0, harmonic2: 0.15,
            });
          }
          addTone(buf, th, Math.min(0.22, P * 0.45), noteHz(36 + curChord.rootPc, tune), 0.20, {
            attack: 0.006, release: 0.04, decay: 5.0, harmonic2: 0.12,
          });
        }
      }
    }
    const bassPc = curChord.rootPc;
    const bassMidi = 36 + bassPc;
    const drumsOn = sec.drums;
    const drumStyle = cfg.drums;
    if (drumStyle === 'bassOffbeat') {
      // 低音は裏拍に置く。
      const tb = t + P * 0.5;
      if (tb < duration - 0.1) {
        addTone(buf, tb, P * 0.42, noteHz(bassMidi, tune), 0.34, {
          attack: 0.008, release: 0.04, decay: 1.2, harmonic2: 0.12,
        });
      }
    } else {
      // 低音は拍に置く。1 拍目を少し強く。
      const acc = inBar === 0 ? 1.0 : (inBar === 2 ? 0.88 : 0.78);
      addTone(buf, t, P * 0.72, noteHz(bassMidi, tune), 0.32 * acc, {
        attack: 0.006, release: 0.05, decay: 1.0, harmonic2: 0.12,
      });
    }
    if (drumsOn) {
      if (beatsPerBar === 3) {
        if (inBar === 0) addKick(buf, t, 0.62);
        else addSnare(buf, t, 0.24, rng);
        addHat(buf, t + P * 0.5, 0.16, rng);
      } else {
        // キックは毎拍、スネアは 2・4 拍。
        const kickAmp = inBar === 0 ? 0.70 : (inBar === 2 ? 0.62 : 0.54);
        addKick(buf, t, kickAmp);
        if (inBar === 1 || inBar === 3) addSnare(buf, t, 0.30, rng);
        const hatAmp = drumStyle === 'strongOffbeat' ? 0.42 : 0.18;
        addHat(buf, t + P * 0.5, hatAmp, rng);
        if (inBar % 2 === 0) addHat(buf, t, 0.07, rng);
        // 16 分や細かい刻み
        if (drumStyle === 'normal' && (cfg.arp === 'sixteenth' || sec.extra)) {
          addHat(buf, t + P * 0.25, 0.06, rng, 0.025);
          addHat(buf, t + P * 0.75, 0.075, rng, 0.025);
        }
        if (drumStyle === 'strongOffbeat') {
          // 裏拍に和音の短い刻みを強めに。
          const stabRoot = 60 + curChord.rootPc;
          for (let k = 0; k < curChord.intervals.length; ++k) {
            addTone(buf, t + P * 0.5, Math.min(0.16, P * 0.35), noteHz(stabRoot + curChord.intervals[k], tune), 0.10, {
              attack: 0.004, release: 0.03, decay: 5.0,
            });
          }
        }
      }
    }
  }

  applyReverb(buf, sr, cfg.reverb ?? 0.16, cfg.seed);
  applyCompressor(buf, sr, cfg.compress === 'strong');

  const truth = {
    id: cfg.id,
    seed: cfg.seed,
    bpm: cfg.bpm,
    bpm2: cfg.bpm2 ?? null,
    tempoKind: cfg.tempoKind || 'steady',
    beatsPerBar,
    key: { tonic: cfg.tonic, mode: cfg.mode },
    tuningCents: cfg.tune || 0,
    duration,
    leadSilence: lead,
    pickup,
    drums: cfg.drums,
    startTonic: !!cfg.startTonic,
    firstBeat: t0,
    beats: beats.slice(0, 80),
  };
  return { samples: buf, sampleRate: sr, truth };
}

export function synthFilePath(id) {
  return path.join(synthDir, `${id}.wav`);
}

export function ensureSynth(which = 'all', force = false) {
  fs.mkdirSync(synthDir, { recursive: true });
  const lists = {
    tuning: TUNING_CONFIGS,
    validation: VALIDATION_CONFIGS,
    w: W_CONFIGS,
    special: SPECIAL_CONFIGS,
  };
  const cfgs = which === 'all'
    ? [...TUNING_CONFIGS, ...VALIDATION_CONFIGS, ...W_CONFIGS, ...SPECIAL_CONFIGS]
    : (lists[which] || []);
  const out = [];
  for (const cfg of cfgs) {
    const file = synthFilePath(cfg.id);
    let truth;
    if (force || !fs.existsSync(file)) {
      const r = renderSong(cfg);
      writeWavFloat32(file, r.samples, r.sampleRate);
      truth = r.truth;
    } else {
      truth = renderSongTruthOnly(cfg);
    }
    out.push({ cfg, file, truth });
  }
  return out;
}

function renderSongTruthOnly(cfg) {
  const beatsPerBar = cfg.beatsPerBar || 4;
  const lead = cfg.silence || 0;
  const pickup = !!cfg.pickup;
  const t0 = lead + (pickup ? 0.35 : 0);
  const beats = makeBeatTimes(cfg, t0, cfg.dur);
  return {
    id: cfg.id,
    seed: cfg.seed,
    bpm: cfg.bpm,
    bpm2: cfg.bpm2 ?? null,
    tempoKind: cfg.tempoKind || 'steady',
    beatsPerBar,
    key: { tonic: cfg.tonic, mode: cfg.mode },
    tuningCents: cfg.tune || 0,
    duration: cfg.dur,
    leadSilence: lead,
    pickup,
    drums: cfg.drums,
    startTonic: !!cfg.startTonic,
    firstBeat: t0,
    beats: beats.slice(0, 80),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const force = process.argv.includes('--force');
  const t0 = Date.now();
  const made = ensureSynth('all', force);
  console.log(`synth: ${made.length} songs in ${((Date.now() - t0) / 1000).toFixed(1)}s -> ${synthDir}`);
}
