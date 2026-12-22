// BPM と調を聴いて確かめるページの計算と予約。
// ブラウザの AudioContext / OfflineAudioContext と Node の両方から使える。
// 音を鳴らす時刻は、すべて AudioContext の時計で決める。

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const MODES = ['major', 'minor'];

export const CLICK_SCALE = 0.5;
export const CHORD_SCALE = 0.2;
export const SONG_GAIN = 0.85;

export function clamp01(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

export function mod(n, m) {
  const r = n % m;
  return r < 0 ? r + m : r;
}

export function periodForBpm(bpm) {
  return 60 / bpm;
}

export function keyId(tonicIdx, mode) {
  return `${tonicIdx}-${mode}`;
}

export function parseKeyId(id) {
  if (typeof id !== 'string') return null;
  const m = /^(\d{1,2})-(major|minor)$/.exec(id);
  if (!m) return null;
  const tonic = Number(m[1]);
  if (!(tonic >= 0 && tonic < 12)) return null;
  return { tonic, mode: m[2], id };
}

export function keyJa(tonicIdx, mode) {
  return NOTE_NAMES[mod(Number(tonicIdx), 12)] + (mode === 'minor' ? 'マイナー' : 'メジャー');
}

export function keyIdFromName(name) {
  const parts = String(name || '').trim().split(/\s+/);
  const tonic = NOTE_NAMES.indexOf(parts[0]);
  const mode = parts[1] === 'minor' ? 'minor' : 'major';
  if (tonic < 0) return null;
  return keyId(tonic, mode);
}

export function allKeys() {
  const out = [];
  for (let tonic = 0; tonic < 12; ++tonic) {
    for (const mode of MODES) {
      out.push({ tonic, mode, id: keyId(tonic, mode), label: keyJa(tonic, mode) });
    }
  }
  return out;
}

export function triadMidi(tonicIdx, mode) {
  const root = 60 + mod(Number(tonicIdx), 12);
  const third = mode === 'minor' ? 3 : 4;
  return [root, root + third, root + 7];
}

export function midiToHz(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// 拍の格子の基準になる 1 拍目の時刻。位相のずれは拍数、時間のずれはミリ秒で持つ。
export function effectiveDownbeat(baseDownbeat, bpm, phaseShiftBeats, shiftMs) {
  const P = periodForBpm(bpm);
  return baseDownbeat + (phaseShiftBeats || 0) * P + (shiftMs || 0) / 1000;
}

// 表示用の 1 拍目: 0 秒以上で最初に来る、4 拍周期の 1 拍目。
export function displayDownbeat(downbeatTime, bpm) {
  const bar = 4 * periodForBpm(bpm);
  let t = downbeatTime - Math.floor(downbeatTime / bar) * bar;
  if (t < 0) t += bar;
  if (t >= bar - 1e-9) t = 0;
  return t;
}

// 拍の一覧。downbeatTime を 0 番目の拍として、そこから P 秒ごとに並べる。
// 4 拍ごと (m が 4 の倍数) が 1 拍目。
export function beatList(downbeatTime, bpm, fromTime, toTime) {
  const P = periodForBpm(bpm);
  const m0 = Math.ceil((fromTime - downbeatTime) / P - 1e-9);
  const m1 = Math.floor((toTime - downbeatTime) / P + 1e-9);
  const out = [];
  for (let m = m0; m <= m1; ++m) {
    const t = downbeatTime + m * P;
    if (t < fromTime - 1e-9 || t > toTime + 1e-9) continue;
    out.push({ m, time: t, isDownbeat: mod(m, 4) === 0 });
  }
  return out;
}

// 主和音を重ねる時刻。1 拍目から 2 小節 (8 拍) ごと。
export function chordList(downbeatTime, bpm, fromTime, toTime) {
  const step = 8 * periodForBpm(bpm);
  const n0 = Math.ceil((fromTime - downbeatTime) / step - 1e-9);
  const n1 = Math.floor((toTime - downbeatTime) / step + 1e-9);
  const out = [];
  for (let n = n0; n <= n1; ++n) {
    const t = downbeatTime + n * step;
    if (t < fromTime - 1e-9 || t > toTime + 1e-9) continue;
    out.push({ n, time: t, duration: step });
  }
  return out;
}

// 半分・倍のボタン。基準の値と行き来できる時は基準へ戻し、それ以外は今の値を半分・倍にする。
export function applyHalf(currentBpm, baseBpm) {
  if (Math.abs(currentBpm - baseBpm * 2) <= Math.max(0.005, baseBpm * 0.0002)) return baseBpm;
  return currentBpm / 2;
}

export function applyDouble(currentBpm, baseBpm) {
  if (Math.abs(currentBpm - baseBpm / 2) <= Math.max(0.005, baseBpm * 0.0002)) return baseBpm;
  return currentBpm * 2;
}

export function formatRecordLine(label, bpm, downbeatSec, keyLabel, statuses) {
  const st = statuses || {};
  const text = (v) => (v ? ({ ok: '合っている', fixed: '直した', unknown: '分からない' }[v] || v) : '未選択');
  return `${label} BPM ${Number(bpm).toFixed(2)} ${text(st.bpm)} / 1拍目 ${Number(downbeatSec).toFixed(3)}秒 ${text(st.downbeat)} / 調 ${keyLabel} ${text(st.key)}`;
}

export function createClickBus(ctx, volume) {
  const g = ctx.createGain();
  g.gain.value = clamp01(volume) * CLICK_SCALE;
  return g;
}

export function createChordBus(ctx, volume) {
  const g = ctx.createGain();
  g.gain.value = clamp01(volume) * CHORD_SCALE;
  return g;
}

// 1 つのクリックを AudioContext の時刻 time に予約する。
// 1 拍目だけ高い音 (1600Hz)、ほかは 1000Hz。
export function scheduleClickAt(ctx, destination, time, isDownbeat, outNodes) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(isDownbeat ? 1600 : 1000, time);
  const peak = isDownbeat ? 1.0 : 0.75;
  gain.gain.setValueAtTime(peak, time);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.045);
  gain.gain.setValueAtTime(0, time + 0.05);
  osc.connect(gain);
  gain.connect(destination);
  osc.start(time);
  osc.stop(time + 0.06);
  const entry = { osc, gain, time };
  if (outNodes) outNodes.push(entry);
  return entry;
}

export function scheduleBeats(ctx, destination, params, fromTime, toTime, outNodes) {
  const beats = beatList(params.downbeatTime, params.bpm, fromTime, toTime);
  const scheduled = [];
  for (const b of beats) {
    if (b.time < 0) continue;
    scheduled.push(scheduleClickAt(ctx, destination, b.time, b.isDownbeat, outNodes));
  }
  return scheduled;
}

// 主和音 (根音・三度・五度) を startTime から duration 秒鳴らす。
export function scheduleChordEvent(ctx, destination, startTime, duration, tonicIdx, mode, outNodes) {
  const freqs = triadMidi(tonicIdx, mode).map(midiToHz);
  const attack = Math.min(0.04, Math.max(0.01, duration * 0.1));
  const release = Math.min(0.3, Math.max(0.05, duration * 0.25));
  const endTime = startTime + duration;
  const entries = [];
  for (const freq of freqs) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, startTime);
    gain.gain.setValueAtTime(0, startTime);
    gain.gain.linearRampToValueAtTime(0.5, startTime + attack);
    const sustainEnd = Math.max(startTime + attack + 0.005, endTime - release);
    gain.gain.setValueAtTime(0.5, sustainEnd);
    gain.gain.linearRampToValueAtTime(0, endTime);
    osc.connect(gain);
    gain.connect(destination);
    osc.start(startTime);
    osc.stop(endTime + 0.02);
    const entry = { osc, gain, time: startTime };
    entries.push(entry);
    if (outNodes) outNodes.push(entry);
  }
  return entries;
}

export function stopScheduled(entries) {
  if (!entries || !entries.length) return;
  for (const e of entries) {
    try { e.osc.stop(0); } catch { /* already stopped */ }
    try { e.osc.disconnect(); } catch { /* ignore */ }
    try { e.gain.disconnect(); } catch { /* ignore */ }
  }
  entries.length = 0;
}
