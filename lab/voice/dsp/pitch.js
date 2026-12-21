// SPDX-License-Identifier: AGPL-3.0-only
// 元のファイル: plugins/shared/NamaPitchAnalysis.h
// 元の commit: 603cb5395bc763e01f1399c09bc5a924adb9ba1b (603cb53)
// 元のファイル: plugins/nama-sampler/PitchFlatten.h
// 元の commit: 603cb5395bc763e01f1399c09bc5a924adb9ba1b (603cb53)
//
// Nama Tune の音程解析 (analyze) と、FLATTEN の解析 (analyzeFlatten) を
// JavaScript へ移したもの。しきい値・窓の長さ・処理の順番は変えていない。
// ブラウザ (Web Worker を含む) と Node の両方で動く。外部への依存は無い。
// ラボ用の #if defined(NAMA_TUNE_..._LAB) の中は移していない。
//
// 追加した診断 (高さの計算には使わない):
//   analysis.cm          YIN の選んだ谷の深さ (0〜1、小さいほど深い)
//   analysis.corrected   読み違いの補正が掛かったフレームか
//                        (追跡・ケプストラム確認・低 f0 ガード・短い低 f0 の
//                         除去・補完層のどれかが f0 を変えた)
//   analysis.corrections 段ごとの印。tracked / cepstral / guard / smoothed /
//                        shortLow / complement / held

const TWO_PI = 2.0 * Math.PI;

function f32(x) {
  return Math.fround(x);
}

function cppRound(x) {
  // C++ の std::round / std::lround: 0 から遠い方へ丸める。
  return x >= 0 ? Math.floor(x + 0.5) : Math.ceil(x - 0.5);
}

function clampInt(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function nextPow2(v) {
  let p = 1;
  while (p < v) p <<= 1;
  return p;
}

//==============================================================================
// FFT (NamaPitchAnalysis.h の fft と同じ反復 Cooley-Tukey、同じ複素乗算の順)

const fftPlans = new Map();

function getFftPlan(n, inverse) {
  const key = n + (inverse ? ':i' : ':f');
  let plan = fftPlans.get(key);
  if (plan) return plan;
  const bitrev = new Uint32Array(n);
  for (let i = 1, j = 0; i < n; ++i) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    bitrev[i] = j;
  }
  const stages = [];
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const ang = f32(f32(TWO_PI / len) * (inverse ? 1 : -1));
    const wlenRe = f32(Math.cos(ang));
    const wlenIm = f32(Math.sin(ang));
    const wr = new Float64Array(half);
    const wi = new Float64Array(half);
    let wRe = 1.0, wIm = 0.0;
    for (let j = 0; j < half; ++j) {
      wr[j] = wRe;
      wi[j] = wIm;
      // std::complex<float> の operator*= と同じく、積と差を float で丸める。
      const nRe = f32(f32(wRe * wlenRe) - f32(wIm * wlenIm));
      const nIm = f32(f32(wRe * wlenIm) + f32(wIm * wlenRe));
      wRe = nRe;
      wIm = nIm;
    }
    stages.push({ len, half, wr, wi });
  }
  plan = { bitrev, stages };
  fftPlans.set(key, plan);
  return plan;
}

function fft(re, im, inverse) {
  const n = re.length;
  const plan = getFftPlan(n, inverse);
  const bitrev = plan.bitrev;
  for (let i = 1; i < n; ++i) {
    const j = bitrev[i];
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  const stages = plan.stages;
  for (let s = 0; s < stages.length; ++s) {
    const { len, half, wr, wi } = stages[s];
    for (let i = 0; i < n; i += len) {
      for (let j = 0; j < half; ++j) {
        const a = i + j;
        const b = a + half;
        const wRe = wr[j], wIm = wi[j];
        const br = re[b], bi = im[b];
        const vRe = f32(f32(br * wRe) - f32(bi * wIm));
        const vIm = f32(f32(br * wIm) + f32(bi * wRe));
        const ur = re[a], ui = im[a];
        re[a] = f32(ur + vRe);
        im[a] = f32(ui + vIm);
        re[b] = f32(ur - vRe);
        im[b] = f32(ui - vIm);
      }
    }
  }
  if (inverse) {
    const nf = f32(n);
    for (let i = 0; i < n; ++i) {
      re[i] = f32(re[i] / nf);
      im[i] = f32(im[i] / nf);
    }
  }
}

//==============================================================================
// YIN 1 フレーム

let yinN = 0;
let yinTauCap = -1;
let yinRe = null, yinIm = null, yinD = null, yinCm = null, yinCs = null;

function yinFrame(x, offset, win, sr, tauMin, tauMax, thresh) {
  const fftN = nextPow2(win * 2);
  if (yinN !== fftN || yinTauCap < tauMax || !yinRe) {
    if (yinN !== fftN || !yinRe) {
      yinN = fftN;
      yinRe = new Float64Array(fftN);
      yinIm = new Float64Array(fftN);
      yinCs = new Float64Array(win + 1);
    }
    yinTauCap = Math.max(tauMax, yinTauCap);
    yinD = new Float64Array(yinTauCap + 1);
    yinCm = new Float64Array(yinTauCap + 1);
  }
  const re = yinRe, im = yinIm;
  re.fill(0);
  im.fill(0);
  for (let i = 0; i < win; ++i) re[i] = x[offset + i];

  fft(re, im, false);
  for (let i = 0; i < fftN; ++i) {
    re[i] = f32(f32(re[i] * re[i]) + f32(im[i] * im[i]));
    im[i] = 0;
  }
  fft(re, im, true);

  const d = yinD;
  const cm = yinCm;
  const cs = yinCs;
  let csum = 0.0;
  cs[0] = 0.0;
  for (let i = 0; i < win; ++i) {
    const v = x[offset + i];
    csum += v * v;
    cs[i + 1] = csum;
  }
  for (let tau = 0; tau <= tauMax; ++tau) {
    d[tau] = 0.0;
    cm[tau] = 1.0;
  }
  for (let tau = 1; tau <= tauMax; ++tau) {
    const ac = re[tau];
    d[tau] = Math.max(0.0, cs[win - tau] + (cs[win] - cs[tau]) - 2.0 * ac);
  }

  let run = 0.0;
  for (let tau = 1; tau <= tauMax; ++tau) {
    run += d[tau];
    cm[tau] = run > 1.0e-12 ? d[tau] * tau / run : 1.0;
  }

  let best = -1;
  for (let tau = tauMin; tau <= tauMax; ++tau) {
    if (cm[tau] < thresh) {
      best = tau;
      while (best + 1 <= tauMax && cm[best + 1] < cm[best]) ++best;
      break;
    }
  }
  if (best < 0) {
    best = tauMin;
    for (let tau = tauMin + 1; tau <= tauMax; ++tau) {
      if (cm[tau] < cm[best]) best = tau;
    }
  }

  const y1 = cm[best];
  const y0 = best > 1 ? cm[best - 1] : y1;
  const y2 = best + 1 <= tauMax ? cm[best + 1] : y1;
  const den = y0 - 2.0 * y1 + y2;
  const delta = Math.abs(den) > 1.0e-12 ? 0.5 * (y0 - y2) / den : 0.0;
  if (y1 >= 0.60) return { f0: 0.0, cm: y1 };
  return { f0: f32(sr / (best + delta)), cm: y1 };
}

//==============================================================================
// オクターブ・サブハーモニックの追跡

function harmonicRelation(ratio) {
  const options = [2.0, 3.0, 4.0, 0.5, 1.0 / 3.0, 0.25];
  for (const option of options) {
    if (Math.abs(ratio / option - 1.0) < 0.08) return true;
  }
  return false;
}

function trackYinF0(f0, rms) {
  const start = [];
  for (let i = 0; i < f0.length && i < 40; ++i) {
    if (f0[i] > 0.0) start.push(f0[i]);
  }
  start.sort((a, b) => a - b);
  let stable = start.length === 0 ? 0.0 : start[start.length >> 1];
  let far = 0;

  for (let i = 0; i < f0.length; ++i) {
    const v = f0[i];
    if (v <= 0.0 || rms[i] < 0.001) {
      f0[i] = 0.0;
      continue;
    }
    if (stable <= 0.0) {
      stable = v;
      continue;
    }
    const ratio = v / stable;
    const semitones = 12.0 * Math.log2(ratio);
    if (Math.abs(semitones) <= 3.0) {
      stable = v;
      far = 0;
      continue;
    }
    if (harmonicRelation(ratio)) {
      f0[i] = stable;
      far = 0;
      continue;
    }
    if (++far >= 8) {
      stable = v;
      far = 0;
    } else {
      f0[i] = stable;
    }
  }
}

//==============================================================================
// ケプストラムによるサブハーモニックの確認

const bhWindow = (() => {
  const n = 4096;
  const w = new Float64Array(n);
  const denom = Math.max(1, n - 1);
  for (let i = 0; i < n; ++i) {
    const p = TWO_PI * i / denom;
    w[i] = f32(0.35875 - 0.48829 * Math.cos(p) + 0.14128 * Math.cos(2.0 * p)
               - 0.01168 * Math.cos(3.0 * p));
  }
  return w;
})();

function spectralBandPower(mag, nfft, sr, f, wantProminence) {
  if (f < 25.0 || f > sr * 0.45) return { power: 0.0, prominence: 0.0 };
  const binw = sr / nfft;
  const centre = cppRound(f / binw);
  if (centre < 1 || centre >= nfft / 2) return { power: 0.0, prominence: 0.0 };
  const half = Math.max(2, Math.ceil(Math.max(1.5 * binw, 0.003 * f) / binw));
  const wide = Math.max(half + 1, Math.ceil(Math.max(50.0, 0.08 * f) / binw));

  let peak = 0.0;
  const k0 = Math.max(0, centre - half);
  const k1 = Math.min(nfft / 2, centre + half);
  for (let k = k0; k <= k1; ++k) {
    const p = f32(mag[k] * mag[k]);
    if (p > peak) peak = p;
  }
  if (!wantProminence) return { power: peak, prominence: 0.0 };

  let nlocal = 0;
  const local = spectralLocalScratch;
  const l0 = Math.max(0, centre - wide);
  const l1 = Math.min(nfft / 2, centre + wide);
  for (let k = l0; k <= l1 && nlocal < 512; ++k) local[nlocal++] = f32(mag[k] * mag[k]);
  if (nlocal === 0) return { power: peak, prominence: 0.0 };
  const mid = nlocal >> 1;
  // std::nth_element の結果と同じ値 (nlocal/2 番目に小さい値)
  const values = local.subarray(0, nlocal);
  values.sort((a, b) => a - b);
  const floorPower = Math.max(1.0e-30, local[mid]);
  const prom = f32(f32(10.0 * Math.log10(Math.max(1.0e-30, peak) / floorPower)));
  return { power: peak, prominence: prom };
}
const spectralLocalScratch = new Float64Array(512);

function cepstralSubharmonicConfirmed(mag, nfft, sr, f, divisor) {
  let globalPeak = 0.0;
  let peakBin = 0;
  const lastBin = Math.min(nfft >> 1, Math.trunc(nfft * 0.45));
  for (let k = 1; k <= lastBin; ++k) {
    const power = f32(mag[k] * mag[k]);
    if (power > globalPeak) {
      globalPeak = power;
      peakBin = k;
    }
  }
  if (globalPeak <= 1.0e-20) return false;

  let peakFrequency = peakBin * sr / nfft;
  if (peakBin > 1 && peakBin + 1 < lastBin) {
    const a = Math.log(mag[peakBin - 1] + 1.0e-12);
    const b = Math.log(mag[peakBin] + 1.0e-12);
    const c = Math.log(mag[peakBin + 1] + 1.0e-12);
    const den = a - 2.0 * b + c;
    const offset = Math.abs(den) > 1.0e-12 ? 0.5 * (a - c) / den : 0.0;
    peakFrequency = (peakBin + offset) * sr / nfft;
  }

  const lower = f32(f / divisor);
  if (lower <= 0.0) return false;
  const peakRatio = peakFrequency / lower;
  const isPeak = Math.abs(peakRatio - 1.0) < 0.05;
  const isSubharmonic = Math.abs(peakRatio - 2.0) < 0.08
                     || Math.abs(peakRatio - 3.0) < 0.08
                     || Math.abs(peakRatio - 4.0) < 0.08;
  if (!isPeak && !isSubharmonic) return false;

  const fundamentalThreshold = globalPeak * 0.000316;
  const harmonicThreshold = globalPeak * 0.000631;
  const strongestThreshold = globalPeak * 0.001585;

  const fund = spectralBandPower(mag, nfft, sr, lower, true);
  if (fund.power <= fundamentalThreshold || fund.prominence <= 7.0) return false;

  let count = 0;
  let strongest = 0.0;
  for (let k = 1; k < 120; ++k) {
    if (k % divisor === 0) continue;
    const fk = lower * k;
    if (fk > sr * 0.45) break;
    const power = spectralBandPower(mag, nfft, sr, fk, false).power;
    if (power <= harmonicThreshold) continue;
    const prominence = spectralBandPower(mag, nfft, sr, fk, true).prominence;
    if (prominence > 7.0) {
      ++count;
      if (power > strongest) strongest = power;
    }
  }
  return count >= 3 && strongest > strongestThreshold;
}

let cepRe = null, cepIm = null, cepMag = null, cepLog = null;
function ensureCep() {
  if (cepRe) return;
  cepRe = new Float64Array(4096);
  cepIm = new Float64Array(4096);
  cepMag = new Float64Array(2049);
  cepLog = new Float64Array(2049);
}

function cepstralSubharmonic(signal, numSamples, centre, sr, tauMin, tauMax, f0) {
  if (f0 <= 0.0 || numSamples <= 0) return f0;
  ensureCep();
  const nwin = 4096, nfft = 4096;
  const start = centre - (nwin >> 1);
  const re = cepRe, im = cepIm, mag = cepMag, logmag = cepLog;

  for (let i = 0; i < nfft; ++i) {
    const index = start + i;
    const v = (index >= 0 && index < numSamples) ? signal[index] : 0.0;
    re[i] = f32(v * bhWindow[i]);
    im[i] = 0.0;
  }
  fft(re, im, false);
  let mean = 0.0;
  const halfN = nfft >> 1;
  for (let k = 0; k <= halfN; ++k) {
    const m = f32(Math.hypot(re[k], im[k]));
    mag[k] = m;
    const lm = f32(Math.log(f32(m + f32(1.0e-9))));
    logmag[k] = lm;
    mean += lm;
  }
  mean /= (halfN + 1);
  for (let k = 0; k <= halfN; ++k) logmag[k] = f32(logmag[k] - f32(mean));

  for (let k = 0; k < nfft; ++k) {
    const source = k <= halfN ? k : nfft - k;
    re[k] = logmag[source];
    im[k] = 0.0;
  }
  fft(re, im, true);

  const qMin = Math.max(2, tauMin);
  const qMax = Math.min(tauMax, (nfft >> 1) - 2);
  if (qMax <= qMin) return f0;

  const cepstralPeak = (frequency) => {
    if (frequency <= 0.0) return -1.0e9;
    const q = cppRound(sr / frequency);
    let peak = -1.0e9;
    const a = Math.max(qMin, q - 2);
    const b = Math.min(qMax, q + 2);
    for (let i = a; i <= b; ++i) if (re[i] > peak) peak = re[i];
    return peak;
  };

  let top = -1.0e9;
  for (let q = qMin; q <= qMax; ++q) if (re[q] > top) top = re[q];
  if (top <= 0.0) return f0;

  const atF = cepstralPeak(f0);
  for (let divisor = 2; divisor <= 4; ++divisor) {
    const lower = f0 / divisor;
    if (lower < sr / tauMax || lower > sr / tauMin) continue;
    const atLower = cepstralPeak(lower);
    if (atLower > 1.6 * atF && atLower > 0.4 * top
        && cepstralSubharmonicConfirmed(mag, nfft, sr, f0, divisor)) {
      return f32(lower);
    }
  }
  return f0;
}

//==============================================================================
// 低すぎる f0 のガード

function strongestPeakNear(mag, nfft, sr, fLow, fHigh) {
  const binw = sr / nfft;
  const lo = Math.max(1, Math.ceil(fLow / binw));
  const hi = Math.min((nfft >> 1) - 1, Math.floor(fHigh / binw));
  if (hi <= lo) return 0.0;

  let best = lo;
  let bestPower = 0.0;
  for (let k = lo; k <= hi; ++k) {
    const power = f32(mag[k] * mag[k]);
    if (power > bestPower) {
      bestPower = power;
      best = k;
    }
  }
  if (bestPower <= 1.0e-20) return 0.0;

  let frequency = best * binw;
  if (best > 1 && best + 1 < nfft / 2) {
    const a = Math.log(mag[best - 1] + 1.0e-12);
    const b = Math.log(mag[best] + 1.0e-12);
    const c = Math.log(mag[best + 1] + 1.0e-12);
    const den = a - 2.0 * b + c;
    const offset = Math.abs(den) > 1.0e-12 ? 0.5 * (a - c) / den : 0.0;
    frequency = (best + offset) * binw;
  }
  return frequency;
}

let guardRe = null, guardIm = null, guardMag = null;
function ensureGuard() {
  if (guardRe) return;
  guardRe = new Float64Array(4096);
  guardIm = new Float64Array(4096);
  guardMag = new Float64Array(2049);
}

function cepstralLowF0Guard(signal, numSamples, centre, sr, f0, fmax) {
  if (f0 <= 0.0 || numSamples <= 0 || f0 >= fmax * 0.9) return f0;
  ensureGuard();
  const nwin = 4096, nfft = 4096;
  const start = centre - (nwin >> 1);
  const re = guardRe, im = guardIm, mag = guardMag;
  mag.fill(0);

  for (let i = 0; i < nfft; ++i) {
    const index = start + i;
    const v = (index >= 0 && index < numSamples) ? signal[index] : 0.0;
    re[i] = f32(v * bhWindow[i]);
    im[i] = 0.0;
  }
  fft(re, im, false);
  let globalPeak = 0.0;
  const lastBin = Math.min(nfft >> 1, Math.trunc(nfft * 0.45));
  for (let k = 1; k <= lastBin; ++k) {
    const m = f32(Math.hypot(re[k], im[k]));
    mag[k] = m;
    if (f32(m * m) > globalPeak) globalPeak = f32(m * m);
  }
  if (globalPeak <= 1.0e-20) return f0;

  const cur = spectralBandPower(mag, nfft, sr, f0, true);
  const currentPower = cur.power;
  const currentProm = cur.prominence;
  if (currentPower > globalPeak * 0.01 && currentProm > 6.0) return f0;

  for (let multiple = 2; multiple <= 4; ++multiple) {
    const target = f0 * multiple;
    if (target > fmax * 1.02) continue;
    const low = Math.max(25.0, target * 0.90);
    const high = Math.min(fmax, target * 1.10);
    if (high <= low) continue;
    const candidate = strongestPeakNear(mag, nfft, sr, low, high);
    if (candidate <= f0 * 1.4) continue;
    const ratio = candidate / f0;
    const nearest = cppRound(ratio);
    if (nearest < 2.0 || nearest > 4.0 || Math.abs(ratio / nearest - 1.0) > 0.08) continue;

    const cand = spectralBandPower(mag, nfft, sr, candidate, true);
    const candidatePower = cand.power;
    const candidateProm = cand.prominence;
    if (candidatePower <= globalPeak * 0.000316 || candidateProm <= 7.0) continue;
    if (candidatePower <= currentPower * 2.0 && currentPower > globalPeak * 0.001) continue;

    let newHarmonics = 0;
    let strongest = 0.0;
    for (let k = 1; k <= 10; ++k) {
      const fk = candidate * k;
      if (fk > sr * 0.45) break;
      const r2 = fk / f0;
      if (Math.abs(r2 - cppRound(r2)) < 0.06) continue;
      const h = spectralBandPower(mag, nfft, sr, fk, true);
      if (h.power > globalPeak * 0.000631 && h.prominence > 7.0) {
        ++newHarmonics;
        if (h.power > strongest) strongest = h.power;
      }
    }
    if (newHarmonics >= 2 && strongest > globalPeak * 0.001585) return f32(candidate);
  }
  return f0;
}

//==============================================================================
// 補完層 (complementAnalysis)

let compFftN = 0;
let compRe = null, compIm = null, compMagDb = null, compWinHann = null;

function ensureComplement(win, fftN, bins) {
  if (compFftN === fftN && compWinHann && compWinHann.length === win) return;
  compFftN = fftN;
  compRe = new Float64Array(fftN);
  compIm = new Float64Array(fftN);
  compMagDb = new Float64Array(bins);
  compWinHann = new Float64Array(win);
  for (let i = 0; i < win; ++i) {
    const denom = Math.max(1, win - 1);
    compWinHann[i] = 0.5 - 0.5 * Math.cos(TWO_PI * i / denom);
  }
}

function complementAnalysis(x, numSamples, sr, win, hop, fmin, fmax, f0) {
  if (win <= 0 || hop <= 0 || numSamples < win || f0.length === 0) return;

  const ownTolFrac = 0.015;
  const multTolFrac = 0.040;
  const ownWeakDb = 18.0;
  const gapDb = 12.0;
  const bandLo = 90.0, bandHi = 2000.0;
  const levelGateDb = -50.0;
  const minRunFrames = 2;
  const maxRunSeconds = 0.300;
  const ratioMarginDb = 6.0;
  const evidenceMinRatio = 2.5;
  const evidenceThresholdDb = -3.0;
  const stride = 4;
  const multiples = [1.5, 2.0, 3.0, 4.0];

  const fftN = nextPow2(win * 2);
  const bins = (fftN >> 1) + 1;
  const binHz = sr / fftN;
  ensureComplement(win, fftN, bins);
  const re = compRe, im = compIm, magDb = compMagDb, winHann = compWinHann;

  const fillSpectrum = (start) => {
    for (let i = 0; i < win; ++i) {
      re[i] = f32(winHann[i] * x[start + i]);
      im[i] = 0.0;
    }
    for (let i = win; i < fftN; ++i) {
      re[i] = 0.0;
      im[i] = 0.0;
    }
    fft(re, im, false);
    for (let i = 0; i < bins; ++i) {
      const m = f32(Math.hypot(re[i], im[i]));
      magDb[i] = f32(20.0 * Math.log10(Math.max(1.0e-9, m)));
    }
  };

  const peakNear = (freq, tolFrac) => {
    const centre = cppRound(freq / binHz);
    let half = Math.ceil(freq * tolFrac / binHz);
    if (half < 1) half = 1;
    const lo = Math.max(0, centre - half);
    const hi = Math.min(bins - 1, centre + half);
    let best = -200.0;
    for (let i = lo; i <= hi; ++i) if (magDb[i] > best) best = magDb[i];
    return best;
  };

  const harmonicEvidenceDb = (start, restoredF0) => {
    fillSpectrum(start);
    const loB = Math.max(0, Math.ceil(80.0 / binHz));
    const hiB = Math.min(bins - 1, Math.floor(5000.0 / binHz));
    if (hiB <= loB + 2 || restoredF0 <= 0.0) return -90.0;
    let pmaxDb = -200.0;
    for (let b = loB; b <= hiB; ++b) if (magDb[b] > pmaxDb) pmaxDb = magDb[b];
    const thrDb = pmaxDb - 35.0;
    let peakPow = 0.0, explainedPow = 0.0;
    for (let b = loB + 1; b < hiB; ++b) {
      const db = magDb[b];
      if (!(db >= magDb[b - 1] && db > magDb[b + 1] && db >= thrDb)) continue;
      const p = Math.pow(10.0, db / 10.0);
      peakPow += p;
      const ratio = (b * binHz) / restoredF0;
      if (Math.abs(ratio - cppRound(ratio)) <= 0.05) explainedPow += p;
    }
    if (peakPow <= 0.0) return -90.0;
    return 10.0 * Math.log10(Math.max(1.0e-9, explainedPow / peakPow));
  };

  const frames = f0.length;
  const evaluated = new Uint8Array(frames);
  const fire = new Uint8Array(frames);
  const ambiguous = new Uint8Array(frames);
  const ratio = new Float64Array(frames);
  ratio.fill(1.0);
  const ownDbArr = new Float64Array(frames);
  const bestDbArr = new Float64Array(frames);
  const secondDbArr = new Float64Array(frames);

  const evaluate = (i) => {
    if (i < 0 || i >= frames || evaluated[i] !== 0) return;
    evaluated[i] = 1;

    const curF0 = f0[i];
    const start = i * hop;
    if (curF0 <= 0.0 || start + win > numSamples) return;

    let energy = 0.0;
    for (let k = 0; k < win; ++k) energy += x[start + k] * x[start + k];
    const rmsDb = 20.0 * Math.log10(Math.sqrt(energy / win) + 1.0e-12);
    if (rmsDb <= levelGateDb) return;

    fillSpectrum(start);

    const loBin = Math.max(0, Math.ceil(bandLo / binHz));
    const hiBin = Math.min(bins - 1, Math.floor(bandHi / binHz));
    let pmax = -200.0;
    for (let b = loBin; b <= hiBin; ++b) if (magDb[b] > pmax) pmax = magDb[b];

    const ownDb = peakNear(curF0, ownTolFrac);
    if (ownDb >= pmax - ownWeakDb) return;

    let bestDb = -200.0, secondDb = -200.0;
    let bestRatio = 1.0;
    for (const m of multiples) {
      const peakDb = peakNear(curF0 * m, multTolFrac);
      if (peakDb > bestDb) {
        secondDb = bestDb;
        bestDb = peakDb;
        bestRatio = m;
      } else if (peakDb > secondDb) {
        secondDb = peakDb;
      }
    }
    if (bestDb - ownDb < gapDb) return;

    fire[i] = 1;
    ownDbArr[i] = ownDb;
    bestDbArr[i] = bestDb;
    secondDbArr[i] = secondDb;
    if (bestDb - secondDb < ratioMarginDb) {
      ambiguous[i] = 1;
      return;
    }
    ratio[i] = bestRatio;
  };

  for (let i = 0; i < frames; i += stride) evaluate(i);

  const needFine = new Uint8Array(frames);
  for (let i = 0; i < frames;) {
    if (evaluated[i] === 0 || fire[i] === 0) {
      ++i;
      continue;
    }
    let j = i;
    while (j + stride < frames && evaluated[j + stride] !== 0 && fire[j + stride] !== 0) {
      j += stride;
    }
    const s = Math.max(0, i - stride);
    const e = Math.min(frames - 1, j + stride);
    for (let k = s; k <= e; ++k) needFine[k] = 1;
    i = j + stride;
  }
  for (let i = 0; i < frames; ++i) if (needFine[i] !== 0) evaluate(i);

  const maxRunFrames = Math.max(1, cppRound(maxRunSeconds * sr / hop));

  let i = 0;
  while (i < frames) {
    if (fire[i] === 0 || ambiguous[i] !== 0) {
      ++i;
      continue;
    }
    let j = i;
    const runRatio = ratio[i];
    let mixedRatio = false;
    while (j + 1 < frames && fire[j + 1] !== 0 && ambiguous[j + 1] === 0) {
      if (ratio[j + 1] !== runRatio) mixedRatio = true;
      ++j;
    }
    const length = j - i + 1;
    if (length < minRunFrames) {
      i = j + 1;
      continue;
    }
    if (length > maxRunFrames) {
      i = j + 1;
      continue;
    }
    if (mixedRatio) {
      i = j + 1;
      continue;
    }

    const restored = runRatio;
    let inRange = true;
    for (let k = i; k <= j; ++k) {
      const target = f0[k] * restored;
      if (target < fmin || target > fmax) {
        inRange = false;
        break;
      }
    }
    if (!inRange) {
      i = j + 1;
      continue;
    }

    if (restored >= evidenceMinRatio) {
      const vals = [];
      for (let k = i; k <= j; ++k) {
        const frameStart = k * hop;
        if (frameStart + win > numSamples) continue;
        vals.push(harmonicEvidenceDb(frameStart, f0[k] * restored));
      }
      let evidenceDb = -90.0;
      if (vals.length > 0) {
        vals.sort((a, b) => a - b);
        evidenceDb = vals[vals.length >> 1];
      }
      if (evidenceDb < evidenceThresholdDb) {
        i = j + 1;
        continue;
      }
    }

    let s = i, e = j;
    if (s - 1 >= 0 && f0[s - 1] > 0.0 && fire[s - 1] === 0) s -= 1;
    if (e + 1 < frames && f0[e + 1] > 0.0 && fire[e + 1] === 0) e += 1;

    for (let k = s; k <= e; ++k) f0[k] = f32(f0[k] * restored);

    i = j + 1;
  }
}

//==============================================================================
// 短い低 f0 の除去 (rejectShortLowF0)

function rejectShortLowF0(f0, hop, sr) {
  if (f0.length === 0 || hop <= 0) return;
  const maxRunSeconds = 0.100;
  const lowFraction = 0.25;
  const refFrames = 16;
  const frames = f0.length;
  const maxRunFrames = Math.max(1, cppRound(maxRunSeconds * sr / hop));

  const medianOf = (from, to) => {
    const v = [];
    for (let k = from; k <= to; ++k) {
      if (k >= 0 && k < frames && f0[k] > 0.0) v.push(f0[k]);
    }
    if (v.length === 0) return 0.0;
    v.sort((a, b) => a - b);
    return v[v.length >> 1];
  };

  let i = 0;
  while (i < frames) {
    if (f0[i] <= 0.0) {
      ++i;
      continue;
    }
    const refBefore = medianOf(i - refFrames, i - 1);
    if (refBefore <= 0.0 || f0[i] > f32(f32(lowFraction) * refBefore)) {
      ++i;
      continue;
    }
    let j = i;
    while (j + 1 < frames && f0[j + 1] > 0.0
           && f0[j + 1] <= f32(f32(lowFraction) * refBefore)) ++j;
    const length = j - i + 1;
    if (length > maxRunFrames) {
      i = j + 1;
      continue;
    }
    const refAfter = medianOf(j + 1, j + refFrames);
    if (refAfter <= 0.0) {
      i = j + 1;
      continue;
    }
    const limit = f32(f32(lowFraction) * Math.min(refBefore, refAfter));
    let allLow = true;
    for (let k = i; k <= j; ++k) {
      if (f0[k] > limit) {
        allLow = false;
        break;
      }
    }
    if (!allLow) {
      i = j + 1;
      continue;
    }
    const lb = Math.log(refBefore);
    const la = Math.log(refAfter);
    const span = (j + 1) - (i - 1);
    for (let k = i; k <= j; ++k) {
      const t = (k - (i - 1)) / span;
      f0[k] = f32(Math.exp(lb + (la - lb) * t));
    }
    i = j + 1;
  }
}

//==============================================================================
// 音程解析

const winByType = [2048, 2048, 2048, 2048, 4096];
const fminByType = [196.0, 110.0, 80.0, 40.0, 30.0];
const fmaxByType = [1200.0, 900.0, 700.0, 1200.0, 600.0];

function f0AtFrom(times, f0, seconds) {
  if (times.length === 0) return 0.0;
  if (seconds <= times[0]) return f0[0];
  if (seconds >= times[times.length - 1]) return f0[f0.length - 1];
  const target = f32(seconds);
  let lo = 0, hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= target) lo = mid + 1;
    else hi = mid;
  }
  const i = lo;
  if (i === 0) return f0[0];
  const t0 = times[i - 1], t1 = times[i];
  const a = f32((seconds - t0) / Math.max(1.0e-9, t1 - t0));
  return f32(f0[i - 1] + (f0[i] - f0[i - 1]) * a);
}

function analyze(x, numSamples, sr, inputType = 3, options = {}) {
  const sampleRate = sr;
  const raiseCorrections = options.raiseCorrections !== false;
  const hopSeconds = 0.005;
  const type = clampInt(inputType | 0, 0, 4);
  const win = winByType[type];
  const fmin = fminByType[type];
  const fmax = fmaxByType[type];
  const hop = Math.max(1, cppRound(hopSeconds * sr));
  const tauMin = Math.max(2, Math.trunc(sr / fmax));
  const tauMax = Math.min(win >> 1, Math.trunc(sr / fmin) + 2);

  const result = {
    sampleRate, hopSeconds, inputType: type,
    times: [], f0: [], period: [], marks: [], markPeriod: [],
    guardActive: [], guardHold: [], valid: false,
    cm: [], corrected: [], corrections: null,
  };
  if (numSamples == null || numSamples < win + hop) return result;

  const frames = Math.trunc((numSamples - win) / hop) + 1;
  const times = new Float64Array(frames);
  const f0 = new Float64Array(frames);
  const rms = new Float64Array(frames);
  const cm = new Float64Array(frames);

  for (let f = 0; f < frames; ++f) {
    const start = f * hop;
    let energy = 0.0;
    for (let i = 0; i < win; ++i) {
      const v = x[start + i];
      energy += v * v;
    }
    rms[f] = f32(Math.sqrt(energy / win));
    const y = yinFrame(x, start, win, sr, tauMin, tauMax, 0.20);
    times[f] = f32((start + (win >> 1)) / sr);
    f0[f] = y.f0;
    cm[f] = y.cm;
  }

  // 診断用の段階フラグ (高さの計算には使わない)
  const tracked = new Uint8Array(frames);
  const cepstral = new Uint8Array(frames);
  const guardChanged = new Uint8Array(frames);
  const smoothed = new Uint8Array(frames);
  const shortLow = new Uint8Array(frames);
  const complement = new Uint8Array(frames);
  const held = new Uint8Array(frames);

  const beforeTrack = new Float64Array(f0);
  trackYinF0(f0, rms);
  for (let i = 0; i < frames; ++i) if (f0[i] !== beforeTrack[i]) tracked[i] = 1;

  // ケプストラム確認
  let lastRaw = 0.0, lastCorrected = 0.0;
  for (let i = 0; i < frames; ++i) {
    if (f0[i] <= 0.0) {
      lastRaw = 0.0;
      continue;
    }
    const samePitch = lastRaw > 0.0
      && Math.abs(1200.0 * Math.log2(f0[i] / lastRaw)) < 50.0;
    if ((i & 7) === 0 || !samePitch) {
      lastRaw = f0[i];
      lastCorrected = cepstralSubharmonic(x, numSamples, i * hop + (win >> 1),
                                          sr, tauMin, tauMax, f0[i]);
      const old = f0[i];
      f0[i] = lastCorrected;
      if (f0[i] !== old) cepstral[i] = 1;
    } else if (lastCorrected !== lastRaw && lastRaw > 0.0) {
      const old = f0[i];
      f0[i] = f32(f0[i] * lastCorrected / lastRaw);
      if (f0[i] !== old) cepstral[i] = 1;
    }
  }

  // 低 f0 ガード (raiseCorrections=false の時は呼ばない)
  if (raiseCorrections) {
    let lastGuardRaw = 0.0, lastGuardCorrected = 0.0;
    const transitionHoldFrames = Math.max(1, cppRound(0.040 * sr / hop));
    let holdUntil = -1;
    let previousRaw = 0.0;
    let havePreviousRaw = false;
    const guardActive = new Uint8Array(frames);
    const guardHold = new Uint8Array(frames);
    for (let i = 0; i < frames; ++i) {
      if (f0[i] <= 0.0) {
        lastGuardRaw = 0.0;
        havePreviousRaw = false;
        continue;
      }
      const raw = f0[i];
      if (havePreviousRaw && previousRaw > 0.0
          && Math.abs(1200.0 * Math.log2(raw / previousRaw)) > 500.0) {
        holdUntil = Math.max(holdUntil, i + transitionHoldFrames);
      }
      previousRaw = raw;
      havePreviousRaw = true;
      if (i < holdUntil) {
        guardHold[i] = 1;
        continue;
      }
      const guardSamePitch = lastGuardRaw > 0.0
        && Math.abs(1200.0 * Math.log2(f0[i] / lastGuardRaw)) < 50.0;
      if ((i & 7) === 0 || !guardSamePitch) {
        let stableCount = 0;
        const radius = 20;
        const first = Math.max(0, i - radius);
        const last = Math.min(frames - 1, i + radius);
        for (let k = first; k <= last; ++k) {
          if (f0[k] > 0.0
              && Math.abs(1200.0 * Math.log2(f0[k] / f0[i])) < 50.0) {
            ++stableCount;
          }
        }
        if (stableCount < 8) continue;

        lastGuardRaw = f0[i];
        lastGuardCorrected = cepstralLowF0Guard(x, numSamples,
                                                i * hop + (win >> 1),
                                                sr, f0[i], fmax);
        const old = f0[i];
        f0[i] = lastGuardCorrected;
        guardActive[i] = lastGuardCorrected !== lastGuardRaw ? 1 : 0;
        if (f0[i] !== old) guardChanged[i] = 1;
      } else if (lastGuardCorrected !== lastGuardRaw && lastGuardRaw > 0.0) {
        const old = f0[i];
        f0[i] = f32(f0[i] * lastGuardCorrected / lastGuardRaw);
        guardActive[i] = 1;
        if (f0[i] !== old) guardChanged[i] = 1;
      }
    }
    result.guardActive = guardActive;
    result.guardHold = guardHold;
  }

  // 短い無声の保持 (100 ms) → 有声だけの 5 点中央値
  {
    let last = 0.0;
    let lastTime = -1.0e9;
    for (let i = 0; i < frames; ++i) {
      if (f0[i] > 0.0) {
        last = f0[i];
        lastTime = times[i];
      } else if (last > 0.0 && times[i] - lastTime <= 0.10) {
        const old = f0[i];
        f0[i] = last;
        if (f0[i] !== old) held[i] = 1;
      }
    }

    const med = new Float64Array(f0);
    for (let i = 2; i + 2 < frames; ++i) {
      if (f0[i] <= 0.0) continue;
      const v = [];
      for (let j = i - 2; j <= i + 2; ++j) if (f0[j] > 0.0) v.push(f0[j]);
      if (v.length >= 3) {
        v.sort((a, b) => a - b);
        const c = v.length;
        med[i] = c % 2 === 1 ? v[c >> 1] : f32(0.5 * (v[(c >> 1) - 1] + v[c >> 1]));
      }
    }
    for (let i = 0; i < frames; ++i) {
      if (med[i] !== f0[i]) smoothed[i] = 1;
      f0[i] = med[i];
    }
  }

  const beforeShort = new Float64Array(f0);
  rejectShortLowF0(f0, hop, sr);
  for (let i = 0; i < frames; ++i) if (f0[i] !== beforeShort[i]) shortLow[i] = 1;

  if (raiseCorrections) {
    const beforeComp = new Float64Array(f0);
    complementAnalysis(x, numSamples, sr, win, hop, fmin, fmax, f0);
    for (let i = 0; i < frames; ++i) if (f0[i] !== beforeComp[i]) complement[i] = 1;
  }

  const period = new Float64Array(frames);
  for (let i = 0; i < frames; ++i) {
    period[i] = f0[i] > 0.0 ? f32(sr / f0[i]) : 0.0;
  }

  const marks = [];
  const markPeriod = [];
  let pos = 0.0;
  while (pos < numSamples - 1.0) {
    marks.push(pos);
    const f = f0AtFrom(times, f0, pos / sr);
    const per = f > 0.0 ? sr / f : sr / 220.0;
    markPeriod.push(per);
    pos += per;
  }

  const outF0 = new Array(frames);
  const outCm = new Array(frames);
  const corrected = new Array(frames);
  for (let i = 0; i < frames; ++i) {
    outF0[i] = f0[i];
    outCm[i] = cm[i];
    corrected[i] = (tracked[i] || cepstral[i] || guardChanged[i]
                    || shortLow[i] || complement[i]) ? 1 : 0;
  }

  result.times = Array.from(times, f32);
  result.f0 = outF0;
  result.period = Array.from(period);
  result.marks = marks;
  result.markPeriod = markPeriod;
  result.valid = marks.length > 0;
  result.cm = outCm;
  result.corrected = corrected;
  result.corrections = {
    tracked,
    cepstral,
    guard: guardChanged,
    smoothed,
    shortLow,
    complement,
    held,
  };
  return result;
}

//==============================================================================
// FLATTEN の解析 (PitchFlatten.h の analyzeFlatten)

function envelopeDb(x, n, sr) {
  const win = Math.max(1, cppRound(sr * 10.0 / 1000.0));
  const hop = Math.max(1, cppRound(sr * 1.0 / 1000.0));
  const hopSec = hop / sr;
  const out = [];
  if (n < win) return { env: out, hopSec };
  const frames = 1 + Math.trunc((n - win) / hop);
  out.length = frames;
  for (let f = 0; f < frames; ++f) {
    const s = f * hop;
    let e = 0.0;
    for (let i = 0; i < win; ++i) {
      const v = x[s + i];
      e += v * v;
    }
    out[f] = f32(10.0 * Math.log10(Math.max(1.0e-18, e / win)));
  }
  return { env: out, hopSec };
}

function vectorPercentile(v, p) {
  if (v.length === 0) return 0.0;
  v.sort((a, b) => a - b);
  const idx = p * (v.length - 1);
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return f32(v[lo] + (v[hi] - v[lo]) * (idx - lo));
}

function noiseFloorDb(env) {
  const v = [];
  for (const e of env) if (e > -120.0) v.push(e);
  return v.length === 0 ? -100.0 : vectorPercentile(v, 0.10);
}

function anyVoiced(a, t0, t1, step) {
  for (let t = t0; t <= t1 + 1.0e-9; t += step) {
    if (a.f0At(t) > 0.0) return true;
  }
  return false;
}

function voicedStats(a, t0, t1, step) {
  let total = 0, voiced = 0;
  for (let t = t0; t <= t1 + 1.0e-9; t += step) {
    ++total;
    if (a.f0At(t) > 0.0) ++voiced;
  }
  return { total, voiced };
}

function amplitudeOnsets(env, hopSec, floorDb) {
  const out = [];
  if (env.length === 0) return out;
  const n = cppRound(0.040 / hopSec);
  const mask = new Uint8Array(env.length);
  for (let i = n >= 0 ? n : 0; i < env.length; ++i) {
    mask[i] = (env[i] - env[i - n] >= 5.0 && env[i] >= floorDb - 3.0) ? 1 : 0;
  }
  const raw = [];
  for (let i = 0; i < env.length;) {
    if (!mask[i]) { ++i; continue; }
    let j = i;
    while (j < env.length && mask[j]) ++j;
    let peak = i;
    for (let k = i; k < j; ++k) if (env[k] > env[peak]) peak = k;
    const target = env[peak] - 12.0;
    let k = i;
    while (k < peak && env[k] < target) ++k;
    raw.push({ t: k * hopSec, amp: true, peak: env[peak] });
    i = j;
  }
  for (const c of raw) {
    if (out.length > 0 && c.t - out[out.length - 1].t <= 0.050) {
      if (c.peak > out[out.length - 1].peak) out[out.length - 1] = c;
      continue;
    }
    out.push(c);
  }
  return out;
}

function pitchOnsets(a, endTime) {
  const out = [];
  const step = 0.005;
  for (let t = 0.07; t < endTime - 0.10; t += step) {
    const b = voicedStats(a, t - 0.070, t - 0.020, step);
    const c = voicedStats(a, t + 0.020, t + 0.070, step);
    const bt = b.total, bv = b.voiced, at = c.total, av = c.voiced;
    if (bt < 8 || at < 8 || bv < 0.6 * bt || av < 0.6 * at) continue;
    const before = [], after = [];
    for (let u = t - 0.070; u <= t - 0.020 + 1.0e-9; u += step) {
      const f = a.f0At(u);
      if (f > 0.0) before.push(f);
    }
    for (let u = t + 0.020; u <= t + 0.070 + 1.0e-9; u += step) {
      const f = a.f0At(u);
      if (f > 0.0) after.push(f);
    }
    if (before.length === 0 || after.length === 0) continue;
    before.sort((x, y) => x - y);
    after.sort((x, y) => x - y);
    const fb = before[before.length >> 1];
    const fa = after[after.length >> 1];
    if (fb <= 0.0 || fa <= 0.0) continue;
    const rise = 1200.0 * Math.log2(fa / fb);
    if (Math.abs(rise) < 120.0) continue;
    const dev = [];
    for (let u = t + 0.020; u <= t + 0.100 + 1.0e-9; u += step) {
      const f = a.f0At(u);
      if (f > 0.0) dev.push(1200.0 * Math.log2(f / fa));
    }
    if (dev.length < 10) continue;
    let mean = 0.0;
    for (const d of dev) mean += d;
    mean /= dev.length;
    let v = 0.0;
    for (const d of dev) v += (d - mean) * (d - mean);
    const sd = Math.sqrt(v / dev.length);
    if (sd > 60.0) continue;
    if (out.length > 0 && t - out[out.length - 1].t <= 0.100) continue;
    out.push({ t, amp: false, peak: 0.0 });
  }
  return out;
}

function mergeOnsets(amp, pitch) {
  const all = amp.concat(pitch).map((c, index) => ({ c, index }));
  all.sort((a, b) => (a.c.t - b.c.t) || (a.index - b.index));
  const out = [];
  for (const item of all) {
    const c = item.c;
    if (out.length > 0 && c.t - out[out.length - 1].t <= 0.080) {
      if (!out[out.length - 1].amp && c.amp) out[out.length - 1] = c;
      continue;
    }
    out.push(c);
  }
  return out;
}

function medianOfFloats(v) {
  if (v.length === 0) return 0.0;
  v.sort((a, b) => a - b);
  const n = v.length;
  return n % 2 === 1 ? v[n >> 1] : f32(0.5 * (v[(n >> 1) - 1] + v[n >> 1]));
}

function analyzeFlattenCore(mono, numSamples, sr, options) {
  const opts = options || {};
  const offsetSamples = opts.offsetSamples || 0;
  const clipSamples = opts.clipSamples != null ? opts.clipSamples : numSamples;
  const minVoicedSeconds = opts.minVoicedSeconds != null ? opts.minVoicedSeconds : 0.2;
  const shiftOnsets = opts.shiftOnsets || 0;

  const rate = (Number.isFinite(sr) && sr >= 8000.0) ? sr : 48000.0;
  const result = {
    state: 'unmeasurable',
    inputType: 3,
    sampleRate: rate,
    hopSeconds: 0.005,
    medianNote: 0.0,
    pitchCents: [],
    voiced: [],
    noteStarts: [],
    noteTargets: [],
  };
  if (mono == null || numSamples <= 0) return result;

  const raiseCorrections = opts.raiseCorrections !== false;
  const wide = analyze(mono, numSamples, rate, 3, { raiseCorrections });
  const wideVoiced = [];
  for (const f of wide.f0) if (f > 0.0 && Number.isFinite(f)) wideVoiced.push(f);
  const initialMedian = medianOfFloats(wideVoiced);
  let type = 3;
  if (initialMedian > 0.0) {
    if (initialMedian >= 250.0) type = 0;
    else if (initialMedian >= 150.0) type = 1;
    else if (initialMedian >= 95.0) type = 2;
    else type = 4;
  }
  result.inputType = type;

  const analysis = (type === 3) ? wide : analyze(mono, numSamples, rate, type, { raiseCorrections });
  const timesF = Float32Array.from(analysis.times);
  const f0F = Float32Array.from(analysis.f0);
  const analysisLike = { f0At: (t) => f0AtFrom(timesF, f0F, t) };

  const duration = clipSamples / rate;
  const gridCount = Math.max(1, Math.floor(duration / result.hopSeconds + 1.0e-9) + 1);
  const pitchCents = new Array(gridCount).fill(0.0);
  const voiced = new Array(gridCount).fill(0);
  let voicedCount = 0;
  const voicedNotes = [];
  const offsetSeconds = offsetSamples / rate;
  for (let i = 0; i < gridCount; ++i) {
    const t = offsetSeconds + i * result.hopSeconds;
    const f = analysisLike.f0At(t);
    if (f > 0.0 && Number.isFinite(f)) {
      const note = 69.0 + 12.0 * Math.log2(f / 440.0);
      pitchCents[i] = f32(note * 100.0);
      voiced[i] = 1;
      voicedNotes.push(f32(note));
      ++voicedCount;
    }
  }
  result.medianNote = medianOfFloats(voicedNotes);

  // 音の区切り
  const paddedDuration = numSamples / rate;
  const e = envelopeDb(mono, numSamples, rate);
  const floorDb = noiseFloorDb(e.env);
  const amp = amplitudeOnsets(e.env, e.hopSec, floorDb);
  const ampVoiced = [];
  for (const c of amp) {
    if (anyVoiced(analysisLike, c.t, c.t + 0.120, 0.005)) ampVoiced.push(c);
  }
  const pitch = pitchOnsets(analysisLike, paddedDuration);
  const merged = mergeOnsets(ampVoiced, pitch);

  const noteStarts = [0.0];
  for (const c of merged) {
    const ct = c.t - shiftOnsets;
    if (!(ct > 0.03 && ct < duration - 0.01)) continue;
    if (ct - noteStarts[noteStarts.length - 1] > 0.03) noteStarts.push(ct);
  }
  const noteTargets = new Array(noteStarts.length).fill(0.0);
  const fallbackTarget = result.medianNote > 0.0 ? cppRound(result.medianNote) : 0.0;
  let previousTarget = 0.0;
  let havePrevious = false;
  for (let n = 0; n < noteStarts.length; ++n) {
    const start = noteStarts[n];
    const last = n + 1 === noteStarts.length;
    const end = last ? duration : noteStarts[n + 1];
    const notes = [];
    for (let i = 0; i < gridCount; ++i) {
      if (!voiced[i]) continue;
      const t = i * result.hopSeconds;
      if (t < start) continue;
      if (last ? t > end + 1.0e-9 : t >= end) continue;
      notes.push(pitchCents[i] / 100.0);
    }
    let target = 0.0;
    if (notes.length > 0) target = cppRound(medianOfFloats(notes));
    else if (havePrevious) target = previousTarget;
    else target = fallbackTarget;
    noteTargets[n] = target;
    previousTarget = target;
    havePrevious = true;
  }

  result.pitchCents = pitchCents;
  result.voiced = voiced;
  result.noteStarts = noteStarts;
  result.noteTargets = noteTargets;

  if (gridCount <= 0
      || voicedCount < 0.05 * gridCount
      || voicedCount * result.hopSeconds < minVoicedSeconds - 1.0e-9) {
    result.state = 'unmeasurable';
  } else {
    result.state = 'done';
  }
  return result;
}

function analyzeFlatten(mono, numSamples, sr, options = {}) {
  return analyzeFlattenCore(mono, numSamples, sr, options);
}

// 短い音声用: 前後に無音 (既定 0.1 秒ずつ) を足して測り、0.2 秒の制限を外す。
// 既定の analyzeFlatten の決まりは変えていない。結果は元の音声の時間に合わせる。
function analyzeShort(mono, sampleRate, options = {}) {
  const rate = (Number.isFinite(sampleRate) && sampleRate >= 8000.0) ? sampleRate : 48000.0;
  const raiseCorrections = options.raiseCorrections !== false;
  if (!mono || mono.length <= 0) {
    return analyzeFlattenCore(mono, mono ? mono.length : 0, rate, { raiseCorrections });
  }
  const padSeconds = options.padSeconds != null ? options.padSeconds : 0.1;
  const padSamples = Math.max(1, cppRound(padSeconds * rate));
  const n = mono.length;
  const padded = new Float32Array(padSamples * 2 + n);
  padded.set(mono, padSamples);
  const result = analyzeFlattenCore(padded, padded.length, rate, {
    offsetSamples: padSamples,
    clipSamples: n,
    minVoicedSeconds: options.minVoicedSeconds != null ? options.minVoicedSeconds : 0.0,
    shiftOnsets: padSamples / rate,
    raiseCorrections,
  });
  result.padSeconds = padSamples / rate;
  return result;
}

export {
  analyze,
  analyzeFlatten,
  analyzeShort,
  // テスト・比較用に内部の道具も名前付きで出す
  yinFrame,
  fft,
  nextPow2,
  envelopeDb,
};
