// SPDX-License-Identifier: AGPL-3.0-only
// 「声の素材づくり」ページの Web Worker。
// 読み込み時の高さ検出、平らにする計算 (natural.js の flattenNatural)、
// フリーズの計算 (freeze.js の freeze と shift.js の freezeShiftResample) を行う。
// 計算はすべて lab/voice/dsp/ のファイルを読み込んで使い、外部への通信は無い。
import { analyze, analyzeFlatten } from '../../lab/voice/dsp/pitch.js';
import { flattenNatural } from '../../lab/voice/dsp/natural.js';
import { freeze } from '../../lab/voice/dsp/freeze.js';
import { detectPitch, freezeShiftResample } from '../../lab/voice/dsp/shift.js';

const SAMPLE_RATE = 48000;
const SITE_SETTING = { raiseCorrections: false };

let current = null;

function toArray(value) {
  if (value instanceof Float32Array) return value;
  if (ArrayBuffer.isView(value)) return new Float32Array(value.buffer, value.byteOffset, value.byteLength / 4);
  return Float32Array.from(value || []);
}

function mixToMono(channels) {
  const count = channels.length;
  const frames = count > 0 ? channels[0].length : 0;
  const mono = new Float32Array(frames);
  if (count === 0) return mono;
  if (count === 1) {
    mono.set(channels[0]);
    return mono;
  }
  for (let i = 0; i < frames; ++i) {
    let sum = 0;
    for (let c = 0; c < count; ++c) {
      const v = channels[c][i];
      sum += Number.isFinite(v) ? v : 0;
    }
    mono[i] = sum / count;
  }
  return mono;
}

function loudestChannel(channels) {
  let best = channels[0] || new Float32Array(0);
  let bestEnergy = -1;
  for (const ch of channels) {
    let energy = 0;
    for (let i = 0; i < ch.length; ++i) {
      const v = Number.isFinite(ch[i]) ? ch[i] : 0;
      energy += v * v;
    }
    if (energy > bestEnergy) {
      bestEnergy = energy;
      best = ch;
    }
  }
  return best;
}

function buildWaveform(samples, buckets = 420) {
  const n = samples.length;
  const min = new Array(buckets).fill(0);
  const max = new Array(buckets).fill(0);
  let maxAbs = 0;
  for (let i = 0; i < n; ++i) {
    const v = Number.isFinite(samples[i]) ? samples[i] : 0;
    const a = Math.abs(v);
    if (a > maxAbs) maxAbs = a;
  }
  for (let b = 0; b < buckets; ++b) {
    const from = Math.floor((b * n) / buckets);
    const to = Math.max(from + 1, Math.floor(((b + 1) * n) / buckets));
    let lo = 0;
    let hi = 0;
    for (let i = from; i < to && i < n; ++i) {
      const v = Number.isFinite(samples[i]) ? samples[i] : 0;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    min[b] = Number(lo.toFixed(4));
    max[b] = Number(hi.toFixed(4));
  }
  return { min, max, maxAbs: Number(maxAbs.toFixed(4)), buckets };
}

function suggestPosition(analysis, duration) {
  let bestStart = -1;
  let bestEnd = -1;
  let start = -1;
  const n = analysis && analysis.f0 ? analysis.f0.length : 0;
  for (let i = 0; i <= n; ++i) {
    const good = i < n
      && analysis.f0[i] > 0
      && Number.isFinite(analysis.f0[i])
      && !(analysis.cm && analysis.cm[i] > 0.3)
      && !(analysis.corrected && analysis.corrected[i] === 1);
    if (good) {
      if (start < 0) start = i;
      if (i - start > bestEnd - bestStart) {
        bestStart = start;
        bestEnd = i;
      }
    } else {
      start = -1;
    }
  }
  if (bestEnd > bestStart && analysis && analysis.times) {
    const mid = Math.round((bestStart + bestEnd) / 2);
    const t = analysis.times[Math.min(analysis.times.length - 1, mid)];
    if (Number.isFinite(t)) return Math.max(0, Math.min(duration, t));
  }
  return Math.max(0, Math.min(duration, duration * 0.4));
}

function handleLoad(msg) {
  const rawChannels = Array.isArray(msg.channels) ? msg.channels.map(toArray) : [];
  const channels = rawChannels.filter((ch) => ch.length > 0);
  if (channels.length === 0) throw new Error('音声データが空です');
  const frames = channels[0].length;
  const duration = frames / SAMPLE_RATE;
  const mono = mixToMono(channels);
  const flat = analyzeFlatten(mono, frames, SAMPLE_RATE, SITE_SETTING);
  const analysis = analyze(mono, frames, SAMPLE_RATE, flat.inputType, SITE_SETTING);
  let voicedFrames = 0;
  for (let i = 0; i < analysis.f0.length; ++i) {
    if (analysis.f0[i] > 0 && Number.isFinite(analysis.f0[i])) voicedFrames++;
  }
  current = {
    channels,
    mono,
    frames,
    duration,
    flat,
    analysis,
  };
  return {
    duration,
    frames,
    channels: channels.length,
    sampleRate: SAMPLE_RATE,
    waveform: buildWaveform(mono),
    analysis,
    medianNote: Number.isFinite(flat.medianNote) ? flat.medianNote : 0,
    state: flat.state,
    inputType: flat.inputType,
    voicedFrames,
    fallbackNote: flat.medianNote > 0 ? Math.round(flat.medianNote) : 60,
    suggestedPosition: suggestPosition(analysis, duration),
  };
}

function medianMidiInRange(analysis, start, end) {
  const values = [];
  if (!analysis || !analysis.f0 || !analysis.times) return null;
  const lo = Math.min(start, end);
  const hi = Math.max(start, end);
  for (let i = 0; i < analysis.f0.length; ++i) {
    const f = analysis.f0[i];
    if (!(f > 0) || !Number.isFinite(f)) continue;
    const t = analysis.times[i];
    if (t < lo - 1e-9 || t > hi + 1e-9) continue;
    values.push(69 + 12 * Math.log2(f / 440));
  }
  if (values.length === 0) return null;
  values.sort((a, b) => a - b);
  return values[values.length >> 1];
}

function handleFlatten(msg) {
  if (!current) throw new Error('先に音声を読み込んでください');
  const range = msg.range || {};
  const start = Math.max(0, Math.min(current.duration, Number(range.start) || 0));
  const end = Math.max(0, Math.min(current.duration, Number(range.end) || current.duration));
  const analysis = msg.analysis && Array.isArray(msg.analysis.f0)
    ? msg.analysis
    : current.analysis;
  const median = medianMidiInRange(analysis, start, end);
  if (median == null) {
    return { noVoice: true };
  }
  const mode = msg.noteMode;
  const strength = Number.isFinite(Number(msg.strength))
    ? Math.max(0, Math.min(1, Number(msg.strength)))
    : 1;
  let targetNote;
  if (mode === 'keep') targetNote = median;
  else if (mode === 'pick') {
    const pick = Number.isFinite(Number(msg.pick)) ? Math.round(Number(msg.pick)) : 60;
    targetNote = Math.max(48, Math.min(72, pick));
  } else targetNote = Math.round(median);

  const result = flattenNatural(current.mono, SAMPLE_RATE, analysis, {
    note: targetNote,
    strength,
  });
  return {
    channels: [result.samples],
    frames: result.samples.length,
    duration: result.samples.length / SAMPLE_RATE,
    medianNote: median,
    targetNote,
    targetHz: 440 * Math.pow(2, (targetNote - 69) / 12),
    strength,
    gain: result.gain,
    reductionDb: result.reductionDb,
    peak: result.peak,
    fixedFrames: result.fixedFrames,
  };
}

function handleFreeze(msg) {
  if (!current) throw new Error('先に音声を読み込んでください');
  const position = Math.max(0, Math.min(current.duration, Number(msg.position) || 0));
  const secondsRaw = Number(msg.seconds);
  const seconds = Number.isFinite(secondsRaw)
    ? Math.max(0.1, Math.min(120, secondsRaw))
    : 5;
  const mode = msg.noteMode === 'keep' ? 'keep' : 'near';

  if (mode === 'near') {
    const r = freezeShiftResample(current.channels, SAMPLE_RATE, {
      position,
      seconds,
      semitones: 0,
      raiseCorrections: false,
    });
    const pitch = r.pitch || null;
    const reliable = !!(pitch && pitch.reliable);
    return {
      channels: r.channels,
      frames: r.frames,
      duration: r.frames / SAMPLE_RATE,
      position: r.position,
      seconds: r.seconds,
      silent: r.silent,
      gain: r.gain,
      ratio: r.ratio,
      shifted: r.shifted,
      reason: r.reason || null,
      targetNote: r.targetNote != null ? r.targetNote : null,
      detectedMidi: reliable && Number.isFinite(pitch.midi) ? pitch.midi : null,
      frequency: reliable && Number.isFinite(pitch.frequency) ? pitch.frequency : null,
      voice: reliable && !r.silent,
      mode,
      fallbackNote: current.flat.medianNote > 0 ? Math.round(current.flat.medianNote) : 60,
    };
  }

  // 「高さは変えない」: freeze() の既定値 (位置と長さだけ渡す)
  const r = freeze(current.channels, SAMPLE_RATE, { position, seconds });
  const probe = freeze(current.channels, SAMPLE_RATE, { position, seconds: 0.35 });
  let pitch = null;
  try {
    pitch = detectPitch(loudestChannel(probe.channels), SAMPLE_RATE, SITE_SETTING);
  } catch {
    pitch = null;
  }
  const reliable = !!(pitch && pitch.reliable);
  return {
    channels: r.channels,
    frames: r.frames,
    duration: r.frames / SAMPLE_RATE,
    position: r.position,
    seconds: r.seconds,
    silent: r.silent,
    gain: r.gain,
    ratio: 1,
    shifted: false,
    reason: reliable ? null : 'unreliable',
    targetNote: null,
    detectedMidi: reliable && Number.isFinite(pitch.midi) ? pitch.midi : null,
    frequency: reliable && Number.isFinite(pitch.frequency) ? pitch.frequency : null,
    voice: reliable && !r.silent,
    mode,
    fallbackNote: current.flat.medianNote > 0 ? Math.round(current.flat.medianNote) : 60,
  };
}

self.onmessage = (event) => {
  const msg = event.data || {};
  try {
    let result;
    if (msg.type === 'load') result = handleLoad(msg);
    else if (msg.type === 'flatten') result = handleFlatten(msg);
    else if (msg.type === 'freeze') result = handleFreeze(msg);
    else throw new Error('不明な処理です');
    const transfer = [];
    if (result && Array.isArray(result.channels)) {
      for (const ch of result.channels) {
        if (ch && ch.buffer) transfer.push(ch.buffer);
      }
    }
    self.postMessage({ ok: true, type: msg.type, id: msg.id, result }, transfer);
  } catch (err) {
    self.postMessage({
      ok: false,
      type: msg.type || 'error',
      id: msg.id,
      error: String((err && err.message) || err),
    });
  }
};
