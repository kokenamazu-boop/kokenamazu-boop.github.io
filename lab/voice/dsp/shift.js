// SPDX-License-Identifier: AGPL-3.0-only
// フリーズした音の高さを変える 2 つの方法。
//   A: 補間だけで変える (freeze.js の resamplePitch、nama_freeze の PitchSnap.cs と同じ)
//   B: 2 件目の倍音合成 (flatten.js) で変える (声の感じを保つ)
// 高さの検出は 1 件目の pitch.js を、2 件目で足した「サイトの設定」
// (raiseCorrections: false) で使う。ブラウザ (Web Worker を含む) と Node で動く。
import { freeze, renderFreezeCore, resamplePitch, RESAMPLE_RADIUS } from './freeze.js';
import { analyze, analyzeFlatten } from './pitch.js';
import { flatten } from './flatten.js';

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function channelList(channels) {
  if (!channels) return [];
  if (ArrayBuffer.isView(channels) || (Array.isArray(channels) && (channels.length === 0 || typeof channels[0] === 'number'))) {
    return [channels];
  }
  return Array.from(channels).filter((c) => c != null);
}

function loudestChannel(channels) {
  let best = 0;
  let bestEnergy = -1;
  for (let c = 0; c < channels.length; ++c) {
    const ch = channels[c];
    let e = 0;
    for (let i = 0; i < ch.length; ++i) {
      const v = Number.isFinite(ch[i]) ? ch[i] : 0;
      e += v * v;
    }
    if (e > bestEnergy) { bestEnergy = e; best = c; }
  }
  return { index: best, channel: channels[best] || new Float32Array(0), energy: bestEnergy };
}

function median(values) {
  if (!values.length) return NaN;
  const v = values.slice().sort((a, b) => a - b);
  const n = v.length;
  return n % 2 === 1 ? v[n >> 1] : 0.5 * (v[(n >> 1) - 1] + v[n >> 1]);
}

// 1 つのモノラル音の高さを pitch.js (サイトの設定が既定) で測る。
function detectPitch(samples, sampleRate, options = {}) {
  const sr = (Number.isFinite(sampleRate) && sampleRate > 0) ? sampleRate : 48000;
  const raiseCorrections = options.raiseCorrections === true;
  const x = samples || new Float32Array(0);
  const n = x.length;
  const empty = {
    reliable: false, frequency: 0, midi: 0, nearestNote: 0, targetHz: 0,
    correctionCents: 0, inputType: 3, voicedFrames: 0, totalFrames: 0,
    confidence: 0, state: 'unmeasurable', raiseCorrections,
  };
  if (n <= 0) return empty;
  const flat = analyzeFlatten(x, n, sr, { raiseCorrections });
  if (flat.state !== 'done' || flat.inputType == null) return { ...empty, state: flat.state || 'unmeasurable' };
  const type = flat.inputType;
  const analysis = analyze(x, n, sr, type, { raiseCorrections });
  const voiced = [];
  let cmSum = 0;
  for (let i = 0; i < analysis.f0.length; ++i) {
    const f = analysis.f0[i];
    if (f > 0 && Number.isFinite(f)) {
      voiced.push(f);
      if (analysis.cm && Number.isFinite(analysis.cm[i])) cmSum += analysis.cm[i];
    }
  }
  if (voiced.length === 0) return { ...empty, inputType: type, totalFrames: analysis.f0.length, state: flat.state };
  const frequency = median(voiced);
  const midi = 69 + 12 * Math.log2(frequency / 440);
  const nearestNote = Math.floor(midi + 0.5);
  const targetHz = 440 * Math.pow(2, (nearestNote - 69) / 12);
  const correctionCents = 1200 * Math.log2(targetHz / frequency);
  const cmMean = cmSum / voiced.length;
  return {
    reliable: true,
    frequency,
    midi,
    nearestNote,
    targetHz,
    correctionCents,
    inputType: type,
    voicedFrames: voiced.length,
    totalFrames: analysis.f0.length,
    confidence: clamp(1 - cmMean, 0, 1),
    state: flat.state,
    raiseCorrections,
  };
}

// 出力の高さを測り、目標 (cent) からの差を返す。
function measurePitchDeviation(samples, sampleRate, targetCents, options = {}) {
  const sr = (Number.isFinite(sampleRate) && sampleRate > 0) ? sampleRate : 48000;
  const raiseCorrections = options.raiseCorrections === true;
  const x = samples || new Float32Array(0);
  const flat = analyzeFlatten(x, x.length, sr, { raiseCorrections });
  const devs = [];
  let voiced = 0;
  for (let i = 0; i < flat.voiced.length; ++i) {
    if (!flat.voiced[i]) continue;
    voiced++;
    devs.push(flat.pitchCents[i] - targetCents);
  }
  if (!devs.length) {
    return {
      state: flat.state, inputType: flat.inputType, voicedFrames: 0, totalFrames: flat.voiced.length,
      medianSignedCents: NaN, medianAbsCents: NaN, within10Pct: NaN, raiseCorrections,
    };
  }
  const signed = median(devs);
  const abs = median(devs.map((d) => Math.abs(d)));
  const within = 100 * devs.filter((d) => Math.abs(d) <= 10).length / devs.length;
  return {
    state: flat.state,
    inputType: flat.inputType,
    voicedFrames: voiced,
    totalFrames: flat.voiced.length,
    medianSignedCents: signed,
    medianAbsCents: abs,
    within10Pct: within,
    raiseCorrections,
  };
}

// A: 補間だけで高さを変える。元のツール (PitchSnapRenderer) と同じく、
// フリーズ位置で 0.35 秒の音を作って高さを検出し、目標との比で補間する。
// 長さは指定した秒数ちょうど。
function freezeShiftResample(channels, sampleRate, options = {}) {
  const sr = (Number.isFinite(sampleRate) && sampleRate > 0) ? sampleRate : 48000;
  const position = options.position != null ? options.position : 0;
  const seconds = options.seconds != null ? options.seconds : 5;
  const windowMs = options.windowMs != null ? options.windowMs : 60;
  const semitones = Number.isFinite(Number(options.semitones)) ? Math.trunc(Number(options.semitones)) : 0;
  const raiseCorrections = options.raiseCorrections === true;

  const plain = freeze(channels, sr, { position, seconds, windowMs });
  const frames = plain.frames;
  if (frames <= 0) {
    return {
      ...plain, method: 'resample', shifted: false, semitones, ratio: 1,
      targetNote: null, targetHz: null, pitch: detectPitch(new Float32Array(0), sr, { raiseCorrections }),
    };
  }
  const probe = freeze(channels, sr, { position, seconds: 0.35, windowMs });
  const loud = loudestChannel(probe.channels);
  const pitch = detectPitch(loud.channel, sr, { raiseCorrections });
  if (!pitch.reliable) {
    return {
      ...plain, method: 'resample', shifted: false, semitones, ratio: 1,
      targetNote: null, targetHz: null, pitch, reason: 'unreliable',
    };
  }
  const targetNote = pitch.nearestNote + semitones;
  const targetHz = 440 * Math.pow(2, (targetNote - 69) / 12);
  const ratio = targetHz / pitch.frequency;
  const needed = Math.max(0, Math.ceil((frames - 1) * ratio) + 2 * RESAMPLE_RADIUS + 2);
  const raw = renderFreezeCore(channels, sr, {
    position, seconds, windowMs, framesOverride: needed, applyFade: false,
  });
  if (raw.silent) {
    return {
      ...plain, method: 'resample', shifted: false, semitones, ratio: 1,
      targetNote, targetHz, pitch, reason: 'silent',
    };
  }
  const corrected = resamplePitch(raw.channels, sr, ratio, frames);
  return {
    ...corrected,
    method: 'resample',
    shifted: true,
    semitones,
    targetNote,
    targetHz,
    ratio,
    pitch,
    rawGain: raw.gain,
  };
}

// B: 2 件目の倍音合成 (flatten.js) で高さを変える。フリーズした音を
// サイトの設定で検出し、目標の音 (いちばん近い音 ± 半音) へ平らにする。
// 長さは指定した秒数ちょうど。
function freezeShiftHarmonic(channels, sampleRate, options = {}) {
  const sr = (Number.isFinite(sampleRate) && sampleRate > 0) ? sampleRate : 48000;
  const position = options.position != null ? options.position : 0;
  const seconds = options.seconds != null ? options.seconds : 5;
  const windowMs = options.windowMs != null ? options.windowMs : 60;
  const semitones = Number.isFinite(Number(options.semitones)) ? Math.trunc(Number(options.semitones)) : 0;
  const raiseCorrections = options.raiseCorrections === true;
  const strength = options.strength != null ? clamp(Number(options.strength), 0, 1) : 1;

  const plain = freeze(channels, sr, { position, seconds, windowMs });
  const frames = plain.frames;
  if (frames <= 0 || plain.silent) {
    return {
      ...plain, method: 'harmonic', shifted: false, semitones,
      targetNote: null, targetHz: null,
      pitch: detectPitch(new Float32Array(0), sr, { raiseCorrections }),
    };
  }
  const loud = loudestChannel(plain.channels);
  const pitch = detectPitch(loud.channel, sr, { raiseCorrections });
  if (!pitch.reliable) {
    return {
      ...plain, method: 'harmonic', shifted: false, semitones,
      targetNote: null, targetHz: null, pitch, reason: 'unreliable',
    };
  }
  const targetNote = pitch.nearestNote + semitones;
  const targetHz = 440 * Math.pow(2, (targetNote - 69) / 12);
  const flat = analyzeFlatten(loud.channel, frames, sr, { raiseCorrections });
  if (flat.state !== 'done') {
    return {
      ...plain, method: 'harmonic', shifted: false, semitones,
      targetNote: null, targetHz: null, pitch, reason: 'unreliable',
    };
  }
  const analysis = analyze(loud.channel, frames, sr, flat.inputType, { raiseCorrections });
  const outChannels = [];
  let gain = 1;
  let reductionDb = 0;
  let peak = 0;
  for (let c = 0; c < plain.channels.length; ++c) {
    const r = flatten(plain.channels[c], sr, analysis, { note: targetNote, strength });
    outChannels.push(r.samples);
    gain = Math.min(gain, r.gain);
    reductionDb = Math.max(reductionDb, r.reductionDb);
    peak = Math.max(peak, r.peak);
  }
  return {
    channels: outChannels,
    samples: outChannels[0],
    sampleRate: sr,
    frames,
    seconds: frames / sr,
    gain,
    reductionDb,
    peak,
    method: 'harmonic',
    shifted: true,
    semitones,
    targetNote,
    targetHz,
    pitch,
    analysisType: flat.inputType,
    strength,
  };
}

function freezeShift(channels, sampleRate, options = {}) {
  if (options.method === 'harmonic') return freezeShiftHarmonic(channels, sampleRate, options);
  return freezeShiftResample(channels, sampleRate, options);
}

export {
  detectPitch,
  measurePitchDeviation,
  freezeShiftResample,
  freezeShiftHarmonic,
  freezeShift,
};
