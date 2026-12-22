// SPDX-License-Identifier: AGPL-3.0-only
// BPM・拍・1拍目・調の試作の計算。外部への依存は無い。
// ブラウザの Web Worker と Node の両方で動く ES モジュール。
//
// analyzeSong(samples, sampleRate) が解析結果を返す。
// samples はモノラルの Float32Array / Float64Array / Array を想定する。

import {
  getFftPlan, fft, biquadCoeffs, filtfiltInPlace, downsample,
  median, percentile, clamp,
} from './fft.js';

const HOP_SEC = 0.005;
const ANALYSIS_RATE = 12000;
const CHROMA_RATE = 6000;
const CHROMA_FFT = 4096;
const BEAT_CHROMA_FFT = 2048;
// 選ぶ BPM の範囲。70〜240 を少し外れても、丸めの誤差を吸収する。
const MIN_BPM = 69.5;
const MAX_BPM = 240.5;
// 拍の候補を比べる時は、半分・2/3・そのまま・3/2・倍を一緒に並べる。
const RATIO_TYPES = [
  { type: 'half', ratio: 0.5 },
  { type: 'twoThirds', ratio: 2 / 3 },
  { type: 'same', ratio: 1 },
  { type: 'threeHalves', ratio: 1.5 },
  { type: 'double', ratio: 2 },
];
// 頭を少しずつずらして測る位置 (12kHz のフレーム、1 フレーム = 5ms)。
// 0〜0.1 秒の間を 1 フレームずつ動かして足し合わせる。
const MEASURE_SHIFTS = Array.from({ length: 21 }, (_, i) => i);

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

// 調のプロファイル (12 音の重み)。長音階・短音階の音の現れ方の傾向の公開値。
// 出典: C. L. Krumhansl & E. J. Kessler (1982), "Tracing the dynamic changes in
// perceived tonal organization in a spatial representation of musical keys",
// Psychological Review 89(4), 334-368 の長調・短調のプロファイル。
const KEY_PROFILES = {
  major: [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
  minor: [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17],
};

function mod(a, b) {
  const r = a % b;
  return r < 0 ? r + b : r;
}

function unknownResult(reason) {
  return {
    status: 'unknown',
    reason,
    bpm: null,
    integerBpm: null,
    bpmCandidates: [],
    beatOffset: null,
    downbeat: { offset: null, scores: [0, 0, 0, 0] },
    drift: { steady: null, sections: [], maxShift: null, maxBpmDeviation: null },
    keys: [],
    tuningCents: null,
    confidence: { bpm: 0, downbeat: 0, key: 0 },
  };
}

function prepareOnsets(samples, sampleRate) {
  const x = downsample(samples, sampleRate, ANALYSIS_RATE);
  const sr = ANALYSIS_RATE;
  const n = x.length;
  const hop = Math.round(sr * HOP_SEC);
  const frames = Math.floor(n / hop);
  if (frames < 8) return null;

  const low = new Float32Array(n);
  const mid = new Float32Array(n);
  const high = new Float32Array(n);
  for (let i = 0; i < n; ++i) {
    const v = x[i];
    low[i] = v; mid[i] = v; high[i] = v;
  }
  filtfiltInPlace(low, biquadCoeffs('lowpass', 180, sr));
  filtfiltInPlace(mid, biquadCoeffs('highpass', 220, sr));
  filtfiltInPlace(mid, biquadCoeffs('lowpass', 1600, sr));
  filtfiltInPlace(high, biquadCoeffs('highpass', 1800, sr));

  const ampTotal = new Float32Array(frames);
  const ampLow = new Float32Array(frames);
  const ampMid = new Float32Array(frames);
  const ampHigh = new Float32Array(frames);

  // 20ms の窓で二乗平均を取る。窓をずらしながら足し引きするので O(N)。
  // 一定の音でも窓の端で振幅が揺れないようにするため。
  const winLen = Math.round(sr * 0.020);
  const halfWin = winLen >> 1;
  const blockAmp = (arr, out) => {
    const nA = arr.length;
    let start = Math.floor(0.5 * hop) - halfWin;
    let sum = 0;
    for (let j = start; j < start + winLen; ++j) {
      if (j >= 0 && j < nA) { const v = arr[j]; sum += v * v; }
    }
    for (let i = 0; i < frames; ++i) {
      out[i] = Math.sqrt(Math.max(0, sum) / winLen);
      if (i + 1 < frames) {
        for (let j = start; j < start + hop; ++j) {
          if (j >= 0 && j < nA) { const v = arr[j]; sum -= v * v; }
        }
        const addStart = start + winLen;
        for (let j = addStart; j < addStart + hop; ++j) {
          if (j >= 0 && j < nA) { const v = arr[j]; sum += v * v; }
        }
        start += hop;
      }
    }
  };
  blockAmp(x, ampTotal);
  blockAmp(low, ampLow);
  blockAmp(mid, ampMid);
  blockAmp(high, ampHigh);

  let maxAmpTotal = 0;
  for (let i = 0; i < frames; ++i) if (ampTotal[i] > maxAmpTotal) maxAmpTotal = ampTotal[i];
  if (!(maxAmpTotal > 1e-6)) return { frames, ampTotal, zero: true };

  const makeOnset = (amp) => {
    const onset = new Float32Array(frames);
    let maxAmp = 0;
    for (let i = 0; i < frames; ++i) if (amp[i] > maxAmp) maxAmp = amp[i];
    for (let i = 0; i < frames; ++i) {
      const prev = i > 0 ? amp[i - 1] : 0;
      const prev2 = i > 1 ? amp[i - 2] : 0;
      const d1 = Math.max(0, amp[i] - prev);
      const d2 = Math.max(0, amp[i] - prev2) * 0.5;
      onset[i] = d1 + d2;
    }
    if (maxAmp <= 1e-12) return { onset, scale: 0 };
    // 強い立ち上がりを基準にそろえる。拍の無い持続音の小さな揺れは
    // 信号の大きさに対する下限で抑える。
    const p = percentile(onset, 0.995);
    const scale = Math.max(p, maxAmp * 0.15);
    if (!(scale > 1e-12)) return { onset, scale: 0 };
    const inv = 1 / scale;
    for (let i = 0; i < frames; ++i) {
      let v = onset[i] * inv;
      if (v > 5) v = 5;
      onset[i] = v;
    }
    return { onset, scale };
  };

  const oTotal = makeOnset(ampTotal);
  const oLow = makeOnset(ampLow);
  const oMid = makeOnset(ampMid);
  const oHigh = makeOnset(ampHigh);
  if (oTotal.scale === 0) return { frames, ampTotal, zero: true };

  // 全体の立ち上がり。低音・中音・高音を少しずつ混ぜる。
  const envAll = new Float32Array(frames);
  for (let i = 0; i < frames; ++i) {
    envAll[i] = oLow.onset[i] * 1.0 + oMid.onset[i] * 0.7 + oHigh.onset[i] * 0.6;
  }
  const scaleAll = Math.max(percentile(envAll, 0.995), 1.0);
  if (scaleAll > 1e-12) {
    for (let i = 0; i < frames; ++i) {
      let v = envAll[i] / scaleAll;
      if (v > 6) v = 6;
      envAll[i] = v;
    }
  }
  // 5ms ごとのサンプルの間の揺れを抑えるため、立ち上がりの列を軽くなめらかにする。
  const smooth3 = (arr) => {
    const out = new Float32Array(arr.length);
    if (arr.length === 0) return out;
    out[0] = arr[0];
    for (let i = 1; i < arr.length - 1; ++i) {
      out[i] = 0.25 * arr[i - 1] + 0.5 * arr[i] + 0.25 * arr[i + 1];
    }
    out[arr.length - 1] = arr[arr.length - 1];
    return out;
  };
  const envAllS = smooth3(envAll);
  const envLowS = smooth3(oLow.onset);
  const envMidS = smooth3(oMid.onset);
  const envHighS = smooth3(oHigh.onset);

  const maxAmp = maxAmpTotal;
  const activeThr = maxAmp * 0.015;
  let i0 = 0;
  while (i0 < frames && ampTotal[i0] <= activeThr) i0++;
  let i1 = frames - 1;
  while (i1 > i0 && ampTotal[i1] <= activeThr) i1--;
  i1 += 1;
  if (i1 - i0 < 8) return { frames, ampTotal, zero: true };

  return {
    frames, hopSec: HOP_SEC, sr,
    ampTotal, ampLow, ampMid, ampHigh,
    envLow: envLowS, envMid: envMidS, envHigh: envHighS, envAll: envAllS,
    activeStart: i0, activeEnd: i1,
    zero: false,
  };
}

// 位相を P 秒ごとにたたんで、1 周期あたりの平均の立ち上がりを返す。
function foldProfile(env, i0, i1, P, hopSec, bins) {
  const B = bins || 240;
  const out = new Float64Array(B);
  for (let i = i0; i < i1; ++i) {
    const v = env[i];
    if (v === 0) continue;
    const t = (i + 0.5) * hopSec;
    const ph = mod(t, P);
    const x = ph / P * B;
    const b0 = Math.floor(x);
    const f = x - b0;
    const b1 = (b0 + 1) % B;
    out[((b0 % B) + B) % B] += v * (1 - f);
    out[b1] += v * f;
  }
  const dur = (i1 - i0) * hopSec;
  const nCyc = Math.max(1e-9, dur / P);
  const inv = 1 / nCyc;
  for (let b = 0; b < B; ++b) out[b] *= inv;
  return out;
}

function profilePeak(bins, P) {
  const B = bins.length;
  const sm = new Float64Array(B);
  for (let i = 0; i < B; ++i) {
    sm[i] = 0.25 * bins[(i + B - 1) % B] + 0.5 * bins[i] + 0.25 * bins[(i + 1) % B];
  }
  let best = 0;
  for (let i = 1; i < B; ++i) if (sm[i] > sm[best]) best = i;
  const ym = sm[(best + B - 1) % B];
  const y0 = sm[best];
  const yp = sm[(best + 1) % B];
  const den = ym - 2 * y0 + yp;
  let delta = 0;
  if (Math.abs(den) > 1e-12) delta = clamp(0.5 * (ym - yp) / den, -0.5, 0.5);
  const phaseBin = mod(best + delta, B);
  const phase = phaseBin / B * P;
  let sum = 0;
  for (let i = 0; i < B; ++i) sum += bins[i];
  const mean = sum / B;
  const peak = y0;
  const contrast = (peak - mean) / (peak + 1e-9);
  return { phase, peak, mean, contrast };
}

// 決めた位相の近くだけで山を探す。裏拍の方が強い区間でも、
// 拍の位置を裏拍へ取り違えないようにするため。
function profilePeakNear(bins, P, targetPhase, windowSec) {
  const B = bins.length;
  const sm = new Float64Array(B);
  let mean = 0;
  for (let i = 0; i < B; ++i) {
    sm[i] = 0.25 * bins[(i + B - 1) % B] + 0.5 * bins[i] + 0.25 * bins[(i + 1) % B];
  }
  for (let i = 0; i < B; ++i) mean += bins[i];
  mean /= B;
  const w = Math.max(1, Math.round(windowSec / P * B));
  const center = mod(Math.round(mod(targetPhase, P) / P * B), B);
  let best = center;
  let bestVal = -Infinity;
  for (let d = -w; d <= w; ++d) {
    const idx = mod(center + d, B);
    if (sm[idx] > bestVal) { bestVal = sm[idx]; best = idx; }
  }
  const ym = sm[(best + B - 1) % B];
  const y0 = sm[best];
  const yp = sm[(best + 1) % B];
  const den = ym - 2 * y0 + yp;
  let delta = 0;
  if (Math.abs(den) > 1e-12) delta = clamp(0.5 * (ym - yp) / den, -0.5, 0.5);
  const phase = mod((best + delta) / B * P, P);
  return { phase, peak: y0, mean, contrast: (y0 - mean) / (y0 + 1e-9) };
}

function profileAt(bins, frac, P, halfWindowSec = 0.008) {
  const B = bins.length;
  const target = mod(frac, 1) * B;
  const w = Math.max(1, Math.round(halfWindowSec / P * B));
  let best = 0;
  for (let d = -w; d <= w; ++d) {
    const idx = mod(Math.round(target) + d, B);
    if (bins[idx] > best) best = bins[idx];
  }
  return best;
}

// 区間ごとに位相を測り、位相の傾きから BPM と位相を詰める。
// 1 区間だけ裏拍を拾うことがあるので、中央値と外れ値除去で当てにする。
function wrapPeriod(delta, P) {
  return delta - P * Math.round(delta / P);
}

function weightedMedian(values, weights) {
  if (!values.length) return 0;
  const idx = values.map((_, i) => i).sort((a, b) => values[a] - values[b]);
  let total = 0;
  for (const w of weights) total += w;
  if (!(total > 0)) {
    return values[idx[idx.length >> 1]];
  }
  let acc = 0;
  for (const i of idx) {
    acc += weights[i];
    if (acc >= total * 0.5) return values[i];
  }
  return values[idx[idx.length - 1]];
}

function refineCandidate(envAll, i0, i1, hopSec, bpm0, maxIter = 2) {
  let bpm = bpm0;
  let phase = 0;
  let lastContrast = 0;
  let lastSegments = 0;
  const dur = (i1 - i0) * hopSec;
  if (!(bpm > 0) || !Number.isFinite(bpm) || !(dur > 0)) {
    return { bpm: 0, phase: 0, contrast: 0, segments: 0 };
  }

  for (let iter = 0; iter < maxIter; ++iter) {
    const P = 60 / bpm;
    const nSeg = clamp(Math.round(dur / 6), 3, 44);
    const segs = [];
    if (nSeg < 2) {
      const prof = foldProfile(envAll, i0, i1, P, hopSec, 300);
      const pk = profilePeak(prof, P);
      phase = pk.phase;
      lastContrast = pk.contrast;
      lastSegments = 1;
      break;
    }
    const segLen = (i1 - i0) / nSeg;
    for (let s = 0; s < nSeg; ++s) {
      const a = Math.round(i0 + s * segLen);
      const b = Math.round(i0 + (s + 1) * segLen);
      if (b - a < 8) continue;
      const prof = foldProfile(envAll, a, b, P, hopSec, 300);
      const pk = profilePeak(prof, P);
      const w = Math.max(0, pk.peak - pk.mean);
      if (!(w > 1e-6)) continue;
      segs.push({ t: (a + b) / 2 * hopSec, phase: pk.phase, w, contrast: pk.contrast });
    }
    if (segs.length < 2) {
      const prof = foldProfile(envAll, i0, i1, P, hopSec, 300);
      const pk = profilePeak(prof, P);
      phase = pk.phase;
      lastContrast = pk.contrast;
      lastSegments = segs.length;
      break;
    }

    // 隣り合う区間の位相の差から、傾きの丈夫な初期値を出す。
    const diffs = [];
    const diffW = [];
    for (let j = 1; j < segs.length; ++j) {
      const dt = segs[j].t - segs[j - 1].t;
      if (!(dt > 0)) continue;
      const d = wrapPeriod(segs[j].phase - segs[j - 1].phase, P);
      diffs.push(d / dt);
      diffW.push(Math.min(segs[j].w, segs[j - 1].w));
    }
    let slope = diffs.length ? weightedMedian(diffs, diffW) : 0;

    // 切片は円周上の重み付き中央値。
    const resid0 = segs.map((sg) => wrapPeriod(sg.phase - slope * sg.t, P));
    let bestRes = resid0[0];
    let bestCost = Infinity;
    for (let k = 0; k < resid0.length; ++k) {
      let cost = 0;
      for (let j = 0; j < resid0.length; ++j) {
        cost += segs[j].w * Math.abs(wrapPeriod(resid0[j] - resid0[k], P));
      }
      if (cost < bestCost) { bestCost = cost; bestRes = resid0[k]; }
    }
    let intercept = bestRes;

    // 直線から外れた区間 (裏拍を拾った区間など) を除く。
    const tol = Math.max(0.025, 0.16 * P);
    const inliers = [];
    for (const sg of segs) {
      const pred = intercept + slope * sg.t;
      const dist = Math.abs(wrapPeriod(sg.phase - pred, P));
      if (dist <= tol) inliers.push(sg);
    }
    const use = inliers.length >= 2 ? inliers : segs;
    let sw = 0, st = 0, sp = 0, stt = 0, stp = 0;
    for (const sg of use) {
      const pred = intercept + slope * sg.t;
      const u = sg.phase + P * Math.round((pred - sg.phase) / P);
      const w = sg.w;
      sw += w; st += w * sg.t; sp += w * u;
      stt += w * sg.t * sg.t; stp += w * sg.t * u;
    }
    const den = sw * stt - st * st;
    if (Math.abs(den) > 1e-12) {
      const ns = (sw * stp - st * sp) / den;
      const nc = (sp - ns * st) / sw;
      if (Number.isFinite(ns) && Number.isFinite(nc) && Math.abs(ns) < 0.12) {
        slope = ns;
        intercept = nc;
      }
    }
    const newBpm = bpm * (1 - slope);
    if (!(newBpm > 0) || !Number.isFinite(newBpm)) break;
    bpm = newBpm;
    const newP = 60 / bpm;
    phase = mod(intercept / (1 - slope), newP);
    let contrastSum = 0;
    for (const sg of use) contrastSum += sg.contrast;
    lastContrast = contrastSum / Math.max(1, use.length);
    lastSegments = use.length;
  }
  return { bpm, phase, contrast: lastContrast, segments: lastSegments };
}

function computeAcf(env, i0, i1, hopSec) {
  const len = i1 - i0;
  const x = new Float64Array(len);
  let mean = 0;
  for (let i = 0; i < len; ++i) { x[i] = env[i0 + i]; mean += x[i]; }
  mean /= len;
  for (let i = 0; i < len; ++i) x[i] -= mean;
  const minLag = Math.max(1, Math.floor(60 / (480 * hopSec)));
  const maxLag = Math.min(len - 2, Math.ceil(60 / (40 * hopSec)));
  const r = new Float64Array(maxLag + 1);
  for (let lag = minLag; lag <= maxLag; ++lag) {
    let s = 0, e1 = 0, e2 = 0;
    const m = len - lag;
    for (let i = 0; i < m; ++i) {
      const a = x[i], b = x[i + lag];
      s += a * b; e1 += a * a; e2 += b * b;
    }
    r[lag] = (e1 > 1e-12 && e2 > 1e-12) ? s / Math.sqrt(e1 * e2) : 0;
  }
  return { r, minLag, maxLag };
}

function buildTempoPool(envAll, i0, i1, hopSec) {
  const { r, minLag, maxLag } = computeAcf(envAll, i0, i1, hopSec);
  let maxR = 0;
  for (let l = minLag; l <= maxLag; ++l) if (r[l] > maxR) maxR = r[l];
  const peaks = [];
  for (let l = minLag; l <= maxLag; ++l) {
    const left = l > minLag ? r[l - 1] : -Infinity;
    const right = l < maxLag ? r[l + 1] : -Infinity;
    if (r[l] >= left && r[l] >= right) {
      const ym = l > minLag ? r[l - 1] : r[l];
      const yp = l < maxLag ? r[l + 1] : r[l];
      const den = ym - 2 * r[l] + yp;
      let delta = 0;
      if (Math.abs(den) > 1e-12) delta = clamp(0.5 * (ym - yp) / den, -0.5, 0.5);
      const lag = l + delta;
      const bpm = 60 / (lag * hopSec);
      if (bpm >= 45 && bpm <= 250) peaks.push({ bpm, r: r[l] });
    }
  }
  peaks.sort((a, b) => b.r - a.r);
  const top = peaks.filter((p) => p.r > Math.max(0.04, 0.22 * maxR)).slice(0, 8);
  const initial = [];
  const add = (bpm) => {
    if (!(bpm >= 40 && bpm <= 260)) return;
    if (initial.some((v) => Math.abs(v - bpm) < 0.25)) return;
    initial.push(bpm);
  };
  for (const p of top) add(p.bpm);
  // 上位の候補の半分・2/3・3/2・倍も探す。
  for (const p of top.slice(0, 4)) {
    add(p.bpm * 0.5);
    add(p.bpm * (2 / 3));
    add(p.bpm * 1.5);
    add(p.bpm * 2);
  }
  if (!initial.length) {
    // 明確な山がない時も、一番高いラグを 1 つだけ試す。
    let bestLag = minLag;
    for (let l = minLag; l <= maxLag; ++l) if (r[l] > r[bestLag]) bestLag = l;
    initial.push(60 / (bestLag * hopSec));
  }
  return { initial, maxR, r };
}

function envSampleMax(env, t, hopSec, halfWindowSec = 0.006) {
  const n = env.length;
  const c = t / hopSec - 0.5;
  const w = Math.max(0, Math.round(halfWindowSec / hopSec));
  const i0 = Math.max(0, Math.floor(c) - w);
  const i1 = Math.min(n - 1, Math.ceil(c) + w);
  let best = 0;
  for (let i = i0; i <= i1; ++i) if (env[i] > best) best = env[i];
  return best;
}

function beatAlternation(env, tStart, tEnd, P, phase, hopSec) {
  let n = Math.ceil((tStart - phase) / P);
  let even = 0, odd = 0, ce = 0, co = 0;
  const strengths = [];
  for (let k = n; ; ++k) {
    const t = phase + k * P;
    if (t > tEnd) break;
    if (t < tStart) continue;
    const v = envSampleMax(env, t, hopSec, 0.006);
    strengths.push(v);
    if (k & 1) { odd += v; co++; } else { even += v; ce++; }
  }
  const me = ce ? even / ce : 0;
  const mo = co ? odd / co : 0;
  return {
    diff: Math.abs(me - mo),
    mean: (me + mo) / 2,
    count: strengths.length,
    strengths,
  };
}

function sampleGridFeatures(prep, bpm, phase, startFrame) {
  const P = 60 / bpm;
  const { envLow, envMid, envHigh, envAll, activeStart, activeEnd, hopSec } = prep;
  const start = startFrame === undefined ? activeStart : Math.min(activeEnd, Math.max(activeStart, startFrame));
  const tStart = start * hopSec;
  const tEnd = activeEnd * hopSec;
  const bands = { low: envLow, mid: envMid, high: envHigh, all: envAll };
  // 拍の上 (0)、半分 (1/2)、1/4 (1/4, 3/4)、1/3 (1/3, 2/3) を測る。
  const fracs = [0, 0.5, 0.25, 0.75, 1 / 3, 2 / 3];
  const sums = {};
  const even = {};
  const odd = {};
  const counts = { even: 0, odd: 0 };
  for (const key of Object.keys(bands)) {
    sums[key] = [0, 0, 0, 0, 0, 0];
    even[key] = 0; odd[key] = 0;
  }
  let beats = 0;
  const strengths = [];
  const first = Math.ceil((tStart - phase) / P);
  for (let k = first; ; ++k) {
    const t = phase + k * P;
    if (t > tEnd) break;
    if (t < tStart) continue;
    beats++;
    for (let fi = 0; fi < fracs.length; ++fi) {
      const tt = t + fracs[fi] * P;
      for (const key of Object.keys(bands)) {
        sums[key][fi] += envSampleMax(bands[key], tt, hopSec, 0.008);
      }
    }
    for (const key of Object.keys(bands)) {
      const v = envSampleMax(bands[key], t, hopSec, 0.006);
      if (k & 1) odd[key] += v; else even[key] += v;
    }
    if (k & 1) counts.odd++; else counts.even++;
    strengths.push(
      envSampleMax(envLow, t, hopSec, 0.006)
      + 0.6 * envSampleMax(envMid, t, hopSec, 0.006)
      + 0.25 * envSampleMax(envHigh, t, hopSec, 0.006),
    );
  }
  const nb = Math.max(1, beats);
  const mean = (key, fi) => sums[key][fi] / nb;
  const altDiff = (key) => {
    const me = counts.even ? even[key] / counts.even : 0;
    const mo = counts.odd ? odd[key] / counts.odd : 0;
    return Math.abs(me - mo);
  };
  // 4 拍・8 拍のまとまりで、拍ごとの強さの形が同じようにくり返すか。
  const lagCorr = (lag) => {
    const n = strengths.length;
    if (n <= lag + 3) return 0;
    const m = n - lag;
    let ma = 0, mb = 0;
    for (let i = 0; i < m; ++i) { ma += strengths[i]; mb += strengths[i + lag]; }
    ma /= m; mb /= m;
    let num = 0, da = 0, db = 0;
    for (let i = 0; i < m; ++i) {
      const x = strengths[i] - ma, y = strengths[i + lag] - mb;
      num += x * y; da += x * x; db += y * y;
    }
    const den = Math.sqrt(da * db);
    return den > 1e-12 ? num / den : 0;
  };
  const rep4 = lagCorr(4);
  const rep8 = lagCorr(8);
  return {
    beats,
    lowBeat: mean('low', 0), lowHalf: mean('low', 1),
    lowQ1: mean('low', 2), lowQ3: mean('low', 3),
    lowT1: mean('low', 4), lowT2: mean('low', 5),
    midBeat: mean('mid', 0), midHalf: mean('mid', 1),
    midT1: mean('mid', 4), midT2: mean('mid', 5),
    highBeat: mean('high', 0), highHalf: mean('high', 1),
    highT1: mean('high', 4), highT2: mean('high', 5),
    allBeat: mean('all', 0), allHalf: mean('all', 1),
    altLow: altDiff('low'), altMid: altDiff('mid'),
    altHigh: altDiff('high'), altAll: altDiff('all'),
    rep4, rep8,
  };
}

function acfAt(r, bpm, hopSec) {
  if (!r || !r.length || !(bpm > 0)) return 0;
  const lag = 60 / (bpm * hopSec);
  const l0 = Math.floor(lag);
  if (l0 < 0 || l0 + 1 >= r.length) return 0;
  const f = lag - l0;
  const a = Number.isFinite(r[l0]) ? r[l0] : 0;
  const b = Number.isFinite(r[l0 + 1]) ? r[l0 + 1] : 0;
  return a * (1 - f) + b * f;
}

function bandAcfScore(acfData, bpm) {
  if (!acfData) return 0;
  const { all, low, mid, high, hopSec } = acfData;
  return 0.60 * acfAt(all, bpm, hopSec)
    + 0.15 * acfAt(low, bpm, hopSec)
    + 0.15 * acfAt(mid, bpm, hopSec)
    + 0.10 * acfAt(high, bpm, hopSec);
}

function scoreTempoCandidate(prep, bpm, phaseHint, acfData, startFrame) {
  const P = 60 / bpm;
  const { envAll, activeStart, activeEnd, hopSec } = prep;
  let phase = phaseHint;
  if (phase === undefined || phase === null || !Number.isFinite(phase)) {
    const pAll = foldProfile(envAll, activeStart, activeEnd, P, hopSec, 240);
    phase = profilePeak(pAll, P).phase;
  }
  const f = sampleGridFeatures(prep, bpm, phase, startFrame);
  // 拍の強さ、拍と拍の間の差、低音・中音・高音の並び。
  // 低音と中音を主に、高音は補助として見る。
  const beatStrength = f.lowBeat + 0.6 * f.midBeat + 0.25 * f.highBeat;
  const halfStrength = f.lowHalf + 0.6 * f.midHalf + 0.25 * f.highHalf;
  const thirdStrength = (f.lowT1 + f.lowT2) * 0.5
    + 0.6 * (f.midT1 + f.midT2) * 0.5
    + 0.25 * (f.highT1 + f.highT2) * 0.5;
  const between = beatStrength - halfStrength;
  // 3 つずつの刻み (2/3 倍・1.5 倍) を、間の 1/3・2/3 の位置の音と比べる。
  // 間にも拍と同じくらい音があるなら、本当はもっと細かい刻みかもしれない。
  const thirdContrast = beatStrength - thirdStrength;
  // 拍の間に 1/3・2/3 の位置にも強い音がある時は、候補が遅すぎるとして引く。
  const thirdPenalty = Math.max(0, thirdStrength - 0.5 * beatStrength);
  // 4 拍・8 拍のまとまりで強弱の形がくり返すか。
  const barRepeat = Math.max(0, 0.5 * (f.rep4 + f.rep8));
  // 繰り返しの間隔の証拠 (自己相関)。
  let acf = 0;
  let octavePenalty = 0;
  let ratioPenalty = 0;
  if (acfData) {
    acf = bandAcfScore(acfData, bpm);
    const fast = bandAcfScore(acfData, bpm * 2);
    const slow = bandAcfScore(acfData, bpm * 0.5);
    octavePenalty = Math.max(0, fast - acf) + Math.max(0, slow - acf);
    for (const ratio of [0.5, 2 / 3, 1.5, 2]) {
      const other = bandAcfScore(acfData, bpm * ratio);
      if (other > acf) ratioPenalty += other - acf;
    }
  }
  // 拍ごとの強さが交互に大きく違う時は、細かい方 (倍) を取り違えやすい。
  const alternation = f.altAll;
  const score = 1.6 * beatStrength + 1.0 * between + 2.4 * acf
    - 2.0 * octavePenalty - 2.0 * alternation - 1.5 * thirdPenalty;

  return {
    bpm, phase, score,
    features: {
      ...f,
      beatStrength,
      halfStrength,
      thirdStrength,
      between,
      thirdContrast,
      thirdPenalty,
      barRepeat,
      acf,
      octavePenalty,
      ratioPenalty,
      score,
    },
  };
}

// 拍の候補の点数を、頭の測る位置を少しずつずらして足し合わせる。
// 位相は元の候補と半拍ずらした候補の両方を試し、良い方を残す。
// 音のスペクトルなど、重い計算は呼び出し側で使い回す。
function scoreTempoRobust(prep, bpm, phaseHint, acfData) {
  const P = 60 / bpm;
  const phases = [];
  if (phaseHint === undefined || phaseHint === null || !Number.isFinite(phaseHint)) {
    const pAll = foldProfile(prep.envAll, prep.activeStart, prep.activeEnd, P, prep.hopSec, 240);
    const ph = profilePeak(pAll, P).phase;
    phases.push(ph, mod(ph + P * 0.5, P));
  } else {
    phases.push(phaseHint, mod(phaseHint + P * 0.5, P));
  }
  let best = null;
  for (const ph of phases) {
    let sum = 0;
    let last = null;
    for (const shift of MEASURE_SHIFTS) {
      const sc = scoreTempoCandidate(prep, bpm, ph, acfData, prep.activeStart + shift);
      sum += sc.score;
      last = sc;
    }
    const avg = sum / MEASURE_SHIFTS.length;
    if (!best || avg > best.score) {
      best = { ...last, score: avg, phase: ph };
      best.features.score = avg;
    }
  }
  return best;
}

function computeSpectralFrames(samples12k, sr12) {
  const sr = CHROMA_RATE;
  const x = downsample(samples12k, sr12, sr);
  const N = CHROMA_FFT;
  const hop = N / 2;
  const plan = getFftPlan(N);
  const win = new Float64Array(N);
  for (let i = 0; i < N; ++i) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1));
  const frames = [];
  const half = N / 2;
  const n = x.length;
  for (let start = 0; start + N <= n; start += hop) {
    for (let i = 0; i < N; ++i) {
      const idx = start + i;
      const v = idx < n ? x[idx] : 0;
      plan.re[i] = v * win[i];
      plan.im[i] = 0;
    }
    fft(plan);
    const mags = new Float32Array(half + 1);
    let energy = 0;
    for (let k = 0; k <= half; ++k) {
      const m = Math.hypot(plan.re[k], plan.im[k]);
      mags[k] = m;
      energy += m * m;
    }
    frames.push({
      time: (start + half) / sr,
      energy,
      mags,
    });
  }
  return { frames, sr, N };
}

function estimateTuning(spec) {
  const { frames, sr, N } = spec;
  const minBin = Math.max(2, Math.floor(70 * N / sr));
  const maxBin = Math.min(N / 2 - 2, Math.floor(2000 * N / sr));
  let s = 0, c = 0, total = 0;
  for (const fr of frames) {
    const mags = fr.mags;
    let fmax = 0;
    for (let k = minBin; k <= maxBin; ++k) if (mags[k] > fmax) fmax = mags[k];
    if (!(fmax > 1e-9)) continue;
    const thr = fmax * 0.04;
    for (let k = minBin + 1; k < maxBin; ++k) {
      const m = mags[k];
      if (m < thr) continue;
      if (!(m > mags[k - 1] && m >= mags[k + 1])) continue;
      const a = Math.log(mags[k - 1] + 1e-12);
      const b = Math.log(m + 1e-12);
      const cc = Math.log(mags[k + 1] + 1e-12);
      const den = a - 2 * b + cc;
      let delta = 0;
      if (Math.abs(den) > 1e-12) delta = clamp(0.5 * (a - cc) / den, -0.5, 0.5);
      const freq = (k + delta) * sr / N;
      if (freq < 70 || freq > 2000) continue;
      const cents = 1200 * Math.log2(freq / 440);
      const dev = cents - 100 * Math.round(cents / 100);
      const w = Math.sqrt(m);
      const ang = 2 * Math.PI * dev / 100;
      s += w * Math.sin(ang);
      c += w * Math.cos(ang);
      total += w;
    }
  }
  if (!(total > 0)) return { cents: 0, coherence: 0 };
  const coherence = Math.hypot(s, c) / total;
  let cents = Math.atan2(s, c) / (2 * Math.PI) * 100;
  if (!Number.isFinite(cents)) cents = 0;
  // -50〜50 cent に収める。
  cents = mod(cents + 50, 100) - 50;
  return { cents, coherence };
}

function computeFrameChroma(spec, tuningCents) {
  const { frames, sr, N } = spec;
  const minBin = Math.max(2, Math.floor(50 * N / sr));
  const maxBin = Math.min(N / 2 - 1, Math.floor(2500 * N / sr));
  const bassMaxBin = Math.min(N / 2 - 1, Math.floor(250 * N / sr));
  const out = [];
  const shift = tuningCents / 100;
  for (const fr of frames) {
    const mags = fr.mags;
    const chroma = new Float64Array(12);
    const bass = new Float64Array(12);
    for (let k = minBin; k <= maxBin; ++k) {
      const m = mags[k];
      if (!(m > 0)) continue;
      const freq = k * sr / N;
      const midi = 69 + 12 * Math.log2(freq / 440) - shift;
      const pc = mod(Math.round(midi), 12);
      const w = m * m;
      chroma[pc] += w;
      if (k <= bassMaxBin) bass[pc] += w;
    }
    let sum = 0;
    for (let i = 0; i < 12; ++i) sum += chroma[i];
    if (sum > 0) for (let i = 0; i < 12; ++i) chroma[i] /= sum;
    let bsum = 0;
    for (let i = 0; i < 12; ++i) bsum += bass[i];
    if (bsum > 0) for (let i = 0; i < 12; ++i) bass[i] /= bsum;
    out.push({ time: fr.time, energy: fr.energy, chroma, bass });
  }
  return out;
}

function chromaAtBeat(samples12k, sr12, time, tuningCents) {
  const N = BEAT_CHROMA_FFT;
  const plan = getFftPlan(N);
  const center = Math.round((time + 0.06) * sr12);
  const start = center - N / 2;
  for (let i = 0; i < N; ++i) {
    const idx = start + i;
    const v = (idx >= 0 && idx < samples12k.length) ? samples12k[idx] : 0;
    const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1));
    plan.re[i] = v * w;
    plan.im[i] = 0;
  }
  fft(plan);
  const minBin = Math.max(2, Math.floor(100 * N / sr12));
  const maxBin = Math.min(N / 2 - 1, Math.floor(2500 * N / sr12));
  const chroma = new Float64Array(12);
  const shift = tuningCents / 100;
  for (let k = minBin; k <= maxBin; ++k) {
    const m = Math.hypot(plan.re[k], plan.im[k]);
    if (!(m > 0)) continue;
    const freq = k * sr12 / N;
    const midi = 69 + 12 * Math.log2(freq / 440) - shift;
    const pc = mod(Math.round(midi), 12);
    chroma[pc] += m * m;
  }
  let sum = 0;
  for (let i = 0; i < 12; ++i) sum += chroma[i];
  if (sum > 0) for (let i = 0; i < 12; ++i) chroma[i] /= sum;
  return chroma;
}

function chromaDistance(a, b) {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < 12; ++i) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const den = Math.sqrt(na * nb);
  if (!(den > 1e-12)) return 0;
  return Math.max(0, 1 - dot / den);
}

// 曲の最初の強い音の時刻。弱い拾い音 (1拍目の前の短い音) は
// 近くの最大値の 0.9 倍・最低 0.6 を超えるものだけを強い音とする。
function findFirstStrongTime(prep) {
  const { envAll, activeStart, activeEnd, hopSec } = prep;
  if (activeEnd - activeStart < 4) return null;
  const vals = envAll.slice(activeStart, activeEnd);
  const p99 = percentile(vals, 0.99);
  const thr = Math.max(0.6, p99 * 0.9);
  for (let i = activeStart; i < activeEnd; ++i) {
    if (envAll[i] >= thr) {
      let j = i;
      const end = Math.min(activeEnd - 1, i + 8);
      for (let k = i; k <= end; ++k) if (envAll[k] > envAll[j]) j = k;
      return (j + 0.5) * hopSec;
    }
  }
  return null;
}

function findGridStart(prep, gridPhase, tStart) {
  const P = 60 / gridPhase.bpm;
  const firstK = Math.ceil((tStart - 0.06 - gridPhase.phase) / P);
  let t = gridPhase.phase + firstK * P;
  while (t < -0.03) t += P;
  if (t < 0) t += P;
  return t;
}

function downbeatGridScores(prep, samples12k, sr12, bpm, gridStart, tuningCents) {
  const P = 60 / bpm;
  const tEnd = prep.activeEnd * prep.hopSec;
  const beats = [];
  for (let n = 0; ; ++n) {
    const t = gridStart + n * P;
    if (t > tEnd + 0.02) break;
    if (t < -0.03) continue;
    beats.push(t);
  }
  if (beats.length < 4) return null;
  const beatChromas = [];
  for (const t of beats) {
    beatChromas.push(chromaAtBeat(samples12k, sr12, t, tuningCents));
  }
  const lowStrength = [];
  const changes = [];
  for (let i = 0; i < beats.length; ++i) {
    const t = beats[i];
    const low = envSampleMax(prep.envLow, t, prep.hopSec, 0.02);
    const lowAmp = envSampleMax(prep.ampLow, t + 0.03, prep.hopSec, 0.02);
    lowStrength.push(low + 0.25 * lowAmp);
    if (i === 0) changes.push(0);
    else changes.push(chromaDistance(beatChromas[i], beatChromas[i - 1]));
  }
  const sums = [0, 0, 0, 0];
  const counts = [0, 0, 0, 0];
  for (let i = 0; i < beats.length; ++i) {
    const r = i % 4;
    sums[r] += 1.0 * lowStrength[i] + 2.0 * changes[i];
    counts[r]++;
  }
  const scores = sums.map((s, i) => (counts[i] ? s / counts[i] : 0));
  return { scores };
}

function analyzeDownbeat(prep, samples12k, sr12, bpm, phase, beatOffset, tuningCents) {
  const P = 60 / bpm;
  const tStart = prep.activeStart * prep.hopSec;
  const altPhase = mod(phase + P * 0.5, P);
  const altStart = findGridStart(prep, { phase: altPhase, bpm }, tStart);
  const grids = [
    { start: beatOffset },
    { start: altStart },
  ];
  const firstStrong = findFirstStrongTime(prep);
  const bar = 4 * P;
  const tol = Math.max(0.05, 0.12 * P);
  const CUE_WEIGHT = 0.23;
  const cands = [];
  for (const g of grids) {
    const res = downbeatGridScores(prep, samples12k, sr12, bpm, g.start, tuningCents);
    if (!res) continue;
    const cueAt = (j) => {
      if (firstStrong === null) return { cue: 0, dist: Infinity };
      const off = g.start + j * P;
      let d = (off - firstStrong) % bar;
      if (d < 0) d += bar;
      const dist = Math.min(d, bar - d);
      return { cue: Math.max(0, 1 - dist / tol), dist };
    };
    let jBest = 0;
    let bestTotal = -Infinity;
    let bestCue = 0;
    let bestDist = Infinity;
    for (let j = 0; j < 4; ++j) {
      const c = cueAt(j);
      const total = res.scores[j] + CUE_WEIGHT * c.cue;
      if (total > bestTotal) {
        bestTotal = total;
        jBest = j;
        bestCue = c.cue;
        bestDist = c.dist;
      }
    }
    const sorted = res.scores.slice().sort((a, b) => b - a);
    const margin = sorted[0] > 0 ? (sorted[0] - sorted[1]) / (sorted[0] + 1e-9) : 0;
    const confidence = clamp(margin * 1.5, 0, 1);
    cands.push({
      offset: g.start + jBest * P,
      phaseIndex: jBest,
      scores: res.scores,
      confidence,
      rawBest: sorted[0],
      cueDist: bestDist,
      cue: bestCue,
    });
  }
  if (!cands.length) {
    return {
      offset: beatOffset, phaseIndex: 0, scores: [0, 0, 0, 0], confidence: 0,
    };
  }
  // 普通は元の拍の格子を使う。半拍ずらした格子は、元の格子が最初の強い音から
  // 半拍ずれていて、半拍ずらした格子が最初の強い音に合う時だけ採る。
  let best = cands[0];
  if (cands.length > 1) {
    const alt = cands[1];
    if (alt.cueDist <= tol && alt.cueDist < best.cueDist
      && alt.rawBest >= 0.93 * best.rawBest) {
      best = alt;
    }
  }
  let offset = best.offset;
  if (offset < 0) {
    offset = ((offset % bar) + bar) % bar;
  }
  return {
    offset,
    phaseIndex: best.phaseIndex,
    scores: best.scores,
    confidence: best.confidence,
  };
}

function normalizeChromaSum(v) {
  const out = new Float64Array(12);
  let s = 0;
  for (let i = 0; i < 12; ++i) s += v[i];
  if (s > 0) for (let i = 0; i < 12; ++i) out[i] = v[i] / s;
  return out;
}

function pearson(a, b) {
  let ma = 0, mb = 0;
  for (let i = 0; i < 12; ++i) { ma += a[i]; mb += b[i]; }
  ma /= 12; mb /= 12;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < 12; ++i) {
    const x = a[i] - ma, y = b[i] - mb;
    num += x * y; da += x * x; db += y * y;
  }
  const den = Math.sqrt(da * db);
  return den > 1e-12 ? num / den : 0;
}

function scoreKey(chroma, bass, endChroma, startChroma) {
  const results = [];
  for (let tonic = 0; tonic < 12; ++tonic) {
    for (const mode of ['major', 'minor']) {
      const tpl = KEY_PROFILES[mode];
      const align = (src) => {
        const out = new Float64Array(12);
        for (let i = 0; i < 12; ++i) out[i] = src[(tonic + i) % 12];
        return out;
      };
      const cg = pearson(align(chroma), tpl);
      const cb = pearson(align(bass), tpl);
      const ce = pearson(align(endChroma), tpl);
      const cs = pearson(align(startChroma), tpl);
      // 曲全体と低音を土台に、終わりの和音 (長調・短調の区別) と
      // 始めの 15% (途中で調の変わる曲でも最初の調を拾う) を足す。
      const score = 0.15 * cg + 0.15 * cb + 0.30 * ce + 0.40 * cs;
      results.push({
        tonic,
        mode,
        name: `${NOTE_NAMES[tonic]} ${mode}`,
        score,
      });
    }
  }
  results.sort((a, b) => b.score - a.score);
  return results;
}

// 中心の音から数えた短3度と長3度、短6度・短7度と長6度・長7度の強さの差。
// 正なら短調、負なら長調の手がかり。中心の音の 5 倍音は長3度に重なるので、
// 長3度から中心の音の 0.25 倍を引いて、倍音で長3度が強く出る分を弱める。
function modeEvidence(chroma, tonic) {
  const at = (step) => chroma[(tonic + step) % 12];
  const majorThird = Math.max(0, at(4) - 0.25 * at(0));
  return (at(3) - majorThird)
    + (at(8) - at(9))
    + (at(10) - at(11));
}

function analyzeKey(frames, activeStartTime, activeEndTime) {
  if (!frames.length) {
    return { keys: [], confidence: 0 };
  }
  let maxEnergy = 0;
  for (const f of frames) if (f.energy > maxEnergy) maxEnergy = f.energy;
  const eThr = maxEnergy * 1e-3;
  const global = new Float64Array(12);
  const bass = new Float64Array(12);
  const end = new Float64Array(12);
  const start = new Float64Array(12);
  let eCount = 0, sCount = 0;
  const endStart = Math.max(activeStartTime, activeEndTime - Math.min(4, Math.max(1.5, (activeEndTime - activeStartTime) * 0.08)));
  const startEnd = activeStartTime + (activeEndTime - activeStartTime) * 0.15;
  for (const f of frames) {
    if (!(f.energy >= eThr)) continue;
    if (f.time < activeStartTime - 0.5 || f.time > activeEndTime + 0.5) continue;
    for (let i = 0; i < 12; ++i) {
      global[i] += f.chroma[i];
      bass[i] += f.bass[i];
    }
    if (f.time >= endStart) {
      for (let i = 0; i < 12; ++i) end[i] += f.chroma[i];
      eCount++;
    }
    if (f.time <= startEnd) {
      for (let i = 0; i < 12; ++i) start[i] += f.chroma[i];
      sCount++;
    }
  }
  const g = normalizeChromaSum(global);
  const b = normalizeChromaSum(bass);
  const e = eCount ? normalizeChromaSum(end) : g;
  const s = sCount ? normalizeChromaSum(start) : g;
  const all = scoreKey(g, b, e, s);
  // 中心の音ごとに、メジャーとマイナーを 1 組にする。
  // 中心の音の順位は今までどおり 2 つの点の大きいほうで決め、
  // メジャー・マイナーは 3 度・6 度・7 度の強さで割り当てる。
  // 大きいほうの点を選んだモードに付けるので、1 番目と 2 番目は
  // 点の高いほうが先になる。
  const pairs = [];
  for (let tonic = 0; tonic < 12; ++tonic) {
    const major = all.find((k) => k.tonic === tonic && k.mode === 'major');
    const minor = all.find((k) => k.tonic === tonic && k.mode === 'minor');
    const ev = modeEvidence(g, tonic);
    const chosenIsMinor = ev >= 0;
    const chosen = chosenIsMinor ? minor : major;
    const other = chosenIsMinor ? major : minor;
    const hi = Math.max(major.score, minor.score);
    const lo = Math.min(major.score, minor.score);
    pairs.push({
      tonic,
      chosen: { ...chosen, score: hi },
      other: { ...other, score: lo },
    });
  }
  pairs.sort((a, b) => b.chosen.score - a.chosen.score);
  // 3 番目は、中心の音が違う中で一番点の高いもの。
  const third = pairs.length > 1 ? pairs[1].chosen : pairs[0].other;
  const ordered = [pairs[0].chosen, pairs[0].other, third];
  const top = ordered.map((k) => ({
    tonic: NOTE_NAMES[k.tonic],
    mode: k.mode,
    name: k.name,
    score: Number(k.score.toFixed(4)),
  }));
  const s0 = ordered[0].score;
  const s1 = Math.max(ordered[1].score, ordered[2].score);
  const conf = clamp(
    0.6 * clamp((s0 - s1) / 0.25, 0, 1) + 0.4 * clamp((s0 - 0.35) / 0.5, 0, 1),
    0, 1,
  );
  return { keys: top, confidence: conf };
}

function measureDrift(prep, bpm, phase) {
  const { envAll, activeStart, activeEnd, hopSec } = prep;
  const dur = (activeEnd - activeStart) * hopSec;
  const P = 60 / bpm;
  const nSec = clamp(Math.round(dur / 12), 2, 16);
  const secLen = (activeEnd - activeStart) / nSec;
  const raw = [];
  for (let s = 0; s < nSec; ++s) {
    const a = Math.round(activeStart + s * secLen);
    const b = Math.round(activeStart + (s + 1) * secLen);
    if (b - a < 16) continue;
    const prof = foldProfile(envAll, a, b, P, hopSec, 300);
    const pk = profilePeakNear(prof, P, phase, 0.22 * P);
    const startT = a * hopSec;
    const endT = b * hopSec;
    const midT = (startT + endT) / 2;
    // 曲全体の拍の格子から、この区間の拍がどれだけずれたか。
    const shift = wrapPeriod(pk.phase - phase, P);
    raw.push({ startT, endT, midT, shift, contrast: pk.contrast });
  }
  const sections = [];
  let maxShift = 0;
  let maxBpmDev = 0;
  for (let s = 0; s < raw.length; ++s) {
    const cur = raw[s];
    // 前後の区間との位相の傾きから、その区間の速さを出す。
    let localBpm = bpm;
    if (s > 0) {
      const prev = raw[s - 1];
      const dt = cur.midT - prev.midT;
      if (dt > 0) {
        const ds = wrapPeriod(cur.shift - prev.shift, P);
        const slope = ds / dt;
        localBpm = bpm / (1 + slope);
        if (!Number.isFinite(localBpm) || localBpm <= 0) localBpm = bpm;
      }
    } else if (raw.length > 1) {
      const next = raw[1];
      const dt = next.midT - cur.midT;
      if (dt > 0) {
        const ds = wrapPeriod(next.shift - cur.shift, P);
        const slope = ds / dt;
        localBpm = bpm / (1 + slope);
        if (!Number.isFinite(localBpm) || localBpm <= 0) localBpm = bpm;
      }
    }
    const bpmDev = Math.abs(localBpm - bpm);
    if (Math.abs(cur.shift) > maxShift) maxShift = Math.abs(cur.shift);
    if (bpmDev > maxBpmDev) maxBpmDev = bpmDev;
    sections.push({
      start: Number(cur.startT.toFixed(3)),
      end: Number(cur.endT.toFixed(3)),
      bpm: Number(localBpm.toFixed(4)),
      shift: Number(cur.shift.toFixed(4)),
    });
  }
  return {
    sections,
    maxShift: Number(maxShift.toFixed(4)),
    maxBpmDeviation: Number(maxBpmDev.toFixed(4)),
  };
}

export function analyzeSong(samples, sampleRate) {
  if (!samples || typeof samples.length !== 'number' || !(sampleRate > 0) || !Number.isFinite(sampleRate)) {
    return unknownResult('invalid input');
  }
  const n = samples.length;
  if (n < sampleRate * 2) return unknownResult('too short');
  const duration = n / sampleRate;

  // 全体の大きさをざっと見る。
  let maxAbs = 0, sumSq = 0;
  const step = Math.max(1, Math.floor(n / 20000));
  let cnt = 0;
  for (let i = 0; i < n; i += step) {
    const v = samples[i];
    if (!Number.isFinite(v)) continue;
    const a = Math.abs(v);
    if (a > maxAbs) maxAbs = a;
    sumSq += v * v;
    cnt++;
  }
  if (!(maxAbs > 1e-5) || !(sumSq > 0)) return unknownResult('silence');

  const prep = prepareOnsets(samples, sampleRate);
  if (!prep || prep.zero) return unknownResult('silence');

  const activeDur = (prep.activeEnd - prep.activeStart) * prep.hopSec;
  if (activeDur < 4) return unknownResult('too short');

  // 拍の無い持続音や雑音は、音量の変化がほとんど無い。
  const activeAmps = prep.ampTotal.slice(prep.activeStart, prep.activeEnd);
  if (activeAmps.length > 0) {
    const amp95 = percentile(activeAmps, 0.95);
    const amp20 = percentile(activeAmps, 0.20);
    if (amp20 > 1e-9 && amp95 < amp20 * 1.25) return unknownResult('no clear beat');
  }

  const { initial, maxR, r: acfAll } = buildTempoPool(prep.envAll, prep.activeStart, prep.activeEnd, prep.hopSec);
  if (!(maxR > 0.08)) return unknownResult('no clear beat');
  const acfData = {
    all: acfAll,
    low: computeAcf(prep.envLow, prep.activeStart, prep.activeEnd, prep.hopSec).r,
    mid: computeAcf(prep.envMid, prep.activeStart, prep.activeEnd, prep.hopSec).r,
    high: computeAcf(prep.envHigh, prep.activeStart, prep.activeEnd, prep.hopSec).r,
    hopSec: prep.hopSec,
  };

  // 候補を詰める。
  const refined = [];
  const addRefined = (bpm0) => {
    if (!(bpm0 >= 35 && bpm0 <= 320)) return;
    const r = refineCandidate(prep.envAll, prep.activeStart, prep.activeEnd, prep.hopSec, bpm0, 2);
    if (!(r.bpm > 0) || !Number.isFinite(r.bpm)) return;
    if (r.bpm < 35 || r.bpm > 320) return;
    if (refined.some((v) => Math.abs(v.bpm - r.bpm) < 0.05)) return;
    refined.push(r);
  };
  for (const b of initial) addRefined(b);
  // 上位候補の半分・2/3・3/2・倍も明示的に入れる。
  const base = refined.slice();
  for (const r of base) {
    for (const ratio of [0.5, 2 / 3, 1.5, 2]) {
      const b = r.bpm * ratio;
      if (b >= 35 && b <= 320) addRefined(b);
    }
  }
  if (!refined.length) return unknownResult('no clear beat');

  const scored = [];
  for (const r of refined) {
    if (!(r.bpm >= MIN_BPM && r.bpm <= MAX_BPM)) continue;
    scored.push(scoreTempoRobust(prep, r.bpm, r.phase, acfData));
  }
  if (!scored.length) return unknownResult('no clear beat');
  scored.sort((a, b) => b.score - a.score);
  const best = scored[0];

  // 半分・2/3・そのまま・3/2・倍の点数を同じ計算で比べる。
  const candList = RATIO_TYPES.map((rt) => ({
    type: rt.type,
    bpm: best.bpm * rt.ratio,
  }));
  const bpmCandidates = candList.map((c) => {
    const sc = scoreTempoRobust(prep, c.bpm, c.type === 'same' ? best.phase : null, acfData);
    return {
      type: c.type,
      bpm: c.bpm,
      score: Number(sc.score.toFixed(4)),
    };
  });

  const chosen = best;

  let bpm = chosen.bpm;
  let phase = chosen.phase;
  if (!(bpm > 0) || !Number.isFinite(bpm)) return unknownResult('no clear beat');
  const P = 60 / bpm;

  // 曲全体の折り返しの山で、拍の有無を見る。
  const profAll = foldProfile(prep.envAll, prep.activeStart, prep.activeEnd, P, prep.hopSec, 240);
  const pkAll = profilePeak(profAll, P);
  // 区間から詰めた位相を優先する。全体の山が裏拍を拾う曲があるため。
  phase = chosen.phase;

  // 拍の証拠がある位置を数える。
  const tStart = prep.activeStart * prep.hopSec;
  const tEnd = prep.activeEnd * prep.hopSec;
  const beatStrengths = [];
  const beatTimes = [];
  const firstN = Math.ceil((tStart - phase) / P) - 1;
  for (let n = firstN; ; ++n) {
    const t = phase + n * P;
    if (t > tEnd) break;
    if (t < -0.03) continue;
    beatTimes.push(t);
    beatStrengths.push(envSampleMax(prep.envAll, t, prep.hopSec, 0.008));
  }
  if (beatTimes.length < 4) return unknownResult('too few beats');
  const typical = percentile(beatStrengths, 0.6);
  const thrBeat = Math.max(0.08, typical * 0.25);
  let strongBeats = 0;
  for (const v of beatStrengths) if (v >= thrBeat) strongBeats++;
  const coverage = strongBeats / beatStrengths.length;
  if (coverage < 0.25 || typical < 0.05 || maxR < 0.12) return unknownResult('no clear beat');

  // 最初の拍: 拍の立ち上がりがある最初の拍から。
  let beatOffsetRaw = null;
  for (let i = 0; i < beatTimes.length; ++i) {
    if (beatTimes[i] >= tStart - 0.06 && beatTimes[i] >= -0.03 && beatStrengths[i] >= thrBeat) {
      beatOffsetRaw = beatTimes[i];
      break;
    }
  }
  if (beatOffsetRaw === null) beatOffsetRaw = beatTimes[0];
  const beatOffset = Math.max(0, beatOffsetRaw);

  // 整数に寄せた時の曲の最後のずれ。
  const nearestInt = Math.round(bpm);
  const beatsSpan = Math.max(1, (tEnd - beatOffset) / P);
  const driftInt = Math.abs(60 / nearestInt - 60 / bpm) * beatsSpan;
  const integerBpm = (nearestInt >= 1 && driftInt < 0.01) ? nearestInt : null;

  // ずれとテンポの揺れ。
  const driftMeasured = measureDrift(prep, bpm, phase);
  const steady = !(driftMeasured.maxBpmDeviation > 0.6 || driftMeasured.maxShift > 0.04);
  const drift = { steady, ...driftMeasured };

  // 音のスペクトルから調律のずれと和音を取り出す。
  const samples12k = downsample(samples, sampleRate, ANALYSIS_RATE);
  const spec = computeSpectralFrames(samples12k, ANALYSIS_RATE);
  const tuning = estimateTuning(spec);
  const tuningCents = (tuning.coherence > 0.05 && Number.isFinite(tuning.cents)) ? tuning.cents : 0;
  const frames = computeFrameChroma(spec, tuningCents);

  const downbeat = analyzeDownbeat(prep, samples12k, ANALYSIS_RATE, bpm, phase, beatOffsetRaw, tuningCents);

  // 調は、全体・低音・終わり・始めの 15% を合わせて見る。
  const keyResult = analyzeKey(frames, tStart, tEnd);

  const bpmConfidence = clamp(
    0.45 * clamp(maxR / 0.5, 0, 1)
    + 0.35 * clamp(pkAll.contrast / 0.6, 0, 1)
    + 0.20 * clamp(coverage / 0.7, 0, 1),
    0, 1,
  );

  return {
    status: 'ok',
    reason: null,
    bpm,
    integerBpm,
    bpmCandidates,
    beatOffset,
    downbeat: {
      offset: downbeat.offset,
      phaseIndex: downbeat.phaseIndex,
      scores: downbeat.scores.map((v) => Number(v.toFixed(4))),
    },
    drift,
    keys: keyResult.keys,
    tuningCents: Number(tuningCents.toFixed(2)),
    confidence: {
      bpm: Number(bpmConfidence.toFixed(4)),
      downbeat: Number(downbeat.confidence.toFixed(4)),
      key: Number(keyResult.confidence.toFixed(4)),
    },
  };
}

export default analyzeSong;
export { prepareOnsets, buildTempoPool, refineCandidate, scoreTempoCandidate, computeAcf, computeSpectralFrames, estimateTuning, computeFrameChroma, scoreKey, normalizeChromaSum, pearson, analyzeDownbeat, findFirstStrongTime, findGridStart, downbeatGridScores };
