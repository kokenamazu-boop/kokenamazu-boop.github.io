// SPDX-License-Identifier: AGPL-3.0-only
// 「シンセ化ツール」ページの画面の JavaScript。
// 音声の読み込み、波形と高さの表示、つまみ・鍵盤の操作、再生と WAV 保存を受け持つ。
// 重い計算 (検出・平らにする・フリーズ) は Web Worker に頼み、画面は止めない。
// 音声はどこにも送らない。
import { shiftOctave } from '../../lab/voice/dsp/flatten.js';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const ALLOWED_EXT = ['mp4', 'wav', 'mp3', 'ogg', 'm4a'];
const MAX_SECONDS = 60;
const MIN_FREEZE = 0.1;
const MAX_FREEZE = 120;
const SAMPLE_RATE = 48000;
const AXIS_LEFT = 40;
const AXIS_RIGHT = 14;

const $ = (id) => document.getElementById(id);

const panel = $('vt-panel');
const dropBtn = $('vt-drop');
const fileInput = $('vt-file');
const statusEl = $('vt-status');
const errorEl = $('vt-error');
const fnameEl = $('vt-fname');
const fmetaEl = $('vt-fmeta');
const resetBtn = $('vt-reset');
const waveEl = $('vt-wave');
const cv = $('vt-cv');
const ha = $('vt-ha');
const hb = $('vt-hb');
const hf = $('vt-hf');
const busyEl = $('vt-busy');
const liveEl = $('vt-live');
const rlabelEl = $('vt-rlabel');
const whereEl = $('vt-where');
const noteEl = $('vt-note');
const centEl = $('vt-cent');
const fixEl = $('vt-fix');
const upBtn = $('vt-up');
const downBtn = $('vt-down');
const undoBtn = $('vt-undo');
const oneEl = $('vt-one');
const flatBox = $('vt-flat');
const freezeBox = $('vt-freeze');
const amtEl = $('vt-amt');
const amtoEl = $('vt-amto');
const lenEl = $('vt-len');
const kbEl = $('vt-kb');
const playOrigBtn = $('vt-play-orig');
const playResBtn = $('vt-play-res');
const saveBtn = $('vt-save');
const nameEl = $('vt-name');

class AudioInputError extends Error {
  constructor(message) {
    super(message);
    this.isInput = true;
  }
}

const state = {
  fileName: '',
  channels: null,
  channelCount: 1,
  duration: 0,
  frames: 0,
  meta: null,
  baseAnalysis: null,
  currentAnalysis: null,
  pitch: { t: [], midi: [], low: [] },
  mode: 'flat',
  target: 'near',
  pick: 60,
  strength: 1,
  rangeA: 0,
  rangeB: 0,
  position: 0,
  freezeSeconds: 5,
  result: null,
  resultChannels: null,
  outputName: '',
  notice: '',
  loading: false,
  reading: false,
  busy: false,
  loadId: 0,
  openSeq: 0,
  seq: 0,
  activeJob: null,
  pendingJob: null,
  workerBusy: false,
  octaveChanged: false,
  audioCtx: null,
};

let worker = null;
let playback = null;
let drag = null;
let keyDirty = null;

function noteName(midi) {
  const m = Math.round(Number(midi));
  if (!Number.isFinite(m)) return '—';
  return NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
}

function fileNote(midi) {
  return noteName(midi).replace('#', 's');
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function pitchFromAnalysis(analysis) {
  const t = [];
  const midi = [];
  const low = [];
  if (analysis && Array.isArray(analysis.times) && Array.isArray(analysis.f0)) {
    const n = Math.min(analysis.times.length, analysis.f0.length);
    for (let i = 0; i < n; ++i) {
      const time = Number(analysis.times[i]);
      const f = Number(analysis.f0[i]);
      let m = 0;
      if (f > 0 && Number.isFinite(f)) m = 69 + 12 * Math.log2(f / 440);
      t.push(Number.isFinite(time) ? time : 0);
      midi.push(m);
      const isLow = m > 0 && (
        (analysis.cm && analysis.cm[i] > 0.3)
        || (analysis.corrected && analysis.corrected[i] === 1)
      );
      low.push(isLow ? 1 : 0);
    }
  }
  return { t, midi, low };
}

function rangeMedian(a, b) {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  const values = [];
  const { t, midi } = state.pitch;
  for (let i = 0; i < t.length; ++i) {
    if (!(midi[i] > 0)) continue;
    if (t[i] < lo - 1e-9 || t[i] > hi + 1e-9) continue;
    values.push(midi[i]);
  }
  if (!values.length) return null;
  values.sort((x, y) => x - y);
  return values[values.length >> 1];
}

function positionMidi(position) {
  const { t, midi } = state.pitch;
  if (!t.length) return null;
  let lo = 0;
  let hi = t.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (t[mid] < position) lo = mid + 1;
    else hi = mid;
  }
  let nearest = -1;
  let nearestDist = Infinity;
  for (let i = lo - 1; i <= lo + 1; ++i) {
    if (i < 0 || i >= t.length) continue;
    if (!(midi[i] > 0)) continue;
    const d = Math.abs(t[i] - position);
    if (d <= 0.04 && d < nearestDist) {
      nearestDist = d;
      nearest = i;
    }
  }
  return nearest >= 0 ? midi[nearest] : null;
}

function currentInfo() {
  if (state.mode === 'freeze') {
    if (state.result && state.result.type === 'freeze' && !state.busy) {
      const m = state.result.detectedMidi;
      let o = null;
      if (m != null) {
        if (state.target === 'keep') o = m;
        else if (state.result.targetNote != null) o = state.result.targetNote;
        else o = Math.round(m);
      }
      return { m, o };
    }
    const m = positionMidi(state.position);
    let o = null;
    if (m != null) o = state.target === 'keep' ? m : Math.round(m);
    return { m, o };
  }
  const m = rangeMedian(state.rangeA, state.rangeB);
  let o = null;
  if (m != null) {
    if (state.target === 'keep') o = m;
    else if (state.target === 'near') o = Math.round(m);
    else o = clamp(Math.round(state.pick), 48, 72);
  }
  return { m, o };
}

// ============================================================
// 音声ファイルを開く

function showDropWithError(message) {
  terminateWorker();
  stopPlayback();
  state.channels = null;
  state.meta = null;
  state.result = null;
  state.resultChannels = null;
  state.outputName = '';
  state.loading = false;
  state.reading = false;
  state.busy = false;
  state.loadId = 0;
  state.notice = '';
  panel.hidden = true;
  dropBtn.hidden = false;
  statusEl.hidden = true;
  busyEl.hidden = true;
  errorEl.textContent = message;
  errorEl.hidden = false;
  updatePlayButtons();
  if (liveEl) liveEl.textContent = message;
}

function clearError() {
  errorEl.hidden = true;
  errorEl.textContent = '';
}

function setLoading(on) {
  state.reading = on;
  statusEl.hidden = !on;
  statusEl.textContent = on ? '読み込み中…' : '';
  if (on && liveEl) liveEl.textContent = '読み込み中です';
}

function fourcc(bytes, pos) {
  return String.fromCharCode(bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]);
}

function mp4HasAudioTrack(buffer) {
  try {
    const bytes = new Uint8Array(buffer);
    const dv = new DataView(buffer);
    const len = bytes.length;
    const scan = (start, end) => {
      let pos = start;
      while (pos + 8 <= end) {
        let size = dv.getUint32(pos);
        const type = fourcc(bytes, pos + 4);
        let head = 8;
        if (size === 1) {
          if (pos + 16 > end) break;
          const hi = dv.getUint32(pos + 8);
          const lo = dv.getUint32(pos + 12);
          size = hi * 4294967296 + lo;
          head = 16;
        } else if (size === 0) {
          size = end - pos;
        }
        if (size < head || pos + size > end) break;
        if (type === 'moov' || type === 'trak' || type === 'mdia') {
          if (scan(pos + head, pos + size)) return true;
        } else if (type === 'hdlr') {
          if (pos + head + 12 <= pos + size) {
            const handler = fourcc(bytes, pos + head + 8);
            if (handler === 'soun') return true;
          }
        }
        pos += size;
      }
      return false;
    };
    return scan(0, len);
  } catch {
    return false;
  }
}

function wavHasData(buffer) {
  try {
    const bytes = new Uint8Array(buffer);
    const dv = new DataView(buffer);
    if (bytes.length < 12) return false;
    if (fourcc(bytes, 0) !== 'RIFF' || fourcc(bytes, 8) !== 'WAVE') return false;
    let pos = 12;
    while (pos + 8 <= bytes.length) {
      const id = fourcc(bytes, pos);
      const size = dv.getUint32(pos + 4, true);
      if (id === 'data') return size > 0 && pos + 8 < bytes.length;
      pos += 8 + size + (size & 1);
    }
    return false;
  } catch {
    return false;
  }
}

async function decodeFile(file) {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (!ALLOWED_EXT.includes(ext)) {
    throw new AudioInputError('mp4・wav・mp3・ogg・m4a のファイルを選んでください。');
  }
  if (!file.size) {
    throw new AudioInputError('ファイルが空です。別のファイルを選んでください。');
  }
  let buffer;
  try {
    buffer = await file.arrayBuffer();
  } catch {
    throw new AudioInputError('ファイルを読み込めませんでした。別のファイルを選んでください。');
  }
  const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  let audioBuf;
  try {
    const ctx = new OfflineCtx(1, 1, SAMPLE_RATE);
    audioBuf = await ctx.decodeAudioData(buffer.slice(0));
  } catch {
    if ((ext === 'mp4' || ext === 'm4a') && !mp4HasAudioTrack(buffer)) {
      throw new AudioInputError('音が入っていません。音声トラックのあるファイルを選んでください。');
    }
    if (ext === 'wav' && !wavHasData(buffer)) {
      throw new AudioInputError('音が入っていません。音の入ったファイルを選んでください。');
    }
    throw new AudioInputError('このファイルはブラウザで読めません。対応している形式(mp4・wav・mp3・ogg・m4a)か確認してください。');
  }
  const frames = audioBuf.length;
  const channelCount = audioBuf.numberOfChannels;
  if (!frames || channelCount < 1) {
    throw new AudioInputError('音が入っていません。音の入ったファイルを選んでください。');
  }
  const duration = frames / SAMPLE_RATE;
  if (duration > MAX_SECONDS + 1e-6) {
    throw new AudioInputError(`長すぎます。このファイルは ${duration.toFixed(1)} 秒あります。60 秒までのファイルを選んでください。`);
  }
  const channels = [];
  let peak = 0;
  for (let c = 0; c < channelCount; ++c) {
    const src = audioBuf.getChannelData(c);
    const copy = new Float32Array(frames);
    copy.set(src);
    channels.push(copy);
    for (let i = 0; i < frames; ++i) {
      const a = Math.abs(copy[i]);
      if (a > peak) peak = a;
    }
  }
  if (!(peak > 1e-6)) {
    throw new AudioInputError('音が入っていません。無音ではないファイルを選んでください。');
  }
  return { channels, frames, duration };
}

async function openFile(file) {
  const seq = ++state.openSeq;
  clearError();
  setLoading(true);
  try {
    const decoded = await decodeFile(file);
    if (seq !== state.openSeq) return;
    stopPlayback();
    state.fileName = file.name;
    state.channels = decoded.channels;
    state.channelCount = decoded.channels.length;
    state.duration = decoded.duration;
    state.frames = decoded.frames;
    state.meta = null;
    state.baseAnalysis = null;
    state.currentAnalysis = null;
    state.pitch = { t: [], midi: [], low: [] };
    state.mode = 'flat';
    state.target = 'near';
    state.pick = 60;
    state.strength = 1;
    state.freezeSeconds = 5;
    state.rangeA = 0;
    state.rangeB = decoded.duration;
    state.position = 0;
    state.result = null;
    state.resultChannels = null;
    state.outputName = '';
    state.notice = '';
    state.octaveChanged = false;
    state.seq = 0;
    state.activeJob = null;
    state.pendingJob = null;
    state.workerBusy = false;
    state.loading = true;
    state.loadId = seq;
    state.busy = true;
    keyDirty = null;
    drag = null;
    amtEl.value = '100';
    amtoEl.textContent = '100%';
    lenEl.value = '5';
    fnameEl.textContent = file.name;
    fmetaEl.textContent = `${decoded.duration.toFixed(2)} 秒・48kHz`;
    dropBtn.hidden = true;
    panel.hidden = false;
    errorEl.hidden = true;
    setLoading(false);
    busyEl.hidden = false;
    renderAll();
    if (!worker) startWorker();
    if (!worker) {
      showDropWithError('このブラウザでは計算を準備できませんでした。別のブラウザでお試しください。');
      return;
    }
    const copies = decoded.channels.map((c) => c.slice());
    worker.postMessage({
      type: 'load',
      id: seq,
      channels: copies,
    }, copies.map((c) => c.buffer));
  } catch (err) {
    if (seq !== state.openSeq) return;
    setLoading(false);
    showDropWithError(err && err.isInput ? err.message : 'ファイルを開けませんでした。もう一度選んでください。');
  }
}

// ============================================================
// Worker

function terminateWorker() {
  if (worker) {
    worker.onmessage = null;
    worker.onerror = null;
    try {
      worker.terminate();
    } catch {
      /* ignore */
    }
    worker = null;
  }
  state.workerBusy = false;
  state.activeJob = null;
  state.pendingJob = null;
}

function startWorker() {
  terminateWorker();
  try {
    worker = new Worker(new URL('./voice-tool-worker.js', import.meta.url), { type: 'module' });
  } catch {
    worker = null;
    return;
  }
  worker.onmessage = onWorkerMessage;
  worker.onerror = (ev) => {
    try {
      ev.preventDefault();
    } catch {
      /* ignore */
    }
    if (state.loading) {
      state.loading = false;
      setLoading(false);
      showDropWithError('音声を準備できませんでした。別のファイルを選んでください。');
      return;
    }
    state.workerBusy = false;
    state.activeJob = null;
    state.pendingJob = null;
    state.busy = false;
    busyEl.hidden = true;
    state.result = null;
    state.resultChannels = null;
    state.notice = '計算中にエラーが起きました。もう一度お試しください。';
    renderAll();
  };
}

function onWorkerMessage(event) {
  const msg = event.data || {};
  if (msg.type === 'load') {
    if (msg.id !== state.loadId || !state.loading) return;
    state.loading = false;
    if (!msg.ok) {
      showDropWithError('音声を準備できませんでした。別のファイルを選んでください。');
      return;
    }
    const res = msg.result;
    state.meta = res;
    state.duration = res.duration;
    state.frames = res.frames;
    state.baseAnalysis = res.analysis;
    state.currentAnalysis = res.analysis;
    state.pitch = pitchFromAnalysis(res.analysis);
    state.rangeA = 0;
    state.rangeB = res.duration;
    state.position = clamp(res.suggestedPosition, 0, res.duration);
    state.octaveChanged = false;
    state.workerBusy = false;
    state.activeJob = null;
    state.pendingJob = null;
    state.busy = false;
    busyEl.hidden = true;
    renderAll();
    requestCompute();
    return;
  }
  if (msg.type !== 'flatten' && msg.type !== 'freeze') return;
  const job = state.activeJob;
  state.workerBusy = false;
  state.activeJob = null;
  const isLatest = job && msg.id === job.id && msg.id === state.seq;
  if (isLatest && msg.ok) {
    applyResult(msg.type, msg.result);
    state.busy = false;
    busyEl.hidden = true;
    state.seqJobDone = true;
    renderAll();
  } else if (isLatest && !msg.ok) {
    state.busy = false;
    busyEl.hidden = true;
    state.result = null;
    state.resultChannels = null;
    state.notice = '計算できませんでした。設定を変えてもう一度試してください。';
    renderAll();
  }
  if (state.pendingJob) {
    const next = state.pendingJob;
    state.pendingJob = null;
    state.workerBusy = true;
    state.activeJob = next;
    worker.postMessage(next);
  } else if (!isLatest) {
    state.busy = false;
    busyEl.hidden = true;
    renderAll();
  }
}

function applyResult(type, result) {
  if (type === 'flatten') {
    if (result.noVoice) {
      state.result = null;
      state.resultChannels = null;
      state.notice = '選んだ範囲に声がありません。声が鳴っている所を選んでください。';
      return;
    }
    state.result = {
      type: 'flatten',
      targetNote: result.targetNote,
      medianNote: result.medianNote,
      strength: result.strength,
      gain: result.gain,
      reductionDb: result.reductionDb,
      peak: result.peak,
      fixedFrames: result.fixedFrames,
    };
    state.resultChannels = result.channels;
    state.notice = '';
    return;
  }
  state.result = {
    type: 'freeze',
    targetNote: result.targetNote,
    detectedMidi: result.detectedMidi,
    voice: result.voice,
    shifted: result.shifted,
    silent: result.silent,
    gain: result.gain,
    fallbackNote: result.fallbackNote,
    mode: result.mode,
  };
  state.resultChannels = result.channels;
  state.notice = result.voice ? '' : '声が無い位置なので、高さを変えずに伸ばします。';
}

function requestCompute() {
  if (!state.meta || !worker || state.loading || state.mode == null) return;
  if (playback && playback.kind === 'res') stopPlayback('res');
  if (state.result || state.resultChannels) {
    state.result = null;
    state.resultChannels = null;
  }
  state.notice = '';
  state.seq++;
  const id = state.seq;
  const job = state.mode === 'flat'
    ? {
      type: 'flatten',
      id,
      range: { start: state.rangeA, end: state.rangeB },
      noteMode: state.target,
      pick: state.pick,
      strength: state.strength,
      analysis: state.currentAnalysis,
    }
    : {
      type: 'freeze',
      id,
      position: state.position,
      seconds: state.freezeSeconds,
      noteMode: state.target === 'keep' ? 'keep' : 'near',
    };
  state.busy = true;
  busyEl.hidden = false;
  if (liveEl) liveEl.textContent = '計算中です';
  renderAll();
  if (state.workerBusy) {
    state.pendingJob = job;
  } else {
    state.workerBusy = true;
    state.activeJob = job;
    state.pendingJob = null;
    worker.postMessage(job);
  }
}

function invalidateResult() {
  if (playback && playback.kind === 'res') stopPlayback('res');
  state.result = null;
  state.resultChannels = null;
  state.notice = '';
}

// ============================================================
// 再生

function ensureAudio() {
  if (!state.audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    state.audioCtx = new AC();
  }
  return state.audioCtx;
}

function stopPlayback(kind) {
  if (!playback) return;
  if (kind && playback.kind !== kind) return;
  const active = playback;
  playback = null;
  try {
    active.source.onended = null;
    active.source.stop();
  } catch {
    /* ignore */
  }
  try {
    active.source.disconnect();
  } catch {
    /* ignore */
  }
  updatePlayButtons();
}

async function togglePlay(kind) {
  const channels = kind === 'orig' ? state.channels : state.resultChannels;
  if (!channels || !channels.length || !channels[0].length) return;
  if (playback && playback.kind === kind) {
    stopPlayback();
    return;
  }
  stopPlayback();
  try {
    const ctx = ensureAudio();
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        /* ignore */
      }
    }
    const frames = channels[0].length;
    const buf = ctx.createBuffer(channels.length, frames, SAMPLE_RATE);
    for (let c = 0; c < channels.length; ++c) {
      buf.copyToChannel(channels[c], c);
    }
    const source = ctx.createBufferSource();
    source.buffer = buf;
    source.connect(ctx.destination);
    const entry = { kind, source };
    playback = entry;
    source.onended = () => {
      if (playback === entry) {
        playback = null;
        updatePlayButtons();
      }
    };
    source.start();
    updatePlayButtons();
  } catch {
    playback = null;
    updatePlayButtons();
    state.notice = kind === 'orig'
      ? '元の音を再生できませんでした。'
      : 'できた音を再生できませんでした。';
    renderInfo();
  }
}

function updatePlayButtons() {
  const playingOrig = !!(playback && playback.kind === 'orig');
  const playingRes = !!(playback && playback.kind === 'res');
  const hasOrig = !!(state.channels && state.channels.length);
  const hasRes = !!(state.result && state.resultChannels && !state.busy);
  playOrigBtn.textContent = playingOrig ? '■ 元の音' : '▶ 元の音';
  playResBtn.textContent = playingRes ? '■ できた音' : '▶ できた音';
  playOrigBtn.setAttribute('aria-pressed', playingOrig ? 'true' : 'false');
  playResBtn.setAttribute('aria-pressed', playingRes ? 'true' : 'false');
  playOrigBtn.disabled = !hasOrig || state.loading;
  playResBtn.disabled = !hasRes;
  saveBtn.disabled = !hasRes;
}

// ============================================================
// WAV 書き出し (48kHz・24bit PCM)

function encodeWav24(channels, sampleRate) {
  const channelCount = channels.length;
  const frames = channels[0].length;
  const dataBytes = frames * channelCount * 3;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const dv = new DataView(buffer);
  const writeAscii = (offset, text) => {
    for (let i = 0; i < text.length; ++i) dv.setUint8(offset + i, text.charCodeAt(i));
  };
  writeAscii(0, 'RIFF');
  dv.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);
  dv.setUint16(22, channelCount, true);
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate * channelCount * 3, true);
  dv.setUint16(32, channelCount * 3, true);
  dv.setUint16(34, 24, true);
  writeAscii(36, 'data');
  dv.setUint32(40, dataBytes, true);
  let pos = 44;
  for (let i = 0; i < frames; ++i) {
    for (let c = 0; c < channelCount; ++c) {
      let v = channels[c][i];
      if (!Number.isFinite(v)) v = 0;
      v = Math.max(-1, Math.min(1, v));
      const iv = Math.max(-8388608, Math.min(8388607, Math.round(v * 8388607)));
      dv.setUint8(pos, iv & 255);
      dv.setUint8(pos + 1, (iv >> 8) & 255);
      dv.setUint8(pos + 2, (iv >> 16) & 255);
      pos += 3;
    }
  }
  return buffer;
}

function saveWav() {
  if (!state.resultChannels || !state.result || state.busy || !state.outputName) return;
  const buffer = encodeWav24(state.resultChannels, SAMPLE_RATE);
  const blob = new Blob([buffer], { type: 'audio/wav' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = state.outputName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => {
    try {
      URL.revokeObjectURL(url);
    } catch {
      /* ignore */
    }
  }, 1500);
}

// ============================================================
// 表示

function renderModes() {
  document.querySelectorAll('.vt-mode').forEach((btn) => {
    btn.setAttribute('aria-pressed', btn.dataset.m === state.mode ? 'true' : 'false');
  });
  document.querySelectorAll('#vt-targets [data-t]').forEach((btn) => {
    const t = btn.dataset.t;
    btn.hidden = state.mode === 'freeze' && t === 'pick';
    btn.setAttribute('aria-pressed', t === state.target ? 'true' : 'false');
  });
  kbEl.hidden = state.mode === 'freeze';
  fixEl.hidden = state.mode !== 'flat';
  flatBox.hidden = state.mode !== 'flat';
  freezeBox.hidden = state.mode !== 'freeze';
  rlabelEl.textContent = state.mode === 'flat' ? '使う範囲' : '伸ばす位置';
  document.querySelectorAll('#vt-freeze [data-l]').forEach((btn) => {
    const on = Number(btn.dataset.l) === state.freezeSeconds;
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  amtoEl.textContent = `${Math.round(state.strength * 100)}%`;
}

function renderHandles() {
  if (!state.meta || !(state.duration > 0)) {
    ha.hidden = true;
    hb.hidden = true;
    hf.hidden = true;
    return;
  }
  const dur = state.duration;
  const showFlat = state.mode === 'flat';
  ha.hidden = !showFlat;
  hb.hidden = !showFlat;
  hf.hidden = showFlat;
  const setHandle = (el, value, label) => {
    const v = clamp(value, 0, dur);
    el.style.left = `${(v / dur) * 100}%`;
    el.setAttribute('aria-valuemin', '0');
    el.setAttribute('aria-valuemax', String(Number(dur.toFixed(3))));
    el.setAttribute('aria-valuenow', String(Number(v.toFixed(3))));
    el.setAttribute('aria-valuetext', `${label} ${v.toFixed(2)} 秒`);
  };
  setHandle(ha, state.rangeA, '始まり');
  setHandle(hb, state.rangeB, '終わり');
  setHandle(hf, state.position, '伸ばす位置');
  const hasVoice = rangeMedian(state.rangeA, state.rangeB) != null;
  const fixAvailable = state.mode === 'flat' && !!state.meta && hasVoice;
  upBtn.disabled = !fixAvailable;
  downBtn.disabled = !fixAvailable;
  undoBtn.disabled = state.mode !== 'flat' || !state.octaveChanged;
}

function renderInfo() {
  const info = currentInfo();
  const keyOn = state.mode === 'flat' && info.o != null ? Math.round(info.o) : null;
  kbEl.querySelectorAll('button[data-n]').forEach((btn) => {
    const on = keyOn != null && Number(btn.dataset.n) === keyOn;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  if (state.mode === 'flat') {
    whereEl.textContent = `${state.rangeA.toFixed(2)}〜${state.rangeB.toFixed(2)} 秒の高さ`;
  } else {
    whereEl.textContent = `${state.position.toFixed(2)} 秒の高さ`;
  }
  if (info.m == null) {
    noteEl.textContent = '—';
    centEl.textContent = '声が鳴っている所を選んでください。';
  } else {
    const n = Math.round(info.m);
    const c = Math.round((info.m - n) * 100);
    noteEl.textContent = noteName(n);
    const line1 = c
      ? `${noteName(n)} より ${Math.abs(c)} セント${c < 0 ? '低い' : '高い'}`
      : `${noteName(n)} ぴったり`;
    let line2 = 'できあがりの高さを選んでください。';
    if (info.o != null) {
      const d = info.o - info.m;
      line2 = Math.abs(d) < 0.005
        ? '高さは変えません'
        : `できあがりは ${noteName(Math.round(info.o))}(${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(2)} 半音)`;
    }
    centEl.innerHTML = `${line1}<br>${line2}`;
  }
  if (state.notice) {
    oneEl.textContent = state.notice;
    oneEl.hidden = false;
  } else {
    oneEl.hidden = true;
    oneEl.textContent = '';
  }
}

function renderOut() {
  const hasRes = !!(state.result && state.resultChannels && !state.busy);
  if (hasRes) {
    const info = currentInfo();
    const base = state.fileName.replace(/\.[^.]+$/, '') || 'voice';
    let outNote = null;
    if (state.mode === 'flat' && state.result.type === 'flatten') {
      outNote = Math.round(state.result.targetNote);
    } else {
      if (info.o != null) outNote = Math.round(info.o);
      else if (state.result.fallbackNote != null) outNote = state.result.fallbackNote;
      else if (state.meta && state.meta.fallbackNote != null) outNote = state.meta.fallbackNote;
      if (outNote == null) outNote = 60;
    }
    state.outputName = `${base}_${state.mode}_${fileNote(outNote)}.wav`;
    nameEl.textContent = `保存する名前:${state.outputName}`;
  } else {
    state.outputName = '';
    nameEl.textContent = '';
  }
  updatePlayButtons();
}

function renderAll() {
  renderModes();
  renderHandles();
  renderInfo();
  renderOut();
  const busy = state.busy || state.loading;
  panel.setAttribute('aria-busy', busy ? 'true' : 'false');
  draw();
  if (busyEl) {
    busyEl.hidden = !busy;
    if (busy && liveEl) liveEl.textContent = state.loading ? '読み込み中です' : '計算中です';
  }
}

// ---- 波形の描画 ----

function computeYRange(info) {
  let mn = Infinity;
  let mx = -Infinity;
  const add = (v) => {
    if (Number.isFinite(v)) {
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
  };
  const midi = state.pitch.midi;
  for (let i = 0; i < midi.length; ++i) {
    if (midi[i] > 0) add(midi[i]);
  }
  if (info.m != null) add(info.m);
  if (info.o != null) add(info.o);
  if (state.mode === 'flat' && state.target === 'pick') add(state.pick);
  if (!Number.isFinite(mn) || !Number.isFinite(mx)) {
    return { lo: 55, hi: 68 };
  }
  const span = Math.max(13, Math.ceil(mx - mn) + 2);
  let lo = Math.floor((mn + mx) / 2 - span / 2);
  let hi = lo + span;
  if (hi < mx + 1) {
    hi = Math.ceil(mx) + 1;
    lo = hi - span;
  }
  if (lo > mn - 1) {
    lo = Math.floor(mn) - 1;
    hi = lo + span;
  }
  return { lo, hi };
}

function draw() {
  const w = cv.clientWidth;
  const h = cv.clientHeight;
  if (!w || !h) return;
  const dpr = window.devicePixelRatio || 1;
  const cw = Math.max(1, Math.round(w * dpr));
  const ch = Math.max(1, Math.round(h * dpr));
  if (cv.width !== cw || cv.height !== ch) {
    cv.width = cw;
    cv.height = ch;
  }
  const ctx = cv.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (!state.meta || !(state.duration > 0)) return;

  const dur = state.duration;
  const L = AXIS_LEFT;
  const R = AXIS_RIGHT;
  const plotW = Math.max(1, w - L - R);
  const X = (t) => L + plotW * clamp(t / dur, 0, 1);
  const info = currentInfo();
  const { lo, hi } = computeYRange(info);
  const Y = (m) => h - 12 - (h - 24) * ((m - lo) / Math.max(1e-6, hi - lo));

  if (state.mode === 'flat') {
    const xa = X(state.rangeA);
    const xb = X(state.rangeB);
    ctx.fillStyle = '#cfe3f5';
    ctx.fillRect(xa, 0, Math.max(0, xb - xa), h);
  }

  ctx.font = '11px "IBM Plex Sans JP", sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  let lastLabelY = Infinity;
  for (let m = Math.ceil(lo); m <= hi; ++m) {
    const name = NOTE_NAMES[((m % 12) + 12) % 12];
    if (name.includes('#')) continue;
    const y = Y(m);
    ctx.strokeStyle = 'rgba(20,35,63,.10)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(L, y);
    ctx.lineTo(w - R, y);
    ctx.stroke();
    if (Math.abs(y - lastLabelY) >= 10) {
      ctx.fillStyle = '#526a82';
      ctx.fillText(`${name}${Math.floor(m / 12) - 1}`, 8, y);
      lastLabelY = y;
    }
  }

  const wf = state.meta.waveform;
  if (wf && wf.buckets > 0) {
    const buckets = wf.buckets;
    const maxAbs = wf.maxAbs > 0 ? wf.maxAbs : 1;
    const midY = h / 2;
    const ampScale = (h * 0.42) / maxAbs;
    const barW = Math.max(1, plotW / buckets);
    const halo = Math.max(0.03, (dur / buckets) * 3);
    for (let b = 0; b < buckets; ++b) {
      const tMid = ((b + 0.5) / buckets) * dur;
      const on = state.mode === 'flat'
        ? tMid >= state.rangeA && tMid <= state.rangeB
        : Math.abs(tMid - state.position) <= halo;
      const loV = wf.min[b];
      const hiV = wf.max[b];
      const x = L + (b / buckets) * plotW;
      const yTop = midY - hiV * ampScale;
      const yBot = midY - loV * ampScale;
      ctx.fillStyle = on ? '#86b4dd' : '#c6d6e5';
      ctx.fillRect(x, yTop, barW + 0.4, Math.max(1, yBot - yTop));
    }
  }

  // 元の高さ (検出した高さ。オクターブの直しも反映)
  ctx.strokeStyle = '#e07a1f';
  ctx.lineWidth = 2.5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  let pen = false;
  const { t, midi } = state.pitch;
  for (let i = 0; i < t.length; ++i) {
    const m = midi[i];
    if (!(m > 0) || m < lo || m > hi) {
      pen = false;
      continue;
    }
    const x = X(t[i]);
    const y = Y(m);
    if (pen) ctx.lineTo(x, y);
    else {
      ctx.moveTo(x, y);
      pen = true;
    }
  }
  ctx.stroke();

  // できあがりの高さ
  if (info.o != null) {
    ctx.strokeStyle = '#0d4f8c';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    if (state.mode === 'flat') {
      if (info.m != null) {
        ctx.beginPath();
        let pen2 = false;
        for (let i = 0; i < t.length; ++i) {
          const m = midi[i];
          if (!(m > 0) || t[i] < state.rangeA - 1e-9 || t[i] > state.rangeB + 1e-9) {
            pen2 = false;
            continue;
          }
          const value = info.o + (m - info.m) * (1 - state.strength);
          const x = X(t[i]);
          const y = Y(value);
          if (pen2) ctx.lineTo(x, y);
          else {
            ctx.moveTo(x, y);
            pen2 = true;
          }
        }
        ctx.stroke();
      }
    } else {
      const x0 = X(state.position);
      const y0 = Y(info.o);
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(w - R, y0);
      ctx.stroke();
    }
  }
}

// ============================================================
// 操作

function minGap() {
  return Math.min(0.06, Math.max(0.001, state.duration / 10));
}

function hasVoicedInRange(a, b) {
  return rangeMedian(a, b) != null;
}

function applyHandleTime(kind, time) {
  const dur = state.duration;
  const t = clamp(time, 0, dur);
  const gap = minGap();
  if (kind === 'a') {
    state.rangeA = clamp(t, 0, Math.max(0, state.rangeB - gap));
  } else if (kind === 'b') {
    state.rangeB = clamp(t, Math.min(dur, state.rangeA + gap), dur);
  } else {
    state.position = clamp(t, 0, dur);
  }
}

function timeFromPointer(clientX) {
  const rect = waveEl.getBoundingClientRect();
  const plotW = Math.max(1, rect.width - AXIS_LEFT - AXIS_RIGHT);
  return clamp(((clientX - rect.left - AXIS_LEFT) / plotW) * state.duration, 0, state.duration);
}

function moveDrag(clientX) {
  if (!drag) return;
  if (!drag.moved) {
    invalidateResult();
    state.notice = '';
    drag.moved = true;
  }
  applyHandleTime(drag.kind, timeFromPointer(clientX));
  renderAll();
}

function endDrag(event) {
  if (!drag) return;
  if (event && event.pointerId !== undefined && event.pointerId !== drag.pointerId) return;
  const moved = drag.moved;
  drag = null;
  if (moved) requestCompute();
}

function beginDrag(kind, event, el) {
  if (!state.meta) return;
  drag = { kind, pointerId: event.pointerId, el, moved: false };
  try {
    el.setPointerCapture(event.pointerId);
  } catch {
    /* ignore */
  }
}

function setupHandles() {
  const bind = (el, kind) => {
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      e.preventDefault();
      e.stopPropagation();
      beginDrag(kind, e, el);
      el.focus({ preventScroll: true });
    });
    el.addEventListener('keydown', (e) => {
      if (!state.meta) return;
      const step = e.shiftKey ? 0.1 : 0.01;
      let target = null;
      const before = kind === 'a' ? state.rangeA : kind === 'b' ? state.rangeB : state.position;
      if (e.key === 'ArrowLeft') target = before - step;
      else if (e.key === 'ArrowRight') target = before + step;
      else if (e.key === 'PageDown') target = before - 1;
      else if (e.key === 'PageUp') target = before + 1;
      else if (e.key === 'Home') target = 0;
      else if (e.key === 'End') target = state.duration;
      else return;
      e.preventDefault();
      applyHandleTime(kind, target);
      const after = kind === 'a' ? state.rangeA : kind === 'b' ? state.rangeB : state.position;
      if (!keyDirty) {
        if (after === before) return;
        invalidateResult();
        state.notice = '';
        keyDirty = { el, kind };
      }
      renderAll();
    });
    const finishKey = (e) => {
      if (!keyDirty || keyDirty.el !== el) return;
      if (e && e.key && !['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) return;
      keyDirty = null;
      requestCompute();
    };
    el.addEventListener('keyup', finishKey);
    el.addEventListener('blur', () => finishKey(null));
  };
  bind(ha, 'a');
  bind(hb, 'b');
  bind(hf, 'f');

  cv.addEventListener('pointerdown', (e) => {
    if (!state.meta) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    const t = timeFromPointer(e.clientX);
    let kind = 'f';
    if (state.mode === 'flat') {
      kind = Math.abs(t - state.rangeA) <= Math.abs(t - state.rangeB) ? 'a' : 'b';
    }
    beginDrag(kind, e, cv);
    moveDrag(e.clientX);
  });
  window.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    moveDrag(e.clientX);
  });
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);
}

function applyOctave(octaves) {
  if (!state.meta || state.mode !== 'flat') return;
  if (!hasVoicedInRange(state.rangeA, state.rangeB)) return;
  state.currentAnalysis = shiftOctave(state.currentAnalysis, state.rangeA, state.rangeB, octaves);
  state.octaveChanged = true;
  state.pitch = pitchFromAnalysis(state.currentAnalysis);
  state.notice = '';
  invalidateResult();
  renderAll();
  requestCompute();
}

function undoOctave() {
  if (!state.meta || state.mode !== 'flat' || !state.octaveChanged) return;
  state.currentAnalysis = state.baseAnalysis;
  state.octaveChanged = false;
  state.pitch = pitchFromAnalysis(state.currentAnalysis);
  state.notice = '';
  invalidateResult();
  renderAll();
  requestCompute();
}

function changeMode(mode) {
  if (!state.meta || mode === state.mode) return;
  if (mode === 'freeze' && state.target === 'pick') state.target = 'near';
  state.mode = mode;
  state.notice = '';
  invalidateResult();
  renderAll();
  requestCompute();
}

function changeTarget(target) {
  if (!state.meta) return;
  if (state.mode === 'freeze' && target === 'pick') return;
  if (state.target === target) return;
  if (target === 'pick') {
    const info = currentInfo();
    if (info.o != null) state.pick = clamp(Math.round(info.o), 48, 72);
  }
  state.target = target;
  state.notice = '';
  invalidateResult();
  renderAll();
  requestCompute();
}

function changeLength(raw, fromInput) {
  if (!state.meta) return;
  if (raw === '' || raw == null) {
    if (fromInput) {
      invalidateResult();
      state.notice = '';
      renderAll();
    }
    return;
  }
  let v = Number(raw);
  if (!Number.isFinite(v) || v < MIN_FREEZE || v > MAX_FREEZE) {
    invalidateResult();
    state.notice = '長さは 0.1〜120 秒で指定してください。';
    renderAll();
    return;
  }
  v = Math.round(v * 1000) / 1000;
  if (v === state.freezeSeconds && !fromInput) return;
  state.freezeSeconds = v;
  state.notice = '';
  invalidateResult();
  renderAll();
  requestCompute();
}

function setupControls() {
  // 鍵盤 (C3=48 〜 C5=72)
  const whites = [];
  for (let n = 48; n <= 72; ++n) {
    if (!NOTE_NAMES[n % 12].includes('#')) whites.push(n);
  }
  whites.forEach((n) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'w';
    b.dataset.n = String(n);
    b.setAttribute('aria-label', noteName(n));
    b.setAttribute('aria-pressed', 'false');
    b.title = noteName(n);
    b.textContent = n % 12 === 0 ? noteName(n) : '';
    kbEl.appendChild(b);
  });
  for (let n = 48; n <= 72; ++n) {
    if (!NOTE_NAMES[n % 12].includes('#')) continue;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'b';
    b.dataset.n = String(n);
    b.setAttribute('aria-label', noteName(n));
    b.setAttribute('aria-pressed', 'false');
    b.title = noteName(n);
    const idx = whites.filter((w) => w < n).length;
    b.style.left = `${(100 * idx) / whites.length}%`;
    kbEl.appendChild(b);
  }
  kbEl.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-n]');
    if (!btn) return;
    const n = Number(btn.dataset.n);
    if (!Number.isFinite(n)) return;
    if (!state.meta) return;
    state.pick = clamp(n, 48, 72);
    state.target = 'pick';
    state.notice = '';
    invalidateResult();
    renderAll();
    requestCompute();
  });

  document.querySelectorAll('.vt-mode').forEach((btn) => {
    btn.addEventListener('click', () => changeMode(btn.dataset.m));
  });
  document.querySelectorAll('#vt-targets [data-t]').forEach((btn) => {
    btn.addEventListener('click', () => changeTarget(btn.dataset.t));
  });
  amtEl.addEventListener('input', () => {
    state.strength = clamp(Number(amtEl.value) / 100, 0, 1);
    amtoEl.textContent = `${Math.round(state.strength * 100)}%`;
    if (!state.meta) return;
    state.notice = '';
    invalidateResult();
    renderAll();
    requestCompute();
  });
  lenEl.addEventListener('input', () => changeLength(lenEl.value, true));
  lenEl.addEventListener('change', () => {
    let v = Number(lenEl.value);
    if (!Number.isFinite(v) || lenEl.value === '') v = 5;
    v = clamp(v, MIN_FREEZE, MAX_FREEZE);
    v = Math.round(v * 1000) / 1000;
    if (String(v) !== lenEl.value) lenEl.value = String(v);
    if (state.meta) changeLength(v, false);
    else state.freezeSeconds = v;
  });
  document.querySelectorAll('#vt-freeze [data-l]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const v = Number(btn.dataset.l);
      lenEl.value = String(v);
      if (state.meta) changeLength(String(v), false);
      else state.freezeSeconds = v;
    });
  });
  upBtn.addEventListener('click', () => applyOctave(1));
  downBtn.addEventListener('click', () => applyOctave(-1));
  undoBtn.addEventListener('click', () => undoOctave());

  dropBtn.addEventListener('click', () => {
    fileInput.click();
  });
  fileInput.addEventListener('change', () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (file) openFile(file);
  });
  resetBtn.addEventListener('click', () => {
    state.openSeq++;
    terminateWorker();
    stopPlayback();
    state.fileName = '';
    state.channels = null;
    state.meta = null;
    state.baseAnalysis = null;
    state.currentAnalysis = null;
    state.pitch = { t: [], midi: [], low: [] };
    state.duration = 0;
    state.frames = 0;
    state.mode = 'flat';
    state.target = 'near';
    state.pick = 60;
    state.strength = 1;
    state.freezeSeconds = 5;
    state.result = null;
    state.resultChannels = null;
    state.outputName = '';
    state.notice = '';
    state.loading = false;
    state.reading = false;
    state.busy = false;
    state.loadId = 0;
    state.seq = 0;
    state.octaveChanged = false;
    drag = null;
    keyDirty = null;
    fileInput.value = '';
    amtEl.value = '100';
    amtoEl.textContent = '100%';
    lenEl.value = '5';
    clearError();
    panel.hidden = true;
    dropBtn.hidden = false;
    statusEl.hidden = true;
    busyEl.hidden = true;
    updatePlayButtons();
    if (liveEl) liveEl.textContent = '';
    startWorker();
  });

  ['dragenter', 'dragover'].forEach((type) => {
    dropBtn.addEventListener(type, (e) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      dropBtn.classList.add('is-over');
    });
  });
  dropBtn.addEventListener('dragleave', () => dropBtn.classList.remove('is-over'));
  dropBtn.addEventListener('drop', (e) => {
    e.preventDefault();
    dropBtn.classList.remove('is-over');
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) openFile(file);
  });
  document.addEventListener('dragover', (e) => {
    if (!dropBtn.hidden) e.preventDefault();
  });
  document.addEventListener('drop', (e) => {
    if (!dropBtn.hidden) e.preventDefault();
  });

  playOrigBtn.addEventListener('click', () => togglePlay('orig'));
  playResBtn.addEventListener('click', () => togglePlay('res'));
  saveBtn.addEventListener('click', saveWav);
}

function setupResize() {
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(() => {
      if (!panel.hidden) draw();
    });
    ro.observe(cv);
  }
  window.addEventListener('resize', () => {
    if (!panel.hidden) draw();
  });
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      if (!panel.hidden) draw();
    });
  }
}

function init() {
  setupControls();
  setupHandles();
  setupResize();
  dropBtn.hidden = false;
  panel.hidden = true;
  errorEl.hidden = true;
  statusEl.hidden = true;
  busyEl.hidden = true;
  renderAll();
  startWorker();
}

init();
