// SPDX-License-Identifier: AGPL-3.0-only
// 聴き比べのページの Web Worker。手元の音声ファイルの検出・平らにする・
// フリーズを、画面を止めずに計算する。外部への通信は無い。
import { analyze, analyzeFlatten } from './dsp/pitch.js';
import { flatten } from './dsp/flatten.js';
import { freeze } from './dsp/freeze.js';

let current = null;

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
  return channels[best] || new Float32Array(0);
}

function statsOf(channels) {
  let sum = 0, count = 0, peak = 0;
  for (const ch of channels) {
    for (let i = 0; i < ch.length; ++i) {
      const v = Number.isFinite(ch[i]) ? ch[i] : 0;
      sum += v * v;
      count++;
      const a = Math.abs(v);
      if (a > peak) peak = a;
    }
  }
  return { rms: Math.sqrt(sum / Math.max(1, count)), peak };
}

function buildWaveform(samples, buckets = 240) {
  const n = samples.length;
  const min = new Array(buckets).fill(0);
  const max = new Array(buckets).fill(0);
  let maxAbs = 0;
  for (let i = 0; i < n; ++i) {
    const a = Math.abs(samples[i]);
    if (a > maxAbs) maxAbs = a;
  }
  for (let b = 0; b < buckets; ++b) {
    const from = Math.floor(b * n / buckets);
    const to = Math.max(from + 1, Math.floor((b + 1) * n / buckets));
    let lo = 0, hi = 0;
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

function buildPitchLine(analysis) {
  const t = [], f = [], low = [];
  if (!analysis) return { t, f, low };
  for (let i = 0; i < analysis.f0.length; ++i) {
    const freq = analysis.f0[i];
    if (!(freq > 0) || !Number.isFinite(freq)) continue;
    t.push(Number(analysis.times[i].toFixed(3)));
    f.push(Number(freq.toFixed(1)));
    const isLow = (analysis.cm && analysis.cm[i] > 0.3) || (analysis.corrected && analysis.corrected[i] === 1);
    low.push(isLow ? 1 : 0);
  }
  return { t, f, low };
}

function median(values) {
  if (!values.length) return NaN;
  const v = values.slice().sort((a, b) => a - b);
  const n = v.length;
  return n % 2 === 1 ? v[n >> 1] : 0.5 * (v[(n >> 1) - 1] + v[n >> 1]);
}

function deviationFromFlat(flat, targetCents) {
  const devs = [];
  for (let i = 0; i < flat.voiced.length; ++i) {
    if (!flat.voiced[i]) continue;
    devs.push(flat.pitchCents[i] - targetCents);
  }
  if (!devs.length) {
    return { voicedFrames: 0, totalFrames: flat.voiced.length, medianSignedCents: null, medianAbsCents: null, within10Pct: null };
  }
  const signed = median(devs);
  const abs = median(devs.map((d) => Math.abs(d)));
  const within = 100 * devs.filter((d) => Math.abs(d) <= 10).length / devs.length;
  return { voicedFrames: devs.length, totalFrames: flat.voiced.length, medianSignedCents: signed, medianAbsCents: abs, within10Pct: within };
}

function handleLoad(msg) {
  const sampleRate = msg.sampleRate;
  const channels = msg.channels.map((c) => (c instanceof Float32Array ? c : Float32Array.from(c)));
  current = { sampleRate, channels };
  const raiseCorrections = msg.raiseCorrections === true;
  const loud = loudestChannel(channels);
  const n = loud.length;
  const flat = analyzeFlatten(loud, n, sampleRate, { raiseCorrections });
  const analysis = flat.state === 'done' ? analyze(loud, n, sampleRate, flat.inputType, { raiseCorrections }) : null;
  let nearest = flat.medianNote > 0 ? Math.round(flat.medianNote) : 60;
  let voiced = 0, low = 0;
  let suggestedPosition = n / sampleRate * 0.4;
  if (analysis) {
    for (let i = 0; i < analysis.f0.length; ++i) {
      if (analysis.f0[i] > 0) {
        voiced++;
        if ((analysis.cm && analysis.cm[i] > 0.3) || (analysis.corrected && analysis.corrected[i] === 1)) low++;
      }
    }
    let bestStart = -1, bestEnd = -1, s = -1;
    for (let i = 0; i <= analysis.f0.length; ++i) {
      const good = i < analysis.f0.length && analysis.f0[i] > 0
        && !(analysis.cm && analysis.cm[i] > 0.3)
        && !(analysis.corrected && analysis.corrected[i] === 1);
      if (good) {
        if (s < 0) s = i;
        if (i - s > bestEnd - bestStart) { bestStart = s; bestEnd = i; }
      } else {
        s = -1;
      }
    }
    if (bestEnd > bestStart && analysis.times) {
      const mid = Math.round((bestStart + bestEnd) / 2);
      const t = analysis.times[Math.min(analysis.times.length - 1, mid)];
      if (Number.isFinite(t)) suggestedPosition = t;
    }
  }
  const stats = statsOf(channels);
  const dev = analysis ? deviationFromFlat(flat, nearest * 100) : null;
  return {
    ok: true,
    type: 'load',
    id: msg.id,
    result: {
      sampleRate,
      channels: channels.length,
      frames: n,
      duration: n / sampleRate,
      rms: stats.rms,
      peak: stats.peak,
      detection: {
        state: flat.state,
        inputType: flat.inputType,
        medianNote: flat.medianNote,
        nearestNote: nearest,
        targetHz: 440 * Math.pow(2, (nearest - 69) / 12),
        voicedFrames: voiced,
        lowFrames: low,
        totalFrames: analysis ? analysis.f0.length : 0,
        medianSignedCents: dev ? dev.medianSignedCents : null,
        within10Pct: dev ? dev.within10Pct : null,
        suggestedPosition,
        raiseCorrections,
      },
      waveform: buildWaveform(loud),
      pitch: buildPitchLine(analysis),
    },
  };
}

function handleFlatten(msg) {
  if (!current) throw new Error('先に音声を読み込んでください');
  const { sampleRate, channels } = current;
  const raiseCorrections = msg.raiseCorrections === true;
  const strength = Number.isFinite(Number(msg.strength)) ? Math.max(0, Math.min(1, Number(msg.strength))) : 1;
  const loud = loudestChannel(channels);
  const n = loud.length;
  const flat = analyzeFlatten(loud, n, sampleRate, { raiseCorrections });
  let note = msg.note != null && Number.isFinite(Number(msg.note)) ? Math.round(Number(msg.note)) : null;
  if (note == null) note = flat.medianNote > 0 ? Math.round(flat.medianNote) : 60;
  const analysis = analyze(loud, n, sampleRate, flat.inputType, { raiseCorrections });
  const outChannels = [];
  let gain = 1, reductionDb = 0, peak = 0;
  for (const ch of channels) {
    const r = flatten(ch, sampleRate, analysis, { note, strength });
    outChannels.push(r.samples);
    gain = Math.min(gain, r.gain);
    reductionDb = Math.max(reductionDb, r.reductionDb);
    peak = Math.max(peak, r.peak);
  }
  const stats = statsOf(outChannels);
  const outFlat = analyzeFlatten(outChannels[0], outChannels[0].length, sampleRate, { raiseCorrections });
  const dev = deviationFromFlat(outFlat, note * 100);
  return {
    ok: true,
    type: 'flatten',
    id: msg.id,
    result: {
      sampleRate,
      frames: outChannels[0].length,
      duration: outChannels[0].length / sampleRate,
      note,
      targetHz: 440 * Math.pow(2, (note - 69) / 12),
      strength,
      raiseCorrections,
      gain,
      reductionDb,
      peak,
      rms: stats.rms,
      deviation: {
        medianSignedCents: Number.isFinite(dev.medianSignedCents) ? dev.medianSignedCents : null,
        medianAbsCents: Number.isFinite(dev.medianAbsCents) ? dev.medianAbsCents : null,
        within10Pct: Number.isFinite(dev.within10Pct) ? dev.within10Pct : null,
        voicedFrames: dev.voicedFrames,
      },
      channels: outChannels,
    },
  };
}

function handleFreeze(msg) {
  if (!current) throw new Error('先に音声を読み込んでください');
  const { sampleRate, channels } = current;
  const result = freeze(channels, sampleRate, {
    position: msg.position,
    seconds: msg.seconds,
    windowMs: msg.windowMs,
  });
  const stats = statsOf(result.channels);
  return {
    ok: true,
    type: 'freeze',
    id: msg.id,
    result: {
      sampleRate,
      frames: result.frames,
      duration: result.seconds,
      position: result.position,
      seconds: result.seconds,
      windowMs: result.windowMs,
      gain: result.gain,
      silent: result.silent,
      rms: stats.rms,
      peak: stats.peak,
      channels: result.channels,
    },
  };
}

self.onmessage = (event) => {
  const msg = event.data || {};
  try {
    let response;
    if (msg.type === 'load') response = handleLoad(msg);
    else if (msg.type === 'flatten') response = handleFlatten(msg);
    else if (msg.type === 'freeze') response = handleFreeze(msg);
    else throw new Error('unknown message type');
    const transfer = [];
    if (response.result && Array.isArray(response.result.channels)) {
      for (const ch of response.result.channels) {
        if (ch && ch.buffer) transfer.push(ch.buffer);
      }
    }
    self.postMessage(response, transfer);
  } catch (err) {
    self.postMessage({
      ok: false,
      type: msg.type || 'error',
      id: msg.id,
      error: String(err && err.message || err),
    });
  }
};
