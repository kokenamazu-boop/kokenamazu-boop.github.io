// SPDX-License-Identifier: AGPL-3.0-only
// 声を平らにする「案6」の処理。
// 帯域ごとの周期性を見て、周期性の低い帯域は元の音を通し、
// きれいな母音だけ倍音から作り直した音へつなぐ。
// 48kHz のモノラル音声だけを扱う。ブラウザ (Web Worker を含む) と Node で動く。
// 外部への依存は無い。globalThis には何も置かない。

import { fft } from './pitch.js';
import { ensureAnalysisShape, flatten } from './flatten.js';

const BAND_EDGES = [0, 1000, 2000, 3200, 4800, 7000, 10000, 24000];
const LO = [0.2, 0.3, 0.4, 0.45, 0.45, 0.45, 0.45];
const HI = [0.45, 0.55, 0.7, 0.75, 0.75, 0.75, 0.75];
const HOP = 240;
const SAMPLE_RATE = 48000;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothStep(t) {
  t = Math.max(0, Math.min(1, t));
  return t * t * (3 - 2 * t);
}

//==============================================================================
// 1. 帯域に分ける (1000 / 2000 / 3200 / 4800 / 7000 / 10000 Hz の境目で 7 帯域)

function splitBands(x, sr) {
  const n = 2 ** Math.ceil(Math.log2(x.length + 4096));
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  re.set(x);
  fft(re, im, false);
  return BAND_EDGES.slice(1).map((hi, b) => {
    const lo = BAND_EDGES[b];
    const br = new Float64Array(n);
    const bi = new Float64Array(n);
    for (let j = 0; j <= n / 2; ++j) {
      const f = j * sr / n;
      if (f < lo || f >= hi) continue;
      br[j] = re[j];
      bi[j] = im[j];
      if (j && j < n / 2) {
        br[n - j] = re[n - j];
        bi[n - j] = im[n - j];
      }
    }
    fft(br, bi, true);
    return br.subarray(0, x.length);
  });
}

//==============================================================================
// 2. 帯域ごとの周期性: 中心 c の前後 1.5 周期を 1 周期ずらして比べ、
//    周期は ±6% のうち一番合う所を使う。

function periodicityAt(bands, c, f0, sr) {
  const period = sr / f0;
  const len = Math.round(period * 1.5);
  return bands.map((y) => {
    let best = 0;
    const l0 = Math.floor(period * 0.94);
    const l1 = Math.ceil(period * 1.06);
    for (let l = l0; l <= l1; ++l) {
      let dot = 0, p = 0, q = 0;
      const start = c - ((len + l) >> 1);
      if (start < 0 || start + len + l >= y.length) continue;
      for (let i = start; i < start + len; ++i) {
        dot += y[i] * y[i + l];
        p += y[i] * y[i];
        q += y[i + l] * y[i + l];
      }
      const r = dot / Math.sqrt(p * q + 1e-14);
      if (r > best) best = r;
    }
    return best;
  });
}

function periodicityGrid(bands, f0At, sr, numSamples) {
  const g = [];
  for (let c = 0; c < numSamples; c += HOP) {
    const f = f0At(c);
    g.push(f > 0 ? periodicityAt(bands, c, f, sr) : null);
  }
  return g;
}

//==============================================================================
// 3. 高さの読み違いを直す

function upperMedian(values) {
  const a = [...values].sort((p, q) => p - q);
  return a.length ? a[a.length >> 1] : NaN;
}

//==============================================================================
// 4. 低い 2 帯域の 80ms 以下の途切れをつなぐ

function bridgeGaps(grid) {
  const out = grid.map((q) => q && q.slice());
  for (const b of [0, 1]) {
    let last = -1;
    for (let i = 0; i < out.length; ++i) {
      if (grid[i] && grid[i][b] >= HI[b]) {
        if (last >= 0 && i - last > 1 && i - last <= 16) {
          for (let k = last + 1; k < i; ++k) {
            if (out[k]) out[k][b] = 1;
          }
        }
        last = i;
      }
    }
  }
  return out;
}

//==============================================================================
// 元の音と作り直した音を、帯域ごとの周期性で混ぜる

function mixBands(dry, wet, grid, lo, hi, sr) {
  const N = 512;
  const H = 128;
  const out = new Float64Array(dry.length);
  const weightSum = new Float64Array(dry.length);
  const win = Float64Array.from({ length: N }, (_, k) => 0.5 - 0.5 * Math.cos(2 * Math.PI * (k + 0.5) / N));
  const bin = Array.from({ length: N / 2 + 1 }, (_, j) => {
    const f = j * sr / N;
    let b = 0;
    while (b < 6 && f >= BAND_EDGES[b + 1]) b++;
    return b;
  });
  for (let c = -N / 2; c < dry.length + N / 2; c += H) {
    const G = grid[Math.max(0, Math.min(grid.length - 1, Math.round(c / HOP)))];
    const a = new Float64Array(N);
    const ai = new Float64Array(N);
    const b = new Float64Array(N);
    const bi = new Float64Array(N);
    for (let k = 0; k < N; ++k) {
      const i = c - N / 2 + k;
      if (i >= 0 && i < dry.length) {
        a[k] = dry[i] * win[k];
        b[k] = wet[i] * win[k];
      }
    }
    fft(a, ai, false);
    fft(b, bi, false);
    for (let j = 0; j <= N / 2; ++j) {
      const v = G ? smoothStep((G[bin[j]] - lo[bin[j]]) / (hi[bin[j]] - lo[bin[j]])) : 0;
      const indices = j && j < N / 2 ? [j, N - j] : [j];
      for (const z of indices) {
        a[z] = v * b[z] + (1 - v) * a[z];
        ai[z] = v * bi[z] + (1 - v) * ai[z];
      }
    }
    fft(a, ai, true);
    for (let k = 0; k < N; ++k) {
      const i = c - N / 2 + k;
      if (i >= 0 && i < dry.length) {
        out[i] += a[k] * win[k];
        weightSum[i] += win[k] * win[k];
      }
    }
  }
  return Float32Array.from(out, (q, i) => q / Math.max(weightSum[i], 1e-9));
}

//==============================================================================
// 7. 40ms の音量を元の音に合わせる (-6〜+9dB)

function matchVolume(x, y) {
  const L = 960;
  const envelope = (q) => {
    const r = [];
    for (let c = 0; c < x.length + HOP; c += HOP) {
      let s = 0, n = 0;
      for (let k = -L; k < L; ++k) {
        const t = q[c + k];
        if (t === undefined) continue;
        const h = 0.5 + 0.5 * Math.cos(Math.PI * k / L);
        s += h * t * t;
        n += h;
      }
      r.push(s / Math.max(n, 1));
    }
    return r;
  };
  const a = envelope(x);
  const b = envelope(y);
  const fl = 1e-7;
  const gains = a.map((p, i) => Math.max(-6, Math.min(9, 10 * Math.log10((p + fl) / (b[i] + fl)))));
  const smoothed = gains.map((_, i) => {
    let s = 0, n = 0;
    for (let k = -3; k <= 3; ++k) {
      if (gains[i + k] !== undefined) {
        const h = 4 - Math.abs(k);
        s += h * gains[i + k];
        n += h;
      }
    }
    return s / n;
  });
  return Float32Array.from(y, (t, i) => {
    const j = Math.floor(i / HOP);
    const u = i / HOP - j;
    const g = smoothed[j] * (1 - u) + (smoothed[j + 1] ?? smoothed[j]) * u;
    return t * 10 ** (g / 20);
  });
}

//==============================================================================
// 6. 雑音の割合

function noiseFractions(x, bands, grid) {
  const totalRms = Math.sqrt(x.reduce((s, t) => s + t * t, 0) / x.length);
  const rmsAt = (q, i) => {
    let s = 0;
    for (let k = i * HOP - 480; k < i * HOP + 480; ++k) {
      s += (q[k] || 0) ** 2;
    }
    return Math.sqrt(s / 960);
  };
  const energy = bands.map((y) => grid.map((_, i) => rmsAt(y, i) ** 2));
  return grid.map((q, i) => {
    if (rmsAt(x, i) < 0.1 * totalRms) return -1;
    if (!q) return 1;
    let total = 0, noise = 0;
    for (let b = 0; b < energy.length; ++b) {
      const e = energy[b][i];
      total += e;
      noise += e * (1 - smoothStep((q[b] - 0.45) / 0.3));
    }
    return total > 0 ? noise / total : 1;
  });
}

//==============================================================================
// 平らにする本体

function flattenNatural(samples, sampleRate, analysisInput, options = {}) {
  if (Number(sampleRate) !== SAMPLE_RATE) {
    throw new RangeError(`flattenNatural supports 48000 Hz only (got ${sampleRate})`);
  }
  const sr = SAMPLE_RATE;
  const numSamples = samples ? samples.length : 0;
  const dry = new Float32Array(numSamples);
  for (let i = 0; i < numSamples; ++i) dry[i] = Math.fround(samples[i]);

  if (numSamples <= 0) {
    return { samples: dry, gain: 1.0, reductionDb: 0.0, peak: 0.0 };
  }
  const note = options.note != null ? Number(options.note) : 0;
  const strengthRaw = options.strength != null ? Number(options.strength) : 1.0;
  const strength = clamp(Number.isFinite(strengthRaw) ? strengthRaw : 0.0, 0.0, 1.0);

  const analysis = ensureAnalysisShape(analysisInput, samples, sr);
  if (strength <= 0.0 || !(note >= 0) || !Number.isFinite(note) || !analysis.valid) {
    let peak = 0.0;
    for (let i = 0; i < numSamples; ++i) peak = Math.max(peak, Math.abs(dry[i]));
    return { samples: dry, gain: 1.0, reductionDb: 0.0, peak };
  }

  const times = analysis.times;
  const f0 = Array.from(analysis.f0 || []);
  const t0 = times.length > 0 ? times[0] : 0;
  const dt = times.length > 1 ? times[1] - times[0] : 0.005;
  const manual = analysis.manualOctave && analysis.manualOctave.length === f0.length
    ? analysis.manualOctave
    : null;
  const f0AtSample = (c) => {
    if (f0.length === 0) return 0;
    const j = Math.round((c / sr - t0) / dt);
    return f0[Math.max(0, Math.min(f0.length - 1, j))] || 0;
  };

  // 1. 帯域に分ける
  const bands = splitBands(dry, sr);

  // 2. 帯域ごとの周期性
  const gridBefore = periodicityGrid(bands, f0AtSample, sr, numSamples);

  // 3. 高さの読み違いを直す (手で直したコマは変えない)
  const windowFrames = Math.round(0.2 / dt);
  const threeBandPeriodicity = (c, h) => {
    const n = periodicityAt([bands[0], bands[1], bands[2]], c, h, sr);
    return (n[0] + n[1] + n[2]) / 3;
  };
  let fixedFrames = 0;
  const corrected = f0.map((h, i) => {
    if (!(h > 0)) return h;
    if (manual && manual[i]) return h;
    const around = f0.slice(Math.max(0, i - windowFrames), i + windowFrames + 1).filter((t) => t > 0);
    const m = upperMedian(around);
    if (!(m > 0) || Math.abs(1200 * Math.log2(h / m)) < 500) return h;
    const time = times[i] !== undefined ? times[i] : i * dt;
    const c = Math.round(time * sr);
    let bestScore = threeBandPeriodicity(c, h) + 0.05;
    let bestHz = h;
    const candidates = [m * 0.9, m, m * 1.1, h / 2, h / 3, h * 2 / 3, h * 2];
    for (const q of candidates) {
      if (!(q > 0) || Math.abs(1200 * Math.log2(q / m)) >= 500) continue;
      const score = threeBandPeriodicity(c, q);
      if (score > bestScore) {
        bestScore = score;
        bestHz = q;
      }
    }
    if (bestHz !== h) ++fixedFrames;
    return bestHz;
  });
  const analysis2 = { ...analysis, f0: corrected };
  const f0AtSample2 = (c) => {
    if (corrected.length === 0) return 0;
    const j = Math.round((c / sr - t0) / dt);
    return corrected[Math.max(0, Math.min(corrected.length - 1, j))] || 0;
  };
  const grid2 = periodicityGrid(bands, f0AtSample2, sr, numSamples);

  // 4. 低い 2 帯域の短い途切れをつなぐ
  const bridged = bridgeGaps(grid2);

  // 5. 倍音で作り直した 2 つの音
  const wetA = flatten(dry, sr, analysis2, {
    note, strength, gain: 1, res: 1, per: 3.3,
  }).samples;
  const wetB = flatten(dry, sr, analysis2, {
    note, strength, gain: 1, res: 2, per: 3.3, sm: 16,
  }).samples;

  // 6. 雑音の割合と、音A・音Bのつなぎ
  const noise = noiseFractions(dry, bands, bridged);
  const cleanVowel = noise.map((_, i) => {
    for (let k = -5; k <= 5; ++k) {
      const t = noise[i + k];
      if (t === undefined || t > 0.2 || t < 0) return 0;
    }
    return 1;
  });
  const blend = cleanVowel.map((_, i) => {
    let s = 0, n = 0;
    for (let k = -5; k <= 5; ++k) {
      const h = 6 - Math.abs(k);
      s += h * (cleanVowel[i + k] || 0);
      n += h;
    }
    return s / n;
  });
  const blended = wetA.map((t, i) => {
    const j = Math.floor(i / HOP);
    const u = i / HOP - j;
    const c = blend[j] * (1 - u) + (blend[j + 1] ?? blend[j]) * u;
    return t * (1 - c) + wetB[i] * c;
  });

  // 7. 音量を元に合わせる
  const leveled = matchVolume(dry, blended);

  // 8. 子音に元の音を通す
  const gateBands = bridged.map((q, i) => {
    if (!q) return q;
    const t = Math.max(noise[i] ?? 0, 0);
    const k = smoothStep((t - 0.4) / 0.25);
    return q.map((r, b) => (b >= 2 ? r * (1 - k) : r));
  });
  const out = mixBands(dry, leveled, gateBands, LO, HI, sr);

  for (let i = 0; i < out.length; ++i) {
    if (!Number.isFinite(out[i])) out[i] = 0.0;
  }

  // 9. 最大が 0.98 を超える時だけ全体を下げる
  let peak = 0.0;
  for (let i = 0; i < numSamples; ++i) peak = Math.max(peak, Math.abs(out[i]));
  let gain = 1.0;
  if (peak > 0.98) {
    gain = 0.98 / peak;
    for (let i = 0; i < numSamples; ++i) out[i] *= gain;
  }
  return {
    samples: out,
    gain,
    reductionDb: gain < 1.0 ? -20.0 * Math.log10(gain) : 0.0,
    peak,
    fixedFrames,
  };
}

export {
  flattenNatural,
};
