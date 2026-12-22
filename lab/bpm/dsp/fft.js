// 小さな FFT とフィルター。外部への依存は無い。
// ブラウザの Web Worker と Node の両方でそのまま動く。

const TWO_PI = 2 * Math.PI;

const fftPlans = new Map();

export function getFftPlan(n) {
  let plan = fftPlans.get(n);
  if (plan) return plan;
  if ((n & (n - 1)) !== 0) throw new Error('FFT size must be a power of 2');
  const levels = Math.round(Math.log2(n));
  const bitrev = new Uint32Array(n);
  for (let i = 1, j = 0; i < n; ++i) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    bitrev[i] = j;
  }
  const cos = new Float64Array(n >> 1);
  const sin = new Float64Array(n >> 1);
  for (let i = 0; i < (n >> 1); ++i) {
    const a = TWO_PI * i / n;
    cos[i] = Math.cos(a);
    sin[i] = Math.sin(a);
  }
  plan = { n, levels, bitrev, cos, sin, re: new Float64Array(n), im: new Float64Array(n) };
  fftPlans.set(n, plan);
  return plan;
}

// re/im を入力にして、その場で変換する (正方向: exp(-i...))。
export function fft(plan) {
  const { n, bitrev, cos, sin, re, im } = plan;
  for (let i = 0; i < n; ++i) {
    const j = bitrev[i];
    if (j > i) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const step = n / len;
    for (let i = 0; i < n; i += len) {
      for (let j = 0, k = 0; j < half; ++j, k += step) {
        const c = cos[k];
        const s = sin[k];
        const a = i + j;
        const b = a + half;
        const tr = re[b] * c + im[b] * s;
        const ti = im[b] * c - re[b] * s;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
  return plan;
}

// 双二次フィルター (RBJ)。係数は a0 で正規化済み。
export function biquadCoeffs(type, freq, sampleRate, q = Math.SQRT1_2) {
  const w0 = TWO_PI * freq / sampleRate;
  const cw = Math.cos(w0);
  const sw = Math.sin(w0);
  const alpha = sw / (2 * q);
  let b0, b1, b2;
  if (type === 'lowpass') {
    b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = (1 - cw) / 2;
  } else if (type === 'highpass') {
    b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = (1 + cw) / 2;
  } else {
    b0 = alpha; b1 = 0; b2 = -alpha;
  }
  const a0 = 1 + alpha;
  return {
    b0: b0 / a0, b1: b1 / a0, b2: b2 / a0,
    a1: (-2 * cw) / a0, a2: (1 - alpha) / a0,
  };
}

// 前後 2 回通して位相のずれを消す (zero-phase)。
export function filtfiltInPlace(x, c) {
  const n = x.length;
  let z1 = 0, z2 = 0;
  for (let i = 0; i < n; ++i) {
    const v = x[i];
    const y = c.b0 * v + z1;
    z1 = c.b1 * v - c.a1 * y + z2;
    z2 = c.b2 * v - c.a2 * y;
    x[i] = y;
  }
  z1 = 0; z2 = 0;
  for (let i = n - 1; i >= 0; --i) {
    const v = x[i];
    const y = c.b0 * v + z1;
    z1 = c.b1 * v - c.a1 * y + z2;
    z2 = c.b2 * v - c.a2 * y;
    x[i] = y;
  }
}

export function downsample(samples, sampleRate, targetRate) {
  const n = samples.length;
  if (sampleRate === targetRate) {
    const out = new Float32Array(n);
    for (let i = 0; i < n; ++i) out[i] = Number.isFinite(samples[i]) ? samples[i] : 0;
    return out;
  }
  if (sampleRate > targetRate && sampleRate % targetRate === 0) {
    const f = sampleRate / targetRate;
    const m = Math.floor(n / f);
    const out = new Float32Array(m);
    const inv = 1 / f;
    for (let k = 0; k < m; ++k) {
      let s = 0;
      const base = k * f;
      for (let j = 0; j < f; ++j) {
        const v = samples[base + j];
        s += Number.isFinite(v) ? v : 0;
      }
      out[k] = s * inv;
    }
    return out;
  }
  const outLen = Math.max(1, Math.floor(n * targetRate / sampleRate));
  const out = new Float32Array(outLen);
  const step = sampleRate / targetRate;
  if (step >= 1) {
    // 区間ごとの平均で高い周波数を落とす。
    for (let k = 0; k < outLen; ++k) {
      const a = k * step;
      const b = Math.min(n, (k + 1) * step);
      let s = 0, w = 0;
      const i0 = Math.floor(a);
      const i1 = Math.min(n - 1, Math.ceil(b));
      for (let i = i0; i <= i1; ++i) {
        const lo = Math.max(a, i);
        const hi = Math.min(b, i + 1);
        if (hi > lo) {
          const v = samples[i];
          s += (Number.isFinite(v) ? v : 0) * (hi - lo);
          w += hi - lo;
        }
      }
      out[k] = w > 0 ? s / w : 0;
    }
  } else {
    for (let k = 0; k < outLen; ++k) {
      const p = k * step;
      const i = Math.floor(p);
      const f = p - i;
      const a = Number.isFinite(samples[i]) ? samples[i] : 0;
      const b = i + 1 < n && Number.isFinite(samples[i + 1]) ? samples[i + 1] : a;
      out[k] = a + (b - a) * f;
    }
  }
  return out;
}

export function median(values) {
  if (!values.length) return 0;
  const v = Float64Array.from(values).sort();
  const n = v.length;
  return n & 1 ? v[n >> 1] : 0.5 * (v[(n >> 1) - 1] + v[n >> 1]);
}

export function percentile(values, p) {
  if (!values.length) return 0;
  const v = Float64Array.from(values).sort();
  const idx = (v.length - 1) * p;
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return v[lo] + (v[hi] - v[lo]) * (idx - lo);
}

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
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
