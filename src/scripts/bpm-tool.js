// SPDX-License-Identifier: AGPL-3.0-only
// 「曲の BPM と調」ページの画面の JavaScript。
// 音声ファイルを開いて 48kHz・モノラルにそろえ、Web Worker で lab/bpm/dsp/ の
// analyzeSong を呼ぶ。結果の表示・直し・クリック音を重ねた再生・コピーを受け持つ。
// 曲はこのブラウザの中だけで処理し、どこにも送らない。
import {
  beatList,
  displayDownbeat,
  scheduleClickAt,
  stopScheduled,
  createClickBus,
  clamp01,
  CLICK_SCALE,
  keyIdFromName,
  parseKeyId,
  NOTE_NAMES,
} from '../../lab/bpm/listen-core.js';

const SAMPLE_RATE = 48000;
const BLOCK = 64;
const MAX_SECONDS = 600;
const ALLOWED_EXT = ['mp3', 'wav', 'ogg', 'm4a', 'mp4'];
const CANDIDATE_LABELS = [
  { type: 'half', label: '半分' },
  { type: 'twoThirds', label: '2/3' },
  { type: 'same', label: '1倍' },
  { type: 'threeHalves', label: '1.5倍' },
  { type: 'double', label: '倍' },
];

const $ = (id) => document.getElementById(id);

const panel = $('bt-panel');
const dropBtn = $('bt-drop');
const fileInput = $('bt-file');
const statusEl = $('bt-status');
const errorEl = $('bt-error');
const fnameEl = $('bt-fname');
const fmetaEl = $('bt-fmeta');
const resetBtn = $('bt-reset');
const bpmEl = $('bt-bpm');
const mulEl = $('bt-mul');
const downEl = $('bt-down');
const keysEl = $('bt-keys');
const driftEl = $('bt-drift');
const zoomCanvas = $('bt-zoom');
const overCanvas = $('bt-over');
const timeEl = $('bt-time');
const playBtn = $('bt-play');
const volEl = $('bt-vol');
const textEl = $('bt-text');
const copyBtn = $('bt-copy');
const liveEl = $('bt-live');

class InputError extends Error {
  constructor(message) {
    super(message);
    this.isInput = true;
  }
}

const state = {
  job: 0,
  song: null,
  result: null,
  bpm: 0,
  downbeat: 0,
  selectedKey: '',
  pos: 0,
  source: null,
  gainNode: null,
  startTime: 0,
  nextBeatTime: 0,
  clickBus: null,
  clickNodes: [],
  timer: 0,
  raf: 0,
  audioCtx: null,
  copyTimer: 0,
};

let worker = null;
let playStarting = false;
let draggingOverview = false;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function fmt(t) {
  return `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
}

function period() {
  return 60 / state.bpm;
}

function displayKey(name) {
  const id = keyIdFromName(name);
  const key = parseKeyId(id);
  if (!key) return String(name || '');
  return `${NOTE_NAMES[key.tonic]} ${key.mode === 'minor' ? 'マイナー' : 'メジャー'}`;
}

function displayedDownbeat() {
  const v = displayDownbeat(state.downbeat, state.bpm);
  return v > 4 * period() - 0.0005 ? 0 : v;
}

function resultText() {
  return `BPM ${state.bpm.toFixed(2)} / 1拍目 ${displayedDownbeat().toFixed(3)}秒 / 調 ${state.selectedKey}`;
}

function say(text) {
  if (liveEl) liveEl.textContent = text;
}

// ============================================================
// 案内・状態

function clearError() {
  errorEl.hidden = true;
  errorEl.textContent = '';
}

function showError(message) {
  errorEl.textContent = message;
  errorEl.hidden = false;
  say(message);
}

function setStatus(text) {
  statusEl.textContent = text;
  statusEl.hidden = !text;
  if (text) say(text);
}

function terminateWorker() {
  if (!worker) return;
  worker.onmessage = null;
  worker.onerror = null;
  try {
    worker.terminate();
  } catch {
    /* ignore */
  }
  worker = null;
}

function stopPlayback() {
  const wasPlaying = !!state.source;
  const song = state.song;
  const current = wasPlaying ? playbackNow() : state.pos;
  if (state.source) {
    const source = state.source;
    state.source = null;
    try {
      source.onended = null;
      source.stop();
    } catch {
      /* already stopped */
    }
    try {
      source.disconnect();
    } catch {
      /* ignore */
    }
  }
  if (state.gainNode) {
    try {
      state.gainNode.disconnect();
    } catch {
      /* ignore */
    }
    state.gainNode = null;
  }
  if (state.timer) {
    clearInterval(state.timer);
    state.timer = 0;
  }
  if (state.raf) {
    cancelAnimationFrame(state.raf);
    state.raf = 0;
  }
  stopScheduled(state.clickNodes);
  if (wasPlaying && song) state.pos = clamp(current, 0, song.duration);
  updatePlayButton();
}

function resetToDrop() {
  state.job++;
  playStarting = false;
  stopPlayback();
  terminateWorker();
  draggingOverview = false;
  state.song = null;
  state.result = null;
  state.bpm = 0;
  state.downbeat = 0;
  state.selectedKey = '';
  state.pos = 0;
  state.nextBeatTime = 0;
  if (state.copyTimer) {
    clearTimeout(state.copyTimer);
    state.copyTimer = 0;
  }
  copyBtn.textContent = '結果をコピー';
  clearError();
  setStatus('');
  mulEl.replaceChildren();
  keysEl.replaceChildren();
  bpmEl.textContent = '';
  downEl.textContent = '';
  textEl.textContent = '';
  timeEl.textContent = '';
  driftEl.hidden = true;
  panel.hidden = true;
  dropBtn.hidden = false;
  updatePlayButton();
  say('');
}

function fail(message) {
  resetToDrop();
  showError(message);
  if (statusEl) statusEl.hidden = true;
}

// ============================================================
// 音声ファイルを開く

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

async function decodeSongFile(file) {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (!ALLOWED_EXT.includes(ext)) {
    throw new InputError('mp3・wav・ogg・m4a・mp4 のファイルを選んでください。');
  }
  if (!file.size) {
    throw new InputError('ファイルが空です。別のファイルを選んでください。');
  }
  let buffer;
  try {
    buffer = await file.arrayBuffer();
  } catch {
    throw new InputError('ファイルを読み込めませんでした。別のファイルを選んでください。');
  }
  const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!OfflineCtx) {
    throw new InputError('このブラウザでは音声を読み込めません。別のブラウザでお試しください。');
  }
  let audioBuf;
  try {
    const ctx = new OfflineCtx(1, 1, SAMPLE_RATE);
    audioBuf = await ctx.decodeAudioData(buffer.slice(0));
  } catch {
    if ((ext === 'mp4' || ext === 'm4a') && !mp4HasAudioTrack(buffer)) {
      throw new InputError('音が入っていません。音声トラックのあるファイルを選んでください。');
    }
    if (ext === 'wav' && !wavHasData(buffer)) {
      throw new InputError('音が入っていません。音の入ったファイルを選んでください。');
    }
    throw new InputError('このファイルはブラウザで読めません。mp3・wav・ogg・m4a・mp4 の音の入ったファイルを選んでください。');
  }
  const frames = audioBuf.length;
  const channelCount = audioBuf.numberOfChannels;
  if (!frames || channelCount < 1) {
    throw new InputError('音が入っていません。音の入ったファイルを選んでください。');
  }
  const duration = frames / SAMPLE_RATE;
  if (duration > MAX_SECONDS + 1e-6) {
    throw new InputError('長すぎます。10分までの曲を選んでください。');
  }
  const mono = new Float32Array(frames);
  for (let c = 0; c < channelCount; ++c) {
    const data = audioBuf.getChannelData(c);
    for (let i = 0; i < frames; ++i) {
      const v = data[i];
      mono[i] += Number.isFinite(v) ? v / channelCount : 0;
    }
  }
  const peaks = new Float32Array(Math.ceil(frames / BLOCK));
  let peak = 0;
  let pmax = 1e-6;
  for (let i = 0; i < frames; ++i) {
    const v = Math.abs(mono[i]);
    if (v > peak) peak = v;
    const k = (i / BLOCK) | 0;
    if (v > peaks[k]) peaks[k] = v;
  }
  if (!(peak > 1e-6)) {
    throw new InputError('音が入っていません。無音ではないファイルを選んでください。');
  }
  for (let i = 0; i < peaks.length; ++i) {
    if (peaks[i] > pmax) pmax = peaks[i];
  }
  return { audioBuf, mono, peaks, pmax, duration };
}

function resultErrorMessage(result) {
  const reason = result && result.reason;
  if (reason === 'too short') {
    return '曲が短すぎます。もう少し長い曲を選んでください。';
  }
  if (reason === 'silence') {
    return '音が入っていません。無音ではないファイルを選んでください。';
  }
  return '拍を見つけられませんでした。拍がはっきりした曲を選んでください。';
}

function startWorker(job) {
  terminateWorker();
  try {
    worker = new Worker(new URL('./bpm-tool-worker.js', import.meta.url), { type: 'module' });
  } catch {
    worker = null;
    return null;
  }
  worker.onmessage = (event) => {
    if (job !== state.job) return;
    const msg = event.data || {};
    if (msg.id !== job) return;
    terminateWorker();
    if (!msg.ok || msg.error) {
      fail('調べている途中で止まりました。別の曲を選んでください。');
      return;
    }
    const result = msg.result;
    if (!result || result.status !== 'ok') {
      fail(resultErrorMessage(result));
      return;
    }
    showResult(result);
  };
  worker.onerror = (event) => {
    try {
      event.preventDefault();
    } catch {
      /* ignore */
    }
    if (job !== state.job) return;
    fail('調べている途中で止まりました。もう一度開いてください。');
  };
  return worker;
}

async function openFile(file) {
  resetToDrop();
  const job = state.job;
  setStatus('調べています…');
  try {
    const decoded = await decodeSongFile(file);
    if (job !== state.job) return;
    state.song = {
      name: file.name,
      audioBuffer: decoded.audioBuf,
      duration: decoded.duration,
      peaks: decoded.peaks,
      pmax: decoded.pmax,
    };
    const w = startWorker(job);
    if (!w) {
      fail('このブラウザでは計算を準備できませんでした。別のブラウザでお試しください。');
      return;
    }
    const mono = decoded.mono;
    w.postMessage({ id: job, samples: mono }, [mono.buffer]);
  } catch (err) {
    if (job !== state.job) return;
    fail(err && err.isInput ? err.message : 'ファイルを開けませんでした。もう一度選んでください。');
  }
}

// ============================================================
// 結果の表示

function showResult(result) {
  state.result = result;
  state.bpm = Number(Number(result.bpm).toFixed(2));
  const offset = result.downbeat && Number.isFinite(result.downbeat.offset)
    ? result.downbeat.offset
    : result.beatOffset;
  state.downbeat = Number.isFinite(offset) ? offset : 0;
  state.pos = 0;
  state.nextBeatTime = 0;

  const candidates = Array.isArray(result.bpmCandidates) ? result.bpmCandidates : [];
  const mulButtons = [];
  for (const { type, label } of CANDIDATE_LABELS) {
    const cand = candidates.find((c) => c.type === type);
    if (!cand || !Number.isFinite(Number(cand.bpm))) continue;
    const btn = document.createElement('button');
    const labelEl = document.createElement('span');
    btn.type = 'button';
    btn.value = Number(cand.bpm).toFixed(2);
    labelEl.textContent = label;
    btn.append(labelEl, Number(cand.bpm).toFixed(1));
    btn.addEventListener('click', () => {
      state.bpm = Number(btn.value);
      onChange();
    });
    mulButtons.push(btn);
  }
  mulEl.replaceChildren(...mulButtons);

  const keys = Array.isArray(result.keys) ? result.keys.slice(0, 3) : [];
  const keyButtons = [];
  for (const k of keys) {
    if (!k || !k.name) continue;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = displayKey(k.name);
    btn.addEventListener('click', () => {
      state.selectedKey = btn.textContent;
      onChange();
    });
    keyButtons.push(btn);
  }
  keysEl.replaceChildren(...keyButtons);
  state.selectedKey = keyButtons.length ? keyButtons[0].textContent : '';

  driftEl.hidden = !(result.drift && result.drift.steady === false);
  fnameEl.textContent = state.song.name;
  fmetaEl.textContent = fmt(state.song.duration);
  dropBtn.hidden = true;
  setStatus('');
  clearError();
  panel.hidden = false;
  onChange();
}

function onChange() {
  bpmEl.textContent = state.bpm.toFixed(2);
  downEl.textContent = displayedDownbeat().toFixed(3);
  const small = document.createElement('small');
  small.textContent = '秒';
  downEl.append(small);

  for (const btn of mulEl.children) {
    btn.setAttribute('aria-pressed', Number(btn.value) === state.bpm ? 'true' : 'false');
  }
  for (const btn of keysEl.children) {
    btn.setAttribute('aria-pressed', btn.textContent === state.selectedKey ? 'true' : 'false');
  }

  const text = resultText();
  textEl.textContent = text;
  say(text);

  if (state.source) {
    stopScheduled(state.clickNodes);
    state.nextBeatTime = Math.max(playbackNow(), state.pos);
    scheduleUpcomingClicks();
  }
  draw();
}

// ============================================================
// 再生とクリック音

function getAudioContext() {
  if (!state.audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) throw new Error('AudioContext is not available');
    state.audioCtx = new AC({ sampleRate: SAMPLE_RATE });
  }
  return state.audioCtx;
}

async function ensureAudioRunning() {
  const ctx = getAudioContext();
  if (ctx.state !== 'running') {
    let timer = 0;
    try {
      await Promise.race([
        ctx.resume(),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('resume timeout')), 3000);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  if (ctx.state !== 'running') throw new Error('AudioContext is not running');
  return ctx;
}

function playbackNow() {
  if (!state.source || !state.audioCtx) return state.pos;
  return Math.max(0, state.audioCtx.currentTime - state.startTime);
}

function updatePlayButton() {
  const on = !!state.source;
  playBtn.textContent = on ? '■ 止める' : '▶ 再生';
  playBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
}

function scheduleUpcomingClicks() {
  if (!state.source || !state.song || !state.audioCtx) return;
  const n = playbackNow();
  const duration = state.song.duration;
  const end = Math.min(n + 0.2, duration);
  if (state.nextBeatTime < end) {
    const beats = beatList(state.downbeat, state.bpm, state.nextBeatTime, end);
    for (const beat of beats) {
      if (beat.time >= state.nextBeatTime && beat.time < end) {
        scheduleClickAt(
          state.audioCtx,
          state.clickBus,
          state.startTime + beat.time,
          beat.isDownbeat,
          state.clickNodes,
        );
      }
    }
    state.nextBeatTime = end;
  }
  while (state.clickNodes.length && state.clickNodes[0].time < state.audioCtx.currentTime - 1) {
    state.clickNodes.shift();
  }
}

function tick() {
  if (!state.source || !state.song) return;
  const n = playbackNow();
  if (n >= state.song.duration) {
    stopPlayback();
    state.pos = 0;
    draw();
    return;
  }
  scheduleUpcomingClicks();
}

function loop() {
  draw();
  if (state.source) state.raf = requestAnimationFrame(loop);
  else state.raf = 0;
}

async function play() {
  const song = state.song;
  if (!song || state.source || playStarting) return;
  playStarting = true;
  const job = state.job;
  clearError();
  try {
    const ctx = await ensureAudioRunning();
    if (job !== state.job || state.song !== song) return;
    if (!state.clickBus) {
      state.clickBus = createClickBus(ctx, Number(volEl.value) / 100);
      state.clickBus.connect(ctx.destination);
    }
    if (state.pos >= song.duration - 0.05) state.pos = 0;
    const gain = ctx.createGain();
    gain.gain.value = 0.7;
    gain.connect(ctx.destination);
    const source = ctx.createBufferSource();
    source.buffer = song.audioBuffer;
    source.connect(gain);
    state.gainNode = gain;
    const startAt = ctx.currentTime + 0.06;
    const offset = clamp(state.pos, 0, Math.max(0, song.duration - 0.01));
    source.start(startAt, offset);
    state.source = source;
    state.startTime = startAt - state.pos;
    state.nextBeatTime = state.pos;
    updatePlayButton();
    scheduleUpcomingClicks();
    state.timer = setInterval(tick, 30);
    loop();
  } catch {
    if (job === state.job && state.song === song) {
      stopPlayback();
      draw();
      showError('再生できませんでした。ブラウザの音の設定を確かめて、もう一度「再生」を押してください。');
    }
  } finally {
    if (job === state.job) playStarting = false;
  }
}

function togglePlay() {
  if (state.source) {
    stopPlayback();
    draw();
    return;
  }
  play();
}

function seek(time) {
  if (!state.song) return;
  const wasPlaying = !!state.source;
  stopPlayback();
  state.pos = clamp(time, 0, Math.max(0, state.song.duration - 0.1));
  draw();
  if (wasPlaying) play();
}

// ============================================================
// 波形と拍の線

function fit(canvas) {
  const dpr = window.devicePixelRatio || 1;
  const W = canvas.clientWidth;
  const H = canvas.clientHeight;
  if (!W || !H) return null;
  const cw = Math.max(1, Math.round(W * dpr));
  const ch = Math.max(1, Math.round(H * dpr));
  if (canvas.width !== cw || canvas.height !== ch) {
    canvas.width = cw;
    canvas.height = ch;
  }
  const g = canvas.getContext('2d');
  if (!g) return null;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  return [g, W, H];
}

function zoomSpan() {
  return zoomCanvas.clientWidth < 500 ? 3 : 6;
}

function visualTime() {
  const latency = state.source && state.audioCtx ? state.audioCtx.outputLatency || 0 : 0;
  return Math.max(0, playbackNow() - latency);
}

function viewStart() {
  const span = zoomSpan();
  return Math.max(0, Math.min(state.song.duration - span, visualTime() - span * 0.25));
}

function drawWave(g, W, H, a, b, top) {
  const peaks = state.song.peaks;
  const pmax = state.song.pmax;
  g.fillStyle = '#9fc0de';
  for (let x = 0; x < W; x++) {
    let m = 0;
    const i0 = Math.floor(((a + ((b - a) * x) / W) * SAMPLE_RATE) / BLOCK);
    const i1 = Math.max(1, Math.ceil(((a + ((b - a) * (x + 1)) / W) * SAMPLE_RATE) / BLOCK));
    for (let i = i0; i < i1 && i < peaks.length; i++) {
      if (peaks[i] > m) m = peaks[i];
    }
    const h = Math.max(1, (m / pmax) * (H - top - 8));
    g.fillRect(x, top + (H - top - h) / 2, 1, h);
  }
}

function draw() {
  if (!state.song || panel.hidden) return;
  const song = state.song;
  const duration = song.duration;
  const t = visualTime();
  const latency = state.source && state.audioCtx ? state.audioCtx.outputLatency || 0 : 0;
  const start = Math.max(
    0,
    Math.min(duration - zoomSpan(), playbackNow() - latency - zoomSpan() * 0.25),
  );
  const span = zoomSpan();

  const zoom = fit(zoomCanvas);
  if (zoom) {
    const [g, W, H] = zoom;
    drawWave(g, W, H, start, start + span, 20);
    g.font = '700 12px "IBM Plex Sans JP",sans-serif';
    for (const beat of beatList(state.downbeat, state.bpm, start, start + span)) {
      if (beat.time < 0) continue;
      const x = ((beat.time - start) / span) * W;
      g.fillStyle = beat.isDownbeat ? '#d2601a' : '#4b97dc';
      g.fillRect(
        x - (beat.isDownbeat ? 1.5 : 1),
        beat.isDownbeat ? 0 : 20,
        beat.isDownbeat ? 3 : 2,
        H,
      );
      if (beat.isDownbeat && x < W - 30) {
        g.fillStyle = '#a8480f';
        g.fillText('1拍目', x + 6, 14);
      }
    }
    g.fillStyle = '#14233f';
    g.fillRect(((t - start) / span) * W - 1, 0, 2, H);
  }

  const over = fit(overCanvas);
  if (over) {
    const [g, W, H] = over;
    drawWave(g, W, H, 0, duration, 0);
    g.fillStyle = 'rgba(13,79,140,.18)';
    g.fillRect((start / duration) * W, 0, Math.max(3, (span / duration) * W), H);
    g.fillStyle = '#14233f';
    g.fillRect((t / duration) * W - 1, 0, 2, H);
  }

  timeEl.textContent = `${fmt(t)} / ${fmt(duration)}`;
  overCanvas.setAttribute('aria-valuemin', '0');
  overCanvas.setAttribute('aria-valuemax', String(Math.floor(duration)));
  overCanvas.setAttribute('aria-valuenow', String(Math.floor(t)));
  overCanvas.setAttribute('aria-valuetext', fmt(t));
}

// ============================================================
// 操作

function setupControls() {
  dropBtn.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (file) openFile(file);
  });
  window.addEventListener('dragover', (e) => {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    dropBtn.classList.add('is-over');
  });
  window.addEventListener('dragleave', (e) => {
    if (!e.relatedTarget) dropBtn.classList.remove('is-over');
  });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dropBtn.classList.remove('is-over');
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) openFile(file);
  });

  resetBtn.addEventListener('click', resetToDrop);
  playBtn.addEventListener('click', togglePlay);
  volEl.addEventListener('input', () => {
    if (state.clickBus) {
      state.clickBus.gain.value = clamp01(Number(volEl.value) / 100) * CLICK_SCALE;
    }
  });

  for (const btn of document.querySelectorAll('[data-b]')) {
    btn.addEventListener('click', () => {
      if (!state.song) return;
      state.downbeat += Number(btn.dataset.b) * period();
      onChange();
    });
  }
  for (const btn of document.querySelectorAll('[data-j]')) {
    btn.addEventListener('click', () => {
      if (!state.song) return;
      const j = Number(btn.dataset.j);
      seek(j * (state.song.duration - (j === 1 ? 20 : 0)));
    });
  }
  zoomCanvas.addEventListener('click', (e) => {
    if (!state.song) return;
    seek(viewStart() + (e.offsetX / zoomCanvas.clientWidth) * zoomSpan());
  });

  const overviewSeek = (e) => {
    if (!state.song) return;
    const rect = overCanvas.getBoundingClientRect();
    if (!rect.width) return;
    const ratio = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    seek(ratio * state.song.duration);
  };
  overCanvas.addEventListener('pointerdown', (e) => {
    if (!state.song) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    draggingOverview = true;
    try {
      overCanvas.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    overviewSeek(e);
  });
  overCanvas.addEventListener('pointermove', (e) => {
    if (draggingOverview) overviewSeek(e);
  });
  const endOverviewDrag = () => {
    draggingOverview = false;
  };
  overCanvas.addEventListener('pointerup', endOverviewDrag);
  overCanvas.addEventListener('pointercancel', endOverviewDrag);
  overCanvas.addEventListener('keydown', (e) => {
    if (!state.song) return;
    const delta = e.key === 'ArrowLeft' ? -5 : e.key === 'ArrowRight' ? 5 : 0;
    if (!delta) return;
    e.preventDefault();
    seek(playbackNow() + delta);
  });

  copyBtn.addEventListener('click', async () => {
    if (state.copyTimer) {
      clearTimeout(state.copyTimer);
      state.copyTimer = 0;
    }
    try {
      await navigator.clipboard.writeText(resultText());
      copyBtn.textContent = 'コピーしました';
      say('コピーしました');
    } catch {
      copyBtn.textContent = 'コピーできませんでした';
      say('コピーできませんでした');
    }
    state.copyTimer = setTimeout(() => {
      copyBtn.textContent = '結果をコピー';
      state.copyTimer = 0;
    }, 1800);
  });
}

function setupResize() {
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
  setupResize();
  dropBtn.hidden = false;
  panel.hidden = true;
  errorEl.hidden = true;
  statusEl.hidden = true;
  updatePlayButton();
}

init();
