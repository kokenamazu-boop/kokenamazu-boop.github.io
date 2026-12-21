// SPDX-License-Identifier: MIT
// Copyright (c) 2026 nama_freeze contributors
// 元のファイル: source/FreezeEngine.cs (nama_freeze v0.2.0)
// 元のファイル: source/PitchSnap.cs (PitchResampler) (nama_freeze v0.2.0)
//
// nama_freeze v0.2.0 のフリーズ (FreezeEngine.Render / RenderForPitch) と、
// 音の高さを変えるための補間 (PitchResampler.Convert、窓付き sinc) を
// JavaScript へ移したもの。MIT ライセンス。全文は LICENSE-nama_freeze.txt。
// 計算と既定値は元のまま (位置 0 秒、長さ 5 秒、取り込み幅 60ms、フェード 8ms、
// 音量の上限 4 倍・最大 0.98、窓の選び方など)。
// ブラウザ (Web Worker を含む) と Node の両方で動く。外部への依存は無い。
//
// 元のプログラムと違うのは、次の入力で例外にせず結果を返す所だけ:
//   - 無音に近い位置 (元の音と同じ長さの 0 の音を返す)
//   - 0.1 秒未満の長さや 32 サンプル未満の入力 (そのまま計算する)
//   - 範囲外の位置 (0〜音声の長さに丸める)、NaN/Infinity (0 として読む)
// 通常の入力では計算も既定値も元の C# と同じ。

const TWO_PI = 2 * Math.PI;
const RESAMPLE_RADIUS = 24;
const RESAMPLE_PHASES = 2048;

function f32(x) {
  return Math.fround(x);
}

function finiteNumber(v, fallback) {
  return Number.isFinite(v) ? v : fallback;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// C# の Math.Round (既定の銀行丸め) と同じ。
function roundHalfEven(x) {
  if (!Number.isFinite(x)) return 0;
  const f = Math.floor(x);
  const d = x - f;
  if (d < 0.5) return f;
  if (d > 0.5) return f + 1;
  return (f % 2 === 0) ? f : f + 1;
}

function safe(value) {
  return Number.isFinite(value) ? value : 0;
}

function isSampleVector(v) {
  return ArrayBuffer.isView(v)
    ? !(v instanceof DataView)
    : Array.isArray(v) && (v.length === 0 || typeof v[0] === 'number');
}

// 入力を Float32Array のチャンネル配列にする。C# の float[] と同じ精度にそろえる。
function toChannelList(channels) {
  let list;
  if (!channels) list = [new Float32Array(0)];
  else if (isSampleVector(channels)) list = [channels];
  else list = Array.from(channels).filter((c) => c != null);
  if (list.length === 0) list = [new Float32Array(0)];
  const lengths = list.map((c) => c.length | 0);
  const frames = lengths.reduce((a, b) => Math.max(a, b), 0);
  return list.map((c) => {
    const out = new Float32Array(frames);
    const n = Math.min(frames, c.length | 0);
    for (let i = 0; i < n; ++i) out[i] = f32(c[i]);
    return out;
  });
}

// FreezeEngine.cs の FFT。
function fft(real, imag, inverse) {
  const n = real.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; (j & bit) !== 0; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let v = real[i]; real[i] = real[j]; real[j] = v;
      v = imag[i]; imag[i] = imag[j]; imag[j] = v;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = (inverse ? 2 : -2) * Math.PI / len;
    const rootRe = Math.cos(angle);
    const rootIm = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let wr = 1;
      let wi = 0;
      for (let j = 0; j < len / 2; j++) {
        const a = i + j;
        const b = a + len / 2;
        const vr = real[b] * wr - imag[b] * wi;
        const vi = real[b] * wi + imag[b] * wr;
        real[b] = real[a] - vr;
        imag[b] = imag[a] - vi;
        real[a] += vr;
        imag[a] += vi;
        const next = wr * rootRe - wi * rootIm;
        wi = wr * rootIm + wi * rootRe;
        wr = next;
      }
    }
  }
  if (inverse) {
    for (let i = 0; i < n; i++) {
      real[i] /= n;
      imag[i] /= n;
    }
  }
}

function readFrame(input, center, window, real) {
  const n = window.length;
  let mean = 0;
  let weight = 0;
  for (let i = 0; i < n; i++) {
    const ix = center - (n >> 1) + i;
    if (ix >= 0 && ix < input.length) {
      mean += safe(input[ix]) * window[i];
      weight += window[i];
    }
  }
  mean /= Math.max(1e-12, weight);
  for (let i = 0; i < n; i++) {
    const ix = center - (n >> 1) + i;
    real[i] = (ix >= 0 && ix < input.length ? safe(input[ix]) - mean : 0) * window[i];
  }
}

function findPeaks(strength) {
  const peaks = [];
  let max = 0;
  for (let i = 1; i < strength.length - 1; i++) max = Math.max(max, strength[i]);
  for (let i = 1; i < strength.length - 1; i++) {
    if (strength[i] > max * 1e-12 && strength[i] >= strength[i - 1] && strength[i] > strength[i + 1]) {
      peaks.push(i);
    }
  }
  if (peaks.length === 0) peaks.push(1);
  return peaks;
}

function wrap(angle) {
  return angle - TWO_PI * Math.floor((angle + Math.PI) / TWO_PI);
}

function zeroOutput(channels, count, meta) {
  const out = channels.map(() => new Float32Array(count));
  return {
    channels: out,
    samples: out[0],
    sampleRate: meta.sampleRate,
    frames: count,
    seconds: count / meta.sampleRate,
    gain: 1.0,
    analysisSamples: meta.analysisSamples,
    position: meta.position,
    windowMs: meta.windowMs,
    silent: true,
  };
}

// FreezeEngine.RenderCore の写し。内部用。
function renderFreezeCore(channelsInput, sampleRateInput, options) {
  const opts = options || {};
  const source = toChannelList(channelsInput);
  const framesInput = source[0].length;
  const sr = clamp(finiteNumber(Number(sampleRateInput), 48000), 8000, 192000);
  const duration = framesInput / sr;
  const position = clamp(finiteNumber(Number(opts.position), 0), 0, duration);
  const secondsRaw = finiteNumber(Number(opts.seconds), 5);
  const seconds = clamp(secondsRaw, 0, 120);
  const windowMs = clamp(finiteNumber(Number(opts.windowMs), 60), 20, 150);
  const applyFade = opts.applyFade !== false;
  const channelCount = source.length;

  let count = roundHalfEven(seconds * sr);
  if (opts.framesOverride != null && opts.framesOverride > 0) {
    count = Math.trunc(opts.framesOverride);
  }
  if (count < 0) count = 0;
  // 元のプログラムの上限 (2400 万サンプル) を超える時は切り詰める。
  const maxFrames = Math.floor(24000000 / Math.max(1, channelCount));
  if (count > maxFrames) count = maxFrames;

  let n = 256;
  const desired = sr * windowMs / 1000.0;
  while (n < desired && n < 32768) n <<= 1;
  if (n > 256 && desired < n / Math.SQRT2) n >>= 1;
  const hop = n / 4;
  const bins = n / 2 + 1;
  const meta = { sampleRate: sr, analysisSamples: n, position, windowMs };

  if (framesInput <= 0 || count <= 0) {
    return zeroOutput(source, count, meta);
  }

  const center = Math.min(framesInput - 1, Math.max(0, Math.trunc(roundHalfEven(position * sr))));
  const window = new Float64Array(n);
  for (let i = 0; i < n; i++) window[i] = 0.5 - 0.5 * Math.cos(TWO_PI * i / n);

  const magnitude = [];
  const phase = [];
  const previousPhase = [];
  const strength = new Float64Array(bins);
  let sourceEnergy = 0;
  let sourceWeight = 0;

  for (let c = 0; c < channelCount; c++) {
    const input = source[c];
    const real = new Float64Array(n);
    const imag = new Float64Array(n);
    readFrame(input, center - hop, window, real);
    fft(real, imag, false);
    const prev = new Float64Array(bins);
    for (let k = 0; k < bins; k++) prev[k] = Math.atan2(imag[k], real[k]);
    previousPhase.push(prev);

    readFrame(input, center, window, real);
    imag.fill(0);
    fft(real, imag, false);
    const mag = new Float64Array(bins);
    const ph = new Float64Array(bins);
    for (let k = 0; k < bins; k++) {
      mag[k] = Math.sqrt(real[k] * real[k] + imag[k] * imag[k]);
      ph[k] = Math.atan2(imag[k], real[k]);
      strength[k] += mag[k] * mag[k];
    }
    magnitude.push(mag);
    phase.push(ph);

    // Match local energy, rather than normalising all inputs to full volume.
    let mean = 0;
    let meanWeight = 0;
    for (let i = 0; i < n; i++) {
      const ix = center - (n >> 1) + i;
      if (ix >= 0 && ix < framesInput) {
        mean += safe(input[ix]) * window[i];
        meanWeight += window[i];
      }
    }
    mean /= Math.max(1e-12, meanWeight);
    for (let i = 0; i < n; i++) {
      const ix = center - (n >> 1) + i;
      if (ix < 0 || ix >= framesInput) continue;
      const s = safe(input[ix]) - mean;
      const w = window[i] * window[i];
      sourceEnergy += s * s * w;
      sourceWeight += w;
    }
    mag[0] = 0;
    mag[bins - 1] = 0;
  }

  const sourceRms = Math.sqrt(sourceEnergy / Math.max(1e-12, sourceWeight));
  if (sourceRms < 0.000001) {
    return zeroOutput(source, count, meta);
  }

  const peaks = findPeaks(strength);
  const owner = new Int32Array(bins);
  let peakIndex = 0;
  for (let k = 0; k < bins; k++) {
    while (peakIndex + 1 < peaks.length && k > (peaks[peakIndex] + peaks[peakIndex + 1]) / 2.0) {
      peakIndex++;
    }
    owner[k] = peaks[peakIndex];
  }
  const omega = new Float64Array(bins);
  const initialPhase = new Float64Array(bins);
  for (const p of peaks) {
    let refChannel = 0;
    for (let c = 1; c < channelCount; c++) {
      if (magnitude[c][p] > magnitude[refChannel][p]) refChannel = c;
    }
    const expected = TWO_PI * p / n;
    omega[p] = expected + wrap(phase[refChannel][p] - previousPhase[refChannel][p] - expected * hop) / hop;
    initialPhase[p] = phase[refChannel][p];
  }

  const output = [];
  for (let c = 0; c < channelCount; c++) output.push(new Float32Array(count));
  const weights = new Float32Array(count);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const frameCount = Math.trunc((count + n + hop - 1) / hop);
  let frame = 0;
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;

  // Pre-roll supplies a complete overlap pattern from the first output sample.
  for (let start = -n + hop; start < count; start += hop) {
    for (let c = 0; c < channelCount; c++) {
      re.fill(0);
      im.fill(0);
      for (let k = 1; k < bins - 1; k++) {
        const p = owner[k];
        const theta = initialPhase[p] + wrap(omega[p] * start) + wrap(phase[c][k] - initialPhase[p]);
        re[k] = magnitude[c][k] * Math.cos(theta);
        im[k] = magnitude[c][k] * Math.sin(theta);
        re[n - k] = re[k];
        im[n - k] = -im[k];
      }
      fft(re, im, true);
      const from = Math.max(0, -start);
      const to = Math.min(n, count - start);
      for (let i = from; i < to; i++) {
        const idx = start + i;
        output[c][idx] = f32(output[c][idx] + f32(re[i] * window[i]));
      }
    }
    const a = Math.max(0, -start);
    const b = Math.min(n, count - start);
    for (let i = a; i < b; i++) {
      const idx = start + i;
      weights[idx] = f32(weights[idx] + f32(window[i] * window[i]));
    }
    frame++;
    if (onProgress && frame % 24 === 0) {
      onProgress(Math.min(92, Math.trunc(92 * frame / Math.max(1, frameCount))));
    }
  }

  let outputEnergy = 0;
  let peak = 0;
  for (let c = 0; c < channelCount; c++) {
    for (let i = 0; i < count; i++) {
      const value = output[c][i] / Math.max(1e-12, weights[i]);
      outputEnergy += value * value;
      peak = Math.max(peak, Math.abs(value));
      output[c][i] = f32(value);
    }
  }
  const outputRms = Math.sqrt(outputEnergy / (count * channelCount));
  let gain = Math.min(4, sourceRms / Math.max(1e-12, outputRms));
  if (peak * gain > 0.98) gain = 0.98 / peak;
  const fade = Math.min(Math.trunc(count / 4), Math.max(1, Math.trunc(0.008 * sr)));
  for (let c = 0; c < channelCount; c++) {
    for (let i = 0; i < count; i++) {
      let fadeGain = 1;
      if (applyFade && fade > 0) {
        if (i < fade) fadeGain *= 0.5 - 0.5 * Math.cos(Math.PI * i / fade);
        if (i >= count - fade) fadeGain *= 0.5 - 0.5 * Math.cos(Math.PI * (count - 1 - i) / fade);
      }
      output[c][i] = f32(output[c][i] * gain * fadeGain);
    }
  }
  if (onProgress) onProgress(100);

  return {
    channels: output,
    samples: output[0],
    sampleRate: sr,
    frames: count,
    seconds: count / sr,
    gain,
    analysisSamples: n,
    position,
    windowMs,
    silent: false,
  };
}

// 公開 API: freeze(channels, sampleRate, { position, seconds, windowMs })
// channels はモノラルの Float32Array か、[モノラル] / [左, 右] の配列。
// 返り値の channels は入力と同じチャンネル数の Float32Array で、長さは
// Math.Round(seconds * sampleRate) サンプルちょうど。
function freeze(channels, sampleRate, options = {}) {
  return renderFreezeCore(channels, sampleRate, {
    position: options.position,
    seconds: options.seconds,
    windowMs: options.windowMs,
    applyFade: true,
  });
}

// PitchSnap.cs の PitchResampler.Convert の写し。
// 窓付き sinc の多相表 (半径 24、2048 相) で、長さ frames サンプルちょうどに
// 高さを ratio 倍にする。声の感じも一緒に変わる。元と同じ 8ms のフェードと
// 0.98 を超える時の全体低減を入れる。
function resamplePitch(channelsInput, sampleRateInput, ratioInput, framesInput, options = {}) {
  const source = toChannelList(channelsInput);
  const sr = clamp(finiteNumber(Number(sampleRateInput), 48000), 8000, 192000);
  const ratio = finiteNumber(Number(ratioInput), 1) > 0 ? Number(ratioInput) : 1;
  let frames = Math.trunc(finiteNumber(Number(framesInput), 0));
  if (frames < 0) frames = 0;
  const channelCount = source.length;
  const maxFrames = Math.floor(24000000 / Math.max(1, channelCount));
  if (frames > maxFrames) frames = maxFrames;

  const phases = RESAMPLE_PHASES;
  const radius = RESAMPLE_RADIUS;
  const taps = 2 * radius;
  const table = new Array(phases + 1);
  const cutoff = 1 / Math.max(1, ratio);
  for (let phase = 0; phase <= phases; phase++) {
    const row = new Float64Array(taps);
    let sum = 0;
    const fraction = phase / phases;
    for (let j = 0; j < taps; j++) {
      const t = j - radius + 1 - fraction;
      const window = 0.42 + 0.5 * Math.cos(Math.PI * t / radius) + 0.08 * Math.cos(TWO_PI * t / radius);
      const w = (Math.abs(t) < 1e-12 ? cutoff : Math.sin(Math.PI * cutoff * t) / (Math.PI * t)) * window;
      row[j] = w;
      sum += w;
    }
    for (let j = 0; j < taps; j++) row[j] /= sum;
    table[phase] = row;
  }

  const output = [];
  let peak = 0;
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;
  for (let c = 0; c < channelCount; c++) {
    const out = new Float32Array(frames);
    const input = source[c];
    const inputLength = input.length;
    for (let i = 0; i < frames; i++) {
      if ((i & 16383) === 0 && onProgress) {
        onProgress(Math.trunc((c + i / Math.max(1, frames)) * 95 / channelCount));
      }
      const position = radius + i * ratio;
      const center = Math.trunc(position);
      const ph = (position - center) * phases;
      let p = Math.trunc(ph);
      let f = ph - p;
      if (p >= phases) { p = phases - 1; f = 1; }
      const a = table[p];
      const b = table[p + 1];
      let value = 0;
      for (let j = 0; j < taps; j++) {
        const ix = center - radius + 1 + j;
        if (ix >= 0 && ix < inputLength) {
          value += input[ix] * (a[j] + (b[j] - a[j]) * f);
        }
      }
      out[i] = f32(value);
      peak = Math.max(peak, Math.abs(value));
    }
    output.push(out);
  }
  const gain = peak > 0.98 ? 0.98 / peak : 1;
  const fade = Math.min(Math.trunc(frames / 4), Math.max(1, Math.trunc(0.008 * sr)));
  for (let c = 0; c < channelCount; c++) {
    const out = output[c];
    for (let i = 0; i < frames; i++) {
      let value = out[i] * gain;
      if (fade > 0) {
        if (i < fade) value *= 0.5 - 0.5 * Math.cos(Math.PI * i / fade);
        if (i >= frames - fade) value *= 0.5 - 0.5 * Math.cos(Math.PI * (frames - 1 - i) / fade);
      }
      out[i] = f32(value);
    }
  }
  if (onProgress) onProgress(100);
  return {
    channels: output,
    samples: output[0],
    sampleRate: sr,
    frames,
    seconds: frames / sr,
    gain,
    peak,
    ratio,
  };
}

export {
  freeze,
  resamplePitch,
  // 比較・テスト用に内部の道具も名前付きで出す
  renderFreezeCore,
  fft as freezeFft,
  RESAMPLE_RADIUS,
  RESAMPLE_PHASES,
};
