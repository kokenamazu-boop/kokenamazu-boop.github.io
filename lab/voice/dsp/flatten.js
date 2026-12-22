// SPDX-License-Identifier: AGPL-3.0-only
// 元のファイル: plugins/nama-tune/HarmonicEngine.h
// 元のファイル: plugins/nama-tune/PitchTrajectory.h
// 元のファイル: plugins/nama-tune/MidiTargets.h
// 元の commit: 603cb5395bc763e01f1399c09bc5a924adb9ba1b (603cb53)
//
// Nama Tune の倍音 OLA 合成 (renderHarmonic) と、その目標の進め方
// (PitchTrajectory) を JavaScript へ移したもの。固定した設定は
//   engine=1, midiSynthesis=1, retuneMs=5, formant=1, formantShift=0,
//   mix=1, outputDb=0, delta=false, bypass=false, match=false,
//   curveAmount=0, vibratoAmount=0, testRatio=0
// で、目標は 0 秒に 1 つの音を置いた MidiRegionTargets。
// PSOLA、古い位相の進め方 (midiSynthesis 0/2)、診断用の FloorDiag は移していない。
// ブラウザ (Web Worker を含む) と Node の両方で動く。外部への依存は無い。
//
// 追加したもの (元の計算は変えていない):
//   shiftOctave(analysis, start, end, ±1)  指定範囲の高さを ±1 オクターブ直す
//   keepUncertain (既定 false)              自信の低い所を元の音のまま通す
//   gain / reductionDb                      1.0 を超えた時だけ全体を下げた量を返す
//   options.gain / res / per / sm           案6 用の切り替え (未指定は元の計算のまま)
//   shiftOctave の manualOctave             手で高さを直したコマの印 (natural.js の読み違い直しで使う)

import { fft } from './pitch.js';

const TWO_PI = 2.0 * Math.PI;
const MAX_HARMONICS = 96;

function f32(x) {
  return Math.fround(x);
}

function cppRound(x) {
  return x >= 0 ? Math.floor(x + 0.5) : Math.ceil(x - 0.5);
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function wrapPi(x) {
  return x - TWO_PI * cppRound(x / TWO_PI);
}

function hannCoefficient(i, n) {
  return n > 1 ? 0.5 - 0.5 * Math.cos(TWO_PI * i / (n - 1)) : 1.0;
}

//==============================================================================
// Analysis の f0At (NamaPitchAnalysis.h と同じ補間)

function makeF0At(analysis) {
  const times = analysis && analysis.times ? analysis.times : [];
  const f0 = analysis && analysis.f0 ? analysis.f0 : [];
  if (times.length === 0 || f0.length === 0) return () => 0;
  const firstTime = f32(times[0]);
  const lastTime = f32(times[times.length - 1]);
  const firstF0 = f32(f0[0]);
  const lastF0 = f32(f0[f0.length - 1]);
  return function f0At(seconds) {
    if (seconds <= firstTime) return firstF0;
    if (seconds >= lastTime) return lastF0;
    const target = f32(seconds);
    // C++ の f0At は (float)seconds が最後の時刻と一致すると upper_bound が
    // 末尾を返し、その先を読んでしまう。ここでは最後の値に寄せて読まない。
    if (target >= lastTime) return lastF0;
    let lo = 0, hi = times.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (times[mid] <= target) lo = mid + 1;
      else hi = mid;
    }
    const i = lo;
    if (i <= 0) return firstF0;
    if (i >= times.length) return lastF0;
    const t0 = f32(times[i - 1]), t1 = f32(times[i]);
    const a = f32((seconds - t0) / Math.max(1.0e-9, t1 - t0));
    return f32(f32(f0[i - 1]) + f32(f32(f0[i]) - f32(f0[i - 1])) * a);
  };
}

// analyzeFlatten() の結果 (pitchCents / voiced) しか無い時は 5ms グリッドから作る。
function ensureAnalysisShape(analysis, samples, sampleRate) {
  if (!analysis) return { valid: false, f0: [], times: [], inputType: 3 };
  if (analysis.f0 && analysis.f0.length > 0 && analysis.times && analysis.times.length > 0) {
    const valid = analysis.valid !== undefined ? analysis.valid : true;
    return {
      ...analysis,
      valid,
      inputType: analysis.inputType != null ? analysis.inputType : 3,
    };
  }
  if (analysis.pitchCents && analysis.voiced) {
    const hop = analysis.hopSeconds || 0.005;
    const n = Math.min(analysis.pitchCents.length, analysis.voiced.length);
    const times = new Array(n);
    const f0 = new Array(n);
    for (let i = 0; i < n; ++i) {
      times[i] = f32(i * hop);
      if (analysis.voiced[i]) {
        const note = analysis.pitchCents[i] / 100.0;
        f0[i] = f32(440.0 * Math.pow(2.0, (note - 69.0) / 12.0));
      } else {
        f0[i] = 0;
      }
    }
    return {
      ...analysis,
      valid: n > 0,
      times,
      f0,
      inputType: analysis.inputType != null ? analysis.inputType : 3,
    };
  }
  return { ...analysis, valid: false, f0: [], times: [], inputType: 3 };
}

//==============================================================================
// 小道具 (HarmonicEngine.h の窓・倍音測定・補間)

function fillSegment(x, numSamples, start, win, seg) {
  const n = win.length;
  for (let i = 0; i < n; ++i) {
    const idx = start + i;
    seg[i] = (idx >= 0 && idx < numSamples) ? win[i] * x[idx] : 0.0;
  }
}

function measureOne(seg, sr, freq, cg) {
  const n = seg.length;
  const w = TWO_PI * freq / sr;
  const cw = Math.cos(w);
  const sw = Math.sin(w);
  let c = 1.0, s = 0.0;
  let re = 0.0, im = 0.0;
  for (let i = 0; i < n; ++i) {
    const v = seg[i];
    re += v * c;
    im -= v * s;
    const nc = c * cw - s * sw;
    s = s * cw + c * sw;
    c = nc;
  }
  return {
    amp: f32(Math.sqrt(re * re + im * im) / cg),
    phase: f32(Math.atan2(im, re)),
  };
}

function makeFrame() {
  return {
    voiced: false,
    f0: 0,
    maxA: 0,
    a: new Float32Array(MAX_HARMONICS),
    ph: new Float32Array(MAX_HARMONICS),
    f: new Float32Array(MAX_HARMONICS),
    live: new Uint8Array(MAX_HARMONICS),
  };
}

function cloneFrame(src) {
  return {
    voiced: src.voiced,
    f0: src.f0,
    maxA: src.maxA,
    a: new Float32Array(src.a),
    ph: new Float32Array(src.ph),
    f: new Float32Array(src.f),
    live: new Uint8Array(src.live),
  };
}

function makeRawFrame(seg, sr, f0Raw, cg) {
  const fr = makeFrame();
  if (f0Raw <= 0.0) return fr;
  fr.voiced = true;
  fr.f0 = f32(f0Raw);
  const limit = 0.45 * sr;
  for (let k = 0; k < MAX_HARMONICS; ++k) {
    const f = (k + 1) * f0Raw;
    if (f >= limit) break;
    fr.live[k] = 1;
    fr.f[k] = f32(f);
  }
  for (let k = 0; k < MAX_HARMONICS; ++k) {
    if (fr.live[k] !== 0) {
      const m = measureOne(seg, sr, fr.f[k], cg);
      fr.a[k] = m.amp;
      fr.ph[k] = m.phase;
    }
  }
  let maxA = 0;
  for (let k = 0; k < MAX_HARMONICS; ++k) if (fr.a[k] > maxA) maxA = fr.a[k];
  fr.maxA = f32(maxA);
  return fr;
}

function refineFrame(raw, prev, seg, sr, hop, cg) {
  const fr = cloneFrame(raw);
  const dev = new Float64Array(MAX_HARMONICS);
  for (let k = 0; k < MAX_HARMONICS; ++k) {
    if (raw.live[k] === 0) continue;
    const d = wrapPi(raw.ph[k] - prev.ph[k] - TWO_PI * raw.f[k] * hop / sr);
    dev[k] = d * sr / (TWO_PI * hop);
  }
  if (raw.maxA > 0.0) {
    const cand = [];
    const lin = Math.pow(10.0, -30.0 / 20.0);
    for (let k = 0; k < 6 && k < MAX_HARMONICS; ++k) {
      if (raw.live[k] === 0) continue;
      if (raw.a[k] <= raw.maxA * lin) continue;
      cand.push({
        ratio: (raw.f[k] + dev[k]) / (k + 1),
        weight: raw.a[k] * raw.a[k],
      });
      if (cand.length >= 8) break;
    }
    if (cand.length >= 2) {
      cand.sort((a, b) => a.ratio - b.ratio);
      let total = 0.0;
      for (let i = 0; i < cand.length; ++i) total += cand[i].weight;
      let f0New = cand[0].ratio;
      if (total > 0.0) {
        let cum = 0.0;
        for (let i = 0; i < cand.length; ++i) {
          cum += cand[i].weight;
          if (cum >= 0.5 * total) {
            f0New = cand[i].ratio;
            break;
          }
        }
      }
      for (let k = 0; k < MAX_HARMONICS; ++k) {
        if (raw.live[k] !== 0) dev[k] = (k + 1) * f0New - raw.f[k];
      }
    }
  }
  const limFactor = Math.pow(2.0, 200.0 / 1200.0) - 1.0;
  for (let k = 0; k < MAX_HARMONICS; ++k) {
    if (raw.live[k] === 0) {
      fr.a[k] = 0;
      fr.ph[k] = 0;
      fr.f[k] = 0;
      continue;
    }
    const lim = raw.f[k] * limFactor;
    const d = clamp(dev[k], -lim, lim);
    const fq = raw.f[k] + d;
    if (fq > 0.0) {
      const m = measureOne(seg, sr, fq, cg);
      fr.a[k] = m.amp;
      fr.ph[k] = m.phase;
      fr.f[k] = f32(fq);
    } else {
      fr.a[k] = 0;
      fr.ph[k] = 0;
      fr.f[k] = 0;
      fr.live[k] = 0;
    }
  }
  let maxA = 0;
  for (let k = 0; k < MAX_HARMONICS; ++k) if (fr.a[k] > maxA) maxA = fr.a[k];
  fr.maxA = f32(maxA);
  return fr;
}

function smoothAmplitude(prev, cur, next) {
  const out = cloneFrame(cur);
  const count = 1.0 + (prev != null ? 1.0 : 0.0) + (next != null ? 1.0 : 0.0);
  for (let k = 0; k < MAX_HARMONICS; ++k) {
    let sum = cur.a[k];
    if (prev != null) sum = f32(sum + prev.a[k]);
    if (next != null) sum = f32(sum + next.a[k]);
    out.a[k] = f32(sum / count);
  }
  let maxA = 0;
  for (let k = 0; k < MAX_HARMONICS; ++k) if (out.a[k] > maxA) maxA = out.a[k];
  out.maxA = f32(maxA);
  return out;
}

function interpolateAmplitude(target, freqs, logAmp, count) {
  if (count <= 0) return 0.0;
  if (target <= freqs[0]) return logAmp[0];
  if (target >= freqs[count - 1]) return logAmp[count - 1];
  let lo = 0, hi = count - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (freqs[mid] <= target) lo = mid;
    else hi = mid;
  }
  const span = freqs[hi] - freqs[lo];
  const t = span > 1.0e-12 ? (target - freqs[lo]) / span : 0.0;
  return logAmp[lo] + (logAmp[hi] - logAmp[lo]) * t;
}

//==============================================================================
// 目標の高さの進み方 (PitchTrajectory.h、midiSynthesis=1 の通常の進め方)

function buildTrajectory(numSamples, sr, f0At, targetHz, strength) {
  const hz = new Float32Array(numSamples);
  const cycles = new Float64Array(numSamples);
  const cosine = new Float64Array(numSamples);
  const sine = new Float64Array(numSamples);
  const initialTarget = targetHz;
  const alpha = -Math.expm1(-1.0 / (Math.max(5.0, 5.0) * 0.001 * sr));
  let current = Math.log(initialTarget);
  let phase = 0.0;
  let previousHz = 0.0;
  const strengthClamped = clamp(strength, 0.0, 1.0);
  for (let i = 0; i < numSamples; ++i) {
    let target = targetHz;
    if (strength < 1.0) {
      const f0 = f0At(i / sr);
      if (f0 > 0.0) {
        target = Math.exp(Math.log(f0) + strengthClamped * Math.log(target / f0));
      }
    }
    current += alpha * (Math.log(target) - current);
    const hzNow = f32(Math.exp(current));
    if (i > 0) phase += 0.5 * (previousHz + hzNow) / sr;
    hz[i] = hzNow;
    cycles[i] = phase;
    const angle = TWO_PI * phase;
    cosine[i] = Math.cos(angle);
    sine[i] = Math.sin(angle);
    previousHz = hzNow;
  }
  return { hz, cycles, cosine, sine };
}

//==============================================================================
// 倍音の合成 (HarmonicEngine.h の synthFrame / renderChannelHarmonic / renderHarmonic)

function synthFrame(fr, sr, hop, n, win, synth, frameStart, out, norm, numSamples, targetHz, trajectory) {
  const limit = 0.45 * sr;
  const fOut = new Float64Array(MAX_HARMONICS);
  const aOut = new Float64Array(MAX_HARMONICS);
  const liveOut = new Uint8Array(MAX_HARMONICS);

  const effRatio = (targetHz > 0.0 && fr.f0 > 0.0) ? targetHz / fr.f0 : 1.0;
  for (let k = 0; k < MAX_HARMONICS; ++k) {
    const f = (k + 1) * targetHz;
    if (f <= 0.0 || f >= limit) continue;
    fOut[k] = f;
    liveOut[k] = 1;
  }
  const amount = 1.0;
  const shiftRatio = 1.0;
  const envelopeIdentity = targetHz <= 0.0 && amount >= 1.0 && Math.abs(effRatio - 1.0) < 1.0e-9;

  if (fr.maxA > 0.0 && amount > 0.0 && !envelopeIdentity) {
    const goodFreq = new Float64Array(MAX_HARMONICS);
    const goodLog = new Float64Array(MAX_HARMONICS);
    let goodCount = 0;
    for (let k = 0; k < MAX_HARMONICS; ++k) {
      if (fr.a[k] <= f32(fr.maxA * 1.0e-4)) continue;
      if (fr.f[k] <= 0.0) continue;
      goodFreq[goodCount] = fr.f[k];
      goodLog[goodCount] = Math.log(Math.max(1.0e-12, fr.a[k]));
      ++goodCount;
    }
    if (goodCount >= 3) {
      const maxLogGain = 1.3862943611198906;
      for (let k = 0; k < MAX_HARMONICS; ++k) {
        if (liveOut[k] === 0) continue;
        const plain = Math.log(Math.max(1.0e-12, fr.a[k]));
        const env = interpolateAmplitude(fOut[k] / shiftRatio, goodFreq, goodLog, goodCount);
        const logOut = clamp(env, plain - maxLogGain, plain + maxLogGain);
        aOut[k] = Math.exp(logOut);
      }
    } else {
      for (let k = 0; k < MAX_HARMONICS; ++k) {
        if (liveOut[k] !== 0) aOut[k] = Math.max(1.0e-12, fr.a[k]);
      }
    }
  } else {
    for (let k = 0; k < MAX_HARMONICS; ++k) {
      if (liveOut[k] !== 0) aOut[k] = fr.a[k];
    }
  }

  if (!synth.haveTheta) {
    for (let k = 0; k < MAX_HARMONICS; ++k) synth.theta[k] = fr.ph[k];
  } else {
    for (let k = 0; k < MAX_HARMONICS; ++k) {
      const previous = synth.prevOutputHz[k];
      const current = fOut[k];
      const halfN = n >> 1;
      const centre = synth.theta[k] + TWO_PI * previous * halfN / sr;
      synth.theta[k] = wrapPi(centre + TWO_PI * 0.5 * (previous + current) * hop / sr
                               - TWO_PI * current * halfN / sr);
    }
  }
  synth.haveTheta = true;
  synth.havePrev = true;
  for (let k = 0; k < MAX_HARMONICS; ++k) {
    synth.prevPh[k] = fr.ph[k];
    synth.prevA[k] = fr.a[k];
    synth.prevOutputHz[k] = fOut[k];
  }

  const outStart = frameStart - (n >> 1);
  if (trajectory != null) {
    if (!synth.haveCurve) {
      const halfN = n >> 1;
      const phaseAtStart = trajectory.cycles[clampInt(frameStart, 0, trajectory.hz.length - 1)];
      for (let k = 0; k < MAX_HARMONICS; ++k) {
        const f = (k + 1) * targetHz;
        const offset = fr.ph[k] + TWO_PI * f * halfN / sr - TWO_PI * (k + 1) * phaseAtStart;
        synth.curveCos[k] = Math.cos(offset);
        synth.curveSin[k] = Math.sin(offset);
      }
      synth.haveCurve = true;
    }
    let last = 0;
    for (let k = 0; k < MAX_HARMONICS; ++k) if (aOut[k] >= 1.0e-6) last = k + 1;
    for (let i = 0; i < n; ++i) {
      const idx = outStart + i;
      if (idx < 0 || idx >= numSamples) continue;
      const c = trajectory.cosine[idx];
      const s = trajectory.sine[idx];
      const baseHz = trajectory.hz[idx];
      const fullBand = Math.trunc(clamp((0.45 * sr - 0.02 * sr) / baseHz - 1.0, 0.0, last));
      let ck = c, sk = s, value = 0.0;
      for (let k = 0; k < last; ++k) {
        let amplitude = aOut[k];
        if (k >= fullBand) {
          const f = (k + 1) * baseHz;
          const t = clamp((0.45 * sr - f) / (0.02 * sr), 0.0, 1.0);
          amplitude *= t * t * (3.0 - 2.0 * t);
        }
        value += amplitude * (ck * synth.curveCos[k] - sk * synth.curveSin[k]);
        const next = ck * c - sk * s;
        sk = sk * c + ck * s;
        ck = next;
      }
      out[idx] = f32(out[idx] + f32(win[i] * value));
      norm[idx] += win[i];
    }
  }
}

function clampInt(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function chooseHarmonicWindow(sr, voicedValues, per) {
  const base = Math.max(256, (cppRound(0.008 * sr) >> 1) * 2);
  if (voicedValues.length === 0) return windowFromMedian(sr, 0.0, base, per);
  const sorted = voicedValues.slice().sort((a, b) => a - b);
  const median = sorted[sorted.length >> 1];
  return windowFromMedian(sr, median, base, per);
}

function windowFromMedian(sr, median, base, per) {
  if (!(median > 0.0)) return base;
  const need = (per || 2.2) * sr / median;
  const extended = cppRound(need / 64.0) * 64;
  return clampInt(Math.max(base, extended), 256, per ? 2048 : 1024);
}

function percentileF0(v, p) {
  if (v.length === 0) return 0.0;
  const sorted = v.slice().sort((a, b) => a - b);
  const pos = clamp(p, 0.0, 1.0) * (sorted.length - 1);
  const i0 = Math.floor(pos);
  const i1 = Math.min(sorted.length - 1, i0 + 1);
  const t = pos - i0;
  return f32(sorted[i0] + (sorted[i1] - sorted[i0]) * t);
}

function fillHarmonicMask(mask, sr, n, f0, widthFrac) {
  const half = n >> 1;
  mask.fill(1.0);
  if (f0 <= 0.0) return;
  const limit = 0.45 * sr;
  const w = Math.max(30.0, widthFrac * f0);
  const df = sr / n;
  for (let m = 1; m <= 8192; ++m) {
    const freq = m * f0;
    if (freq >= limit) break;
    let j0 = Math.floor((freq - 1.5 * w) / df);
    let j1 = Math.ceil((freq + 1.5 * w) / df);
    j0 = Math.max(0, j0);
    j1 = Math.min(half, j1);
    for (let j = j0; j <= j1; ++j) {
      const d = Math.abs(j * df - freq);
      const t = clamp((d - w) / (0.5 * w), 0.0, 1.0);
      const trans = 0.5 - 0.5 * Math.cos(Math.PI * t);
      mask[j] = f32(mask[j] * (d <= w ? 0.0 : trans));
    }
  }
}

function stftMasked(input, numSamples, sr, maskFn) {
  const n = 2048;
  const hop = 512;
  const res = new Float32Array(Math.max(0, numSamples));
  const norm = new Float64Array(Math.max(0, numSamples));
  const win = new Float64Array(n);
  for (let i = 0; i < n; ++i) win[i] = hannCoefficient(i, n);
  const mask = new Float32Array((n >> 1) + 1);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let s0 = 0; s0 < numSamples; s0 += hop) {
    maskFn(s0, mask);
    const start = s0 - (n >> 1);
    for (let i = 0; i < n; ++i) {
      const idx = start + i;
      re[i] = (idx >= 0 && idx < numSamples) ? f32(win[i] * input[idx]) : 0.0;
      im[i] = 0.0;
    }
    fft(re, im, false);
    const half = n >> 1;
    for (let j = 0; j <= half; ++j) {
      const g = mask[j];
      re[j] = f32(re[j] * g);
      im[j] = f32(im[j] * g);
      if (j > 0 && j < half) {
        re[n - j] = f32(re[n - j] * g);
        im[n - j] = f32(im[n - j] * g);
      }
    }
    fft(re, im, true);
    for (let i = 0; i < n; ++i) {
      const idx = start + i;
      if (idx >= 0 && idx < numSamples) {
        res[idx] = f32(res[idx] + f32(re[i] * win[i]));
        norm[idx] += win[i] * win[i];
      }
    }
  }
  for (let i = 0; i < numSamples; ++i) {
    res[i] = norm[i] > 1.0e-9 ? f32(res[i] / norm[i]) : 0.0;
  }
  return res;
}

function makeResidual(input, numSamples, sr, f0At, res) {
  const residual = stftMasked(input, numSamples, sr, (s0, mask) => {
    const f0 = f0At(s0 / sr);
    fillHarmonicMask(mask, sr, 2048, f0, 0.20);
    if (res && f0 > 0) {
      let lo = f0, hi = f0;
      for (let d = -1000; d <= 1000; d += 100) {
        const q = f0At((s0 + d) / sr);
        if (q > 0) {
          lo = Math.min(lo, q);
          hi = Math.max(hi, q);
        }
      }
      const mv = (hi - lo) / f0;
      if (res === 2) {
        mask.fill(0);
      } else {
        for (let j = 0; j < mask.length; ++j) {
          const fr = j * sr / 2048;
          const m = Math.max(1, Math.round(fr / f0));
          const d = Math.abs(fr - m * f0);
          const base = Math.max(30, 0.2 * f0);
          const w = base + m * f0 * mv;
          const t = clamp((d - w) / (0.5 * base), 0, 1);
          mask[j] = Math.min(mask[j], t);
        }
      }
    }
  });
  const w0 = TWO_PI * 700.0 / sr;
  const cw = Math.cos(w0), sw = Math.sin(w0);
  const alpha = sw / (2.0 * 0.7071067811865476);
  const b0 = (1.0 + cw) * 0.5, b1 = -(1.0 + cw), b2 = (1.0 + cw) * 0.5;
  const a0 = 1.0 + alpha, a1 = -2.0 * cw, a2 = 1.0 - alpha;
  let z1 = 0.0, z2 = 0.0;
  for (let i = 0; i < numSamples; ++i) {
    const x = residual[i];
    const y = (b0 / a0) * x + z1;
    z1 = (b1 / a0) * x - (a1 / a0) * y + z2;
    z2 = (b2 / a0) * x - (a2 / a0) * y;
    residual[i] = f32(y);
  }
  return residual;
}

function applySubfundamentalMask(input, numSamples, sr, fLow) {
  const mask = new Float32Array(1025);
  const df = sr / 2048.0;
  for (let j = 0; j <= 1024; ++j) {
    const freq = j * df;
    const t = clamp((freq - 0.47 * fLow) / Math.max(1.0e-9, (0.60 - 0.47) * fLow), 0.0, 1.0);
    mask[j] = f32(t * t * (3.0 - 2.0 * t));
  }
  return stftMasked(input, numSamples, sr, (s0, outMask) => {
    outMask.set(mask);
  });
}

function renderChannelHarmonic(analysis, x, numSamples, sr, strength, noteHz, n, hop, out, trajectory, f0At, sm) {
  const win = new Float64Array(n);
  let cg = 0.0;
  for (let i = 0; i < n; ++i) {
    win[i] = hannCoefficient(i, n);
    cg += win[i];
  }
  cg *= 0.5;

  const seg = new Float64Array(n);
  const norm = new Float64Array(numSamples);
  const synth = {
    theta: new Float64Array(MAX_HARMONICS),
    prevPh: new Float32Array(MAX_HARMONICS),
    prevA: new Float32Array(MAX_HARMONICS),
    prevOutputHz: new Float64Array(MAX_HARMONICS),
    haveTheta: false,
    havePrev: false,
    curveCos: new Float64Array(MAX_HARMONICS),
    curveSin: new Float64Array(MAX_HARMONICS),
    haveCurve: false,
  };
  const ring = [];
  const all = [];
  const ringIndex = [];
  let prevRaw = null;
  let hasPrevRaw = false;
  let smoothedRatio = 1.0;
  let smoothedTargetHz = 0.0;

  const renderFrame = (f, start) => {
    if (!f.voiced) {
      synth.haveTheta = false;
      synth.havePrev = false;
      synth.haveCurve = false;
      return;
    }
    const midiHz = noteHz;
    let targetHz = 0.0;
    if (midiHz > 0.0 && f.f0 > 0.0) {
      const correction = Math.log2(midiHz / f.f0) * clamp(strength, 0.0, 1.0);
      targetHz = strength >= 1.0 ? midiHz : f.f0 * Math.pow(2.0, correction);
    }
    const tauMs = targetHz > 0.0 ? Math.max(5.0, 5.0) : 5.0;
    const dt = hop / sr;
    const alpha = 1.0 - Math.exp(-dt / (tauMs * 0.001));
    const a = clamp(alpha, 0.0, 1.0);
    smoothedRatio += (1.0 - smoothedRatio) * a;
    if (targetHz > 0.0) {
      if (smoothedTargetHz <= 0.0) smoothedTargetHz = targetHz;
      else {
        smoothedTargetHz = Math.exp(Math.log(smoothedTargetHz)
          + (Math.log(targetHz) - Math.log(smoothedTargetHz)) * a);
      }
    } else {
      smoothedTargetHz = 0.0;
    }
    const curveHz = trajectory.hz[clampInt(start, 0, trajectory.hz.length - 1)];
    synthFrame(f, sr, hop, n, win, synth, start, out, norm, numSamples, curveHz, trajectory);
  };

  const frames = numSamples > 0 ? Math.ceil(numSamples / hop) : 0;
  for (let i = 0; i < frames; ++i) {
    const s0 = i * hop;
    const f0 = f0At(s0 / sr);
    fillSegment(x, numSamples, s0 - (n >> 1), win, seg);
    const raw = makeRawFrame(seg, sr, f0, cg);
    let refined;
    if (i > 0 && hasPrevRaw && raw.voiced && prevRaw.voiced) {
      refined = refineFrame(raw, prevRaw, seg, sr, hop, cg);
    } else {
      refined = raw;
    }
    prevRaw = raw;
    hasPrevRaw = true;
    if (sm) {
      all.push(refined);
      continue;
    }
    ring.push(refined);
    ringIndex.push(i);
    if (ring.length === 2 && i === 1) {
      renderFrame(smoothAmplitude(null, ring[0], ring[1]), ringIndex[0] * hop);
    } else if (ring.length >= 3) {
      renderFrame(smoothAmplitude(ring[0], ring[1], ring[2]), ringIndex[1] * hop);
      ring.shift();
      ringIndex.shift();
    }
  }
  if (sm) {
    const r = sm;
    for (let i = 0; i < all.length; ++i) {
      const c = all[i];
      if (!c.voiced) {
        renderFrame(c, i * hop);
        continue;
      }
      const o = cloneFrame(c);
      const acc = new Float64Array(MAX_HARMONICS);
      let W = 0;
      for (const d of [-1, 1]) {
        for (let q = d < 0 ? 0 : 1; q <= r; ++q) {
          const z = all[i + d * q];
          if (!z || !z.voiced || Math.abs(Math.log2(z.f0 / c.f0)) > 0.15) break;
          const h = r + 1 - q;
          W += h;
          for (let k = 0; k < MAX_HARMONICS; ++k) acc[k] += h * z.a[k];
        }
      }
      let m = 0;
      for (let k = 0; k < MAX_HARMONICS; ++k) {
        o.a[k] = acc[k] / W;
        if (o.a[k] > m) m = o.a[k];
      }
      o.maxA = m;
      renderFrame(o, i * hop);
    }
  }
  if (ring.length > 0) {
    const last = ring.length - 1;
    renderFrame(smoothAmplitude(last >= 1 ? ring[last - 1] : null, ring[last], null),
      ringIndex[last] * hop);
  }
  for (let i = 0; i < numSamples; ++i) {
    out[i] = norm[i] > 1.0e-9 ? f32(out[i] / norm[i]) : 0.0;
  }
}

//==============================================================================
// 高さの直し (shiftOctave)

// analysis の f0 を [start, end] 秒 (声のフレームのみ) で ±1 オクターブ動かす。
// 返り値は新しい analysis (元の analysis は変えない)。
function shiftOctave(analysis, start, end, octaves) {
  const a = ensureAnalysisShape(analysis);
  const dir = octaves < 0 ? -1 : 1;
  const times = Array.from(a.times || []);
  const f0 = Array.from(a.f0 || []);
  const previous = a.manualOctave && a.manualOctave.length === f0.length
    ? a.manualOctave
    : null;
  const manualOctave = new Uint8Array(f0.length);
  if (previous) manualOctave.set(previous);
  const out = {
    ...a,
    times,
    f0,
    manualOctave,
  };
  if (!a.times || !a.f0 || a.times.length === 0) return out;
  const t0 = Math.min(start, end);
  const t1 = Math.max(start, end);
  for (let i = 0; i < f0.length; ++i) {
    const t = times[i];
    if (t >= t0 - 1.0e-9 && t <= t1 + 1.0e-9 && f0[i] > 0.0) {
      f0[i] = f32(f0[i] * (dir > 0 ? 2.0 : 0.5));
      manualOctave[i] = 1;
    }
  }
  return out;
}

//==============================================================================
// 自信の低い所 (既定は切)

function computeUncertainDryWeight(analysis, f0At, sr, numSamples, options) {
  const weight = new Float32Array(numSamples);
  if (!analysis.times || !analysis.f0 || analysis.times.length === 0) return weight;
  const times = analysis.times;
  const f0 = analysis.f0;
  const frames = f0.length;
  const windowSeconds = options.uncertainWindowSeconds != null ? options.uncertainWindowSeconds : 0.2;
  const centsThreshold = options.uncertainCents != null ? options.uncertainCents : 700.0;
  const fadeSeconds = options.uncertainFadeSeconds != null ? options.uncertainFadeSeconds : 0.010;
  const flagged = [];

  // 有声フレームの ±windowSeconds の中央値から centsThreshold を超えて離れたら印。
  // (YIN の谷の深さ cm は、読み違えでも小さいことがあり単独では使わない)
  for (let i = 0; i < frames; ++i) {
    if (!(f0[i] > 0)) continue;
    const around = [];
    for (let j = 0; j < frames; ++j) {
      if (f0[j] > 0 && Math.abs(times[j] - times[i]) <= windowSeconds + 1.0e-9) {
        around.push(f0[j]);
      }
    }
    around.sort((x, y) => x - y);
    const n = around.length;
    const med = n % 2 === 1 ? around[n >> 1] : 0.5 * (around[(n >> 1) - 1] + around[n >> 1]);
    const cents = 1200.0 * Math.log2(f0[i] / med);
    if (Math.abs(cents) > centsThreshold) flagged.push(times[i]);
  }
  if (flagged.length === 0) return weight;

  // フレーム 1 つ分の長さ (5ms) を中心に持つ区間をまとめる。
  const halfFrame = 0.0025;
  const intervals = [];
  for (const t of flagged) {
    const a = Math.max(0, Math.floor((t - halfFrame) * sr));
    const b = Math.min(numSamples, Math.ceil((t + halfFrame) * sr));
    if (b <= a) continue;
    if (intervals.length > 0 && a <= intervals[intervals.length - 1][1]) {
      intervals[intervals.length - 1][1] = Math.max(intervals[intervals.length - 1][1], b);
    } else {
      intervals.push([a, b]);
    }
  }
  const fade = Math.max(1, Math.round(fadeSeconds * sr));
  for (const [a, b] of intervals) {
    // 区間の外側へ fade サンプルかけて 0→1、内側は 1、終わりは 1→0。
    for (let i = Math.max(0, a - fade); i < Math.min(numSamples, a); ++i) {
      const t = (i - (a - fade)) / fade;
      const g = 0.5 - 0.5 * Math.cos(Math.PI * clamp(t, 0, 1));
      if (g > weight[i]) weight[i] = f32(g);
    }
    for (let i = a; i < Math.min(numSamples, b); ++i) weight[i] = 1.0;
    for (let i = b; i < Math.min(numSamples, b + fade); ++i) {
      const t = (i - b) / fade;
      const g = 0.5 + 0.5 * Math.cos(Math.PI * clamp(t, 0, 1));
      if (g > weight[i]) weight[i] = f32(g);
    }
  }
  return weight;
}

//==============================================================================
// 平らにする本体

function flatten(samples, sampleRate, analysisInput, options = {}) {
  const numSamples = samples ? samples.length : 0;
  const sr = (Number.isFinite(sampleRate) && sampleRate > 0) ? sampleRate : 48000.0;
  const note = options.note != null ? Number(options.note) : 0;
  const strengthRaw = options.strength != null ? Number(options.strength) : 1.0;
  const strength = clamp(Number.isFinite(strengthRaw) ? strengthRaw : 0.0, 0.0, 1.0);
  const keepUncertain = options.keepUncertain === true;
  const gainOption = options.gain;
  const resOption = options.res;
  const perOption = options.per;
  const smOption = options.sm;

  const dry = new Float32Array(numSamples);
  for (let i = 0; i < numSamples; ++i) dry[i] = f32(samples[i]);

  // 原音保証 (renderWithEngine): strength=0 や目標なしは乾音をそのまま返す。
  if (numSamples <= 0) {
    return { samples: dry, gain: 1.0, reductionDb: 0.0, peak: 0.0 };
  }
  const analysis = ensureAnalysisShape(analysisInput, samples, sr);
  if (strength <= 0.0 || !(note >= 0) || !(Number.isFinite(note)) || !analysis.valid) {
    // 強さ 0% と目標なしは、元の音をサンプル単位でそのまま返す (原音保証)。
    let peak = 0.0;
    for (let i = 0; i < numSamples; ++i) peak = Math.max(peak, Math.abs(dry[i]));
    return { samples: dry, gain: 1.0, reductionDb: 0.0, peak };
  }

  const f0At = makeF0At(analysis);
  const noteHz = 440.0 * Math.pow(2.0, (note - 69.0) / 12.0);

  // 有声 f0 の一覧 (chooseHarmonicWindow, percentileF0, サブ基本波マスク用)
  const voiced = [];
  for (let i = 0; i < analysis.f0.length; ++i) {
    const f = f32(analysis.f0[i]);
    if (f > 0.0) voiced.push(f);
  }
  const n = chooseHarmonicWindow(sr, voiced, perOption);
  const hop = Math.max(16, cppRound(sr * 0.001));
  const trajectory = buildTrajectory(numSamples, sr, f0At, noteHz, strength);

  const harmonic = new Float32Array(numSamples);
  renderChannelHarmonic(analysis, dry, numSamples, sr, strength, noteHz, n, hop,
    harmonic, trajectory, f0At, smOption);

  // サブハーモニック対策 (元の最低倍音より下を落とす)
  if (voiced.length > 0) {
    const baseP05 = percentileF0(voiced, 0.05);
    let fLow = baseP05;
    fLow = Math.min(fLow, noteHz);
    if (fLow > 20.0) {
      const masked = applySubfundamentalMask(harmonic, numSamples, sr, fLow);
      harmonic.set(masked);
    }
  }

  // 残差 (息・子音) の音量。下げ方向では最大 -6 dB (0.5)。
  const residualGain = new Float32Array(numSamples);
  residualGain.fill(1.0);
  {
    const controlHop = Math.max(1, cppRound(0.005 * sr));
    const alpha = 1.0 - Math.exp(-controlHop / (0.020 * sr));
    const shiftAlpha = 1.0 - Math.exp(-controlHop / (0.100 * sr));
    let gain = 1.0;
    let smoothedShift = 0.0;
    for (let pos = 0; pos < numSamples; pos += controlHop) {
      const target = noteHz;
      const f0 = f0At(pos / sr);
      let wanted = 1.0;
      if (target > 0.0 && f0 > 0.0) {
        const semitones = 12.0 * Math.log2(target / f0);
        smoothedShift = f32(smoothedShift + f32((semitones - smoothedShift) * shiftAlpha));
        if (smoothedShift < -2.5) wanted = 0.5;
      } else {
        smoothedShift = f32(smoothedShift + f32((0.0 - smoothedShift) * shiftAlpha));
      }
      gain = f32(gain + f32((wanted - gain) * clamp(alpha, 0.0, 1.0)));
      const end = Math.min(numSamples, pos + controlHop);
      for (let i = pos; i < end; ++i) residualGain[i] = gain;
    }
  }

  const residual = makeResidual(dry, numSamples, sr, f0At, resOption);
  // wet = harmonic + residual * residualGain, mix=1, outputDb=0, delta=false
  const wet = new Float32Array(numSamples);
  for (let i = 0; i < numSamples; ++i) {
    const w = f32(harmonic[i] + f32(residual[i] * residualGain[i]));
    wet[i] = f32(dry[i] + f32(w - dry[i]));
  }

  // 出力の安全ガード (元の HarmonicEngine と同じ 0.98 の block ごとの低減)
  let peak = 0.0;
  for (let i = 0; i < numSamples; ++i) peak = Math.max(peak, Math.abs(wet[i]));
  if (gainOption && peak > 0.98) {
    const g = 0.98 / peak;
    for (let i = 0; i < numSamples; ++i) wet[i] *= g;
  } else if (peak > 0.98) {
    const block = 64;
    const releaseCoef = 1.0 - Math.exp(-block / (0.050 * sr));
    let gain = 1.0;
    for (let start = 0; start < numSamples; start += block) {
      const len = Math.min(block, numSamples - start);
      let local = 0.0;
      for (let i = start; i < start + len; ++i) local = Math.max(local, Math.abs(wet[i]));
      const need = local > 0.98 ? 0.98 / local : 1.0;
      if (need < gain) gain = f32(need);
      else gain = f32(gain + f32((need - gain) * f32(clamp(releaseCoef, 0.0, 1.0))));
      if (gain < 1.0) {
        for (let i = start; i < start + len; ++i) wet[i] = f32(wet[i] * gain);
      }
    }
  }

  // 自信の低い所を元の音のまま通す (既定は切)
  let out = wet;
  if (keepUncertain) {
    const dryWeight = computeUncertainDryWeight(analysis, f0At, sr, numSamples, options);
    const mixed = new Float32Array(numSamples);
    for (let i = 0; i < numSamples; ++i) {
      const w = dryWeight[i];
      mixed[i] = w > 0.0 ? f32(dry[i] * w + wet[i] * (1.0 - w)) : wet[i];
    }
    out = mixed;
  }

  // 1.0 を超える時だけ全体を下げる。
  let finalPeak = 0.0;
  for (let i = 0; i < numSamples; ++i) {
    const v = out[i];
    if (Number.isFinite(v)) {
      const a = Math.abs(v);
      if (a > finalPeak) finalPeak = a;
    }
  }
  let globalGain = 1.0;
  if (finalPeak > 1.0) {
    globalGain = 1.0 / finalPeak;
    for (let i = 0; i < numSamples; ++i) out[i] = f32(out[i] * globalGain);
  }
  // NaN を残さない (無音・雑音・短い音でも例外にしない)
  for (let i = 0; i < numSamples; ++i) {
    if (!Number.isFinite(out[i])) out[i] = 0.0;
  }
  return {
    samples: out,
    gain: globalGain,
    reductionDb: globalGain < 1.0 ? -20.0 * Math.log10(globalGain) : 0.0,
    peak: finalPeak,
  };
}

export {
  ensureAnalysisShape,
  flatten,
  shiftOctave,
};
