// できたページ (../bpm-lab/listen/) を Edge (ヘッドレス) で開き、画面の操作を
// 実際に押して確かめる。1440px と 390px の見た目 (はみ出し・文字切れ・重なり・
// 文字の大きさ・押す所の高さ) も確かめ、曲名を番号に替えた写真を撮る。
// 自分で起動した HTTP サーバーと Edge は最後に止める。ポート 8950 は使わない。
import fs from 'node:fs';
import path from 'node:path';
import { repoRoot, bpmLabDir, fmt } from './audio-utils.mjs';
import { launchEdge, MIME, startHttpServer, waitFor } from './edge-utils.mjs';

const listenDir = path.join(bpmLabDir, 'listen');
const reportDir = path.join(repoRoot, 'report', 'bpm-lab-2');

const layoutCheckExpr = `(() => {
  const issues = [];
  const vw = window.innerWidth;
  const docW = document.documentElement.scrollWidth;
  if (docW > vw + 1) issues.push('document scrollWidth ' + docW + ' > viewport ' + vw);
  const visible = (el) => {
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden') return false;
    if (el.closest('[hidden]')) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const desc = (el) => el.tagName + (el.id ? '#' + el.id : '') + (el.className ? '.' + String(el.className).split(/\\s+/).join('.') : '');
  for (const el of document.querySelectorAll('body *')) {
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.right > vw + 0.6 || r.left < -0.6) {
      issues.push(desc(el) + ' out of viewport: left=' + r.left.toFixed(1) + ' right=' + r.right.toFixed(1));
    }
  }
  let minFont = Infinity;
  let minFontDesc = '';
  for (const el of document.querySelectorAll('body *')) {
    if (['SCRIPT', 'STYLE', 'OPTION'].includes(el.tagName)) continue;
    if (!visible(el)) continue;
    let ownText = false;
    for (const n of el.childNodes) if (n.nodeType === 3 && n.textContent.trim()) ownText = true;
    if (!ownText) continue;
    const fs = parseFloat(getComputedStyle(el).fontSize);
    if (fs < minFont) { minFont = fs; minFontDesc = desc(el); }
    if (fs < 14) issues.push('font too small (' + fs + 'px): ' + desc(el) + ' ' + el.textContent.trim().slice(0, 24));
  }
  let minControlHeight = Infinity;
  let minControlDesc = '';
  const controls = document.querySelectorAll('button, select, input[type="number"], input[type="range"], label');
  for (const el of controls) {
    if (!visible(el)) continue;
    const h = el.getBoundingClientRect().height;
    if (h < minControlHeight) { minControlHeight = h; minControlDesc = desc(el); }
    if (h < 39.5) issues.push('control too short (' + h.toFixed(1) + 'px): ' + desc(el));
  }
  const clipSel = 'h1,h2,p,button,label,select,.stat-value,.stat-label,.badge,.note,.hint,.lead,.meta,.value,.time,.status,.record-label,.seg-option,.eyebrow';
  for (const el of document.querySelectorAll(clipSel)) {
    if (!visible(el)) continue;
    if (el.scrollWidth > el.clientWidth + 1) {
      issues.push('text clipped horizontally: ' + desc(el) + ' scroll=' + el.scrollWidth + ' client=' + el.clientWidth);
    }
    if (el.scrollHeight > el.clientHeight + 1) {
      issues.push('text clipped vertically: ' + desc(el) + ' scroll=' + el.scrollHeight + ' client=' + el.clientHeight);
    }
  }
  const groups = document.querySelectorAll('.controls, .jump-row, .position-row, .record-options, .summary-grid, .key-buttons, .song-row, .record-row');
  for (const group of groups) {
    const kids = Array.from(group.children).filter(visible);
    for (let i = 0; i < kids.length; ++i) for (let j = i + 1; j < kids.length; ++j) {
      const a = kids[i].getBoundingClientRect(), b = kids[j].getBoundingClientRect();
      if (a.right > b.left + 0.5 && b.right > a.left + 0.5 && a.bottom > b.top + 0.5 && b.bottom > a.top + 0.5) {
        issues.push('overlap in ' + desc(group) + ': ' + desc(kids[i]) + ' / ' + desc(kids[j]));
      }
    }
  }
  const allInteractive = Array.from(document.querySelectorAll('button, select, input, label')).filter(visible);
  for (let i = 0; i < allInteractive.length; ++i) {
    for (let j = i + 1; j < allInteractive.length; ++j) {
      const x = allInteractive[i], y = allInteractive[j];
      if (x.contains(y) || y.contains(x)) continue;
      const a = x.getBoundingClientRect(), b = y.getBoundingClientRect();
      if (a.right > b.left + 0.5 && b.right > a.left + 0.5 && a.bottom > b.top + 0.5 && b.bottom > a.top + 0.5) {
        issues.push('interactive overlap: ' + desc(x) + ' / ' + desc(y));
      }
    }
  }
  return {
    viewportWidth: vw,
    documentWidth: docW,
    documentHeight: document.documentElement.scrollHeight,
    minFont,
    minFontDesc,
    minControlHeight,
    minControlDesc,
    issues,
  };
})()`;

function serveListen(req, res) {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  let rel = urlPath === '/' ? '/index.html' : urlPath;
  const file = path.normalize(path.join(listenDir, rel));
  if (!file.startsWith(listenDir)) { res.writeHead(403); res.end('forbidden'); return; }
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
    return;
  }
  const size = fs.statSync(file).size;
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Content-Length': size });
  fs.createReadStream(file).pipe(res);
}

export async function verifyListen({ writeReport = true } = {}) {
  if (!fs.existsSync(path.join(listenDir, 'index.html'))) {
    throw new Error('listen/index.html がありません。先に build-listen.mjs を実行してください。');
  }
  if (writeReport) fs.mkdirSync(reportDir, { recursive: true });
  const server = await startHttpServer(serveListen);
  const httpPort = server.address().port;
  const baseUrl = `http://127.0.0.1:${httpPort}/`;
  const session = await launchEdge({ width: 1440, height: 900 });
  try {
    const evaluate = session.evaluate;
    const waitState = (fn, timeout = 20000) => waitFor(async () => {
      const raw = await evaluate('JSON.stringify(window.__bpmLab.state())');
      const st = JSON.parse(raw);
      return fn(st) ? st : null;
    }, timeout, 80);
    const getState = async () => JSON.parse(await evaluate('JSON.stringify(window.__bpmLab.state())'));
    const waitReady = async () => {
      await waitFor(async () => evaluate('document.readyState === "complete" && !!window.__bpmLab && window.__bpmLab.state().songs === 7'), 30000, 100);
      await waitState((s) => s.fetched, 20000);
    };

    await session.navigate(baseUrl + 'index.html');
    await session.send('Page.bringToFront');
    try {
      await session.send('Browser.grantPermissions', {
        origin: baseUrl.replace(/\/$/, ''),
        permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'],
      });
    } catch { /* clipboard fallback is also checked */ }
    await waitReady();

    const optionInfo = JSON.parse(await evaluate(`JSON.stringify(Array.from(document.getElementById('song-select').options).map((o) => ({ value: o.value, text: o.textContent })))`));
    const songOptions = {
      count: optionInfo.length,
      numbersOk: optionInfo.every((o, i) => o.value === 'song' + (i + 1) && o.text.startsWith('曲' + (i + 1))),
      titlesPresent: optionInfo.every((o, i) => o.text.trim().length > ('曲' + (i + 1)).length),
    };
    const pageTextChecks = JSON.parse(await evaluate(`JSON.stringify({
      note: document.querySelector('.stat .note') ? document.querySelector('.stat .note').textContent : '',
      hasConfidence: document.body.innerText.includes('自信'),
      bpmBadge: document.querySelectorAll('.badge').length,
      bpmValue: document.getElementById('bpm-value').textContent,
      downbeatValue: document.getElementById('downbeat-value').textContent,
      keyValue: document.getElementById('key-value').textContent
    })`));

    const initial = await getState();
    const results = {
      songOptions,
      pageTextChecks,
      initial: {
        selectedSongId: initial.selectedSongId,
        bpmDisplay: initial.bpmDisplay,
        downbeatDisplay: initial.downbeatDisplay,
        keyLabel: initial.keyLabel,
        statuses: initial.statuses,
        candidateCount: initial.candidateCount,
        keyOptionCount: initial.keyOptionCount,
        clickOn: initial.clickOn,
        clickVolume: initial.clickVolume,
        chordVolume: initial.chordVolume,
      },
    };

    //==== 1440px のレイアウト (操作前) ====
    results.layout1440Before = await evaluate(layoutCheckExpr);

    //==== 再生・停止・位置・移動 ====
    const play = {};
    await evaluate('document.getElementById("play-btn").click()');
    const stPlay = await waitState((s) => s.playing && s.position > 0.15, 25000);
    play.started = { playing: stPlay.playing, audioReady: stPlay.audioReady, position: stPlay.position };
    await evaluate('document.getElementById("play-btn").click()');
    const stStopped = await waitState((s) => !s.playing, 10000);
    play.stopped = { playing: stStopped.playing, position: stStopped.position };

    await evaluate('document.getElementById("jump-end").click()');
    const stEnd = await getState();
    play.jumpEnd = { position: stEnd.position, expected: Math.max(0, stEnd.duration - 20) };
    await evaluate('document.getElementById("jump-mid").click()');
    const stMid = await getState();
    play.jumpMid = { position: stMid.position, expected: stMid.duration / 2 };
    await evaluate('document.getElementById("jump-start").click()');
    const stStart = await getState();
    play.jumpStart = { position: stStart.position };
    await evaluate('(() => { const p = document.getElementById("position"); p.value = "12.34"; p.dispatchEvent(new Event("input", { bubbles: true })); return true; })()');
    const stSeek = await getState();
    play.positionInput = { position: stSeek.position };

    await evaluate('document.getElementById("jump-start").click()');
    await evaluate('document.getElementById("play-btn").click()');
    await waitState((s) => s.playing && s.position > 0.1, 25000);
    await evaluate('document.getElementById("jump-mid").click()');
    const stMidPlay = await waitState((s) => s.playing && Math.abs(s.position - s.duration / 2) < 0.8, 10000);
    play.jumpMidWhilePlaying = { playing: stMidPlay.playing, position: stMidPlay.position, expected: stMidPlay.duration / 2 };
    await evaluate('document.getElementById("play-btn").click()');
    await waitState((s) => !s.playing, 10000);
    results.play = play;

    //==== クリック ====
    const click = {};
    await evaluate('document.getElementById("click-on").click()');
    click.off = (await getState()).clickOn;
    await evaluate('document.getElementById("click-on").click()');
    click.on = (await getState()).clickOn;
    await evaluate('(() => { const v = document.getElementById("click-volume"); v.value = "30"; v.dispatchEvent(new Event("input", { bubbles: true })); return true; })()');
    const stClickVol = await getState();
    click.volume = stClickVol.clickVolume;
    click.volumeLabel = await evaluate('document.getElementById("click-volume-value").textContent');
    results.click = click;

    //==== BPM の直し ====
    const bpm = {};
    const b0 = await getState();
    bpm.base = b0.bpm;
    await evaluate('document.getElementById("bpm-half").click()');
    bpm.half = await getState();
    await evaluate('document.getElementById("bpm-double").click()');
    bpm.halfThenDouble = await getState();
    await evaluate('document.getElementById("bpm-double").click()');
    bpm.double = await getState();
    await evaluate('document.getElementById("bpm-half").click()');
    bpm.doubleThenHalf = await getState();
    await evaluate('(() => { const i = document.getElementById("bpm-input"); i.value = "150.25"; i.dispatchEvent(new Event("input", { bubbles: true })); i.dispatchEvent(new Event("change", { bubbles: true })); return true; })()');
    bpm.numeric = await getState();
    await evaluate('(() => { const i = document.getElementById("bpm-input"); i.value = ' + JSON.stringify(b0.baseBpm.toFixed(2)) + '; i.dispatchEvent(new Event("change", { bubbles: true })); return true; })()');
    bpm.restored = await getState();

    // 再生中に直すと、予約がすぐやり直される。
    await evaluate('document.getElementById("jump-start").click()');
    await evaluate('document.getElementById("play-btn").click()');
    await waitState((s) => s.playing && s.position > 0.05, 25000);
    const beforeLive = await getState();
    await evaluate('document.getElementById("bpm-half").click()');
    const stLive = await waitState((s) => s.playing && s.rescheduleCount > beforeLive.rescheduleCount, 5000);
    bpm.liveReschedule = { before: beforeLive.rescheduleCount, after: stLive.rescheduleCount, playing: stLive.playing, bpm: stLive.bpm };
    await evaluate('document.getElementById("play-btn").click()');
    await waitState((s) => !s.playing, 10000);
    // 元の BPM に戻す。
    await evaluate('document.getElementById("bpm-double").click()');
    bpm.afterRestore = await getState();
    results.bpm = bpm;

    //==== 1拍目の直し ====
    const db = {};
    const d0 = await getState();
    db.before = { bpm: d0.bpm, downbeatSec: d0.downbeatSec, phaseShiftBeats: d0.phaseShiftBeats, shiftMs: d0.shiftMs };
    const P = 60 / d0.bpm;
    await evaluate('document.getElementById("downbeat-next").click()');
    const dNext = await getState();
    db.next = { downbeatSec: dNext.downbeatSec, phaseShiftBeats: dNext.phaseShiftBeats };
    await evaluate('document.getElementById("downbeat-prev").click()');
    const dPrev = await getState();
    db.prev = { downbeatSec: dPrev.downbeatSec, phaseShiftBeats: dPrev.phaseShiftBeats };
    await evaluate('document.getElementById("shift-plus").click()');
    const dPlus = await getState();
    db.plus = { downbeatSec: dPlus.downbeatSec, shiftMs: dPlus.shiftMs };
    await evaluate('document.getElementById("shift-minus").click()');
    const dMinus = await getState();
    db.minus = { downbeatSec: dMinus.downbeatSec, shiftMs: dMinus.shiftMs };
    db.period = P;
    db.expectedNextDelta = P;
    db.expectedShiftDelta = 0.005;

    await evaluate('document.getElementById("play-btn").click()');
    await waitState((s) => s.playing && s.position > 0.05, 25000);
    const beforeShiftLive = await getState();
    await evaluate('document.getElementById("shift-plus").click()');
    const stShiftLive = await waitState((s) => s.playing && s.rescheduleCount > beforeShiftLive.rescheduleCount, 5000);
    db.liveReschedule = { before: beforeShiftLive.rescheduleCount, after: stShiftLive.rescheduleCount, playing: stShiftLive.playing, shiftMs: stShiftLive.shiftMs };
    await evaluate('document.getElementById("play-btn").click()');
    await waitState((s) => !s.playing, 10000);
    await evaluate('document.getElementById("shift-minus").click()');
    db.afterRestore = await getState();
    results.downbeat = db;

    //==== 調の候補と主和音 ====
    const key = {};
    const cands = JSON.parse(await evaluate(`JSON.stringify(Array.from(document.querySelectorAll('#key-candidates .key-btn')).map((b) => ({ id: b.dataset.keyId, text: b.textContent })))`));
    key.candidates = cands.map((c) => ({ id: c.id, hasMode: /メジャー|マイナー/.test(c.text) }));
    await evaluate('document.querySelector("#key-candidates .key-btn").click()');
    const k1 = await getState();
    key.pressedFirst = { chordKeyId: k1.chordKeyId, keyId: k1.keyId, keyLabel: k1.keyLabel, chordStatus: k1.chordStatus };
    await evaluate('document.querySelector("#key-candidates .key-btn").click()');
    const k1off = await getState();
    key.pressedAgain = { chordKeyId: k1off.chordKeyId, keyId: k1off.keyId, chordStatus: k1off.chordStatus };
    await evaluate('document.querySelectorAll("#key-candidates .key-btn")[1].click()');
    const k2 = await getState();
    key.pressedSecond = { chordKeyId: k2.chordKeyId, keyId: k2.keyId, keyLabel: k2.keyLabel };
    await evaluate('(() => { const v = document.getElementById("chord-volume"); v.value = "50"; v.dispatchEvent(new Event("input", { bubbles: true })); return true; })()');
    const kv = await getState();
    key.volume = kv.chordVolume;
    key.volumeLabel = await evaluate('document.getElementById("chord-volume-value").textContent');
    await evaluate('(() => { const s = document.getElementById("key-select"); s.value = "0-major"; s.dispatchEvent(new Event("change", { bubbles: true })); return true; })()');
    const kSel = await getState();
    key.selected24 = { keyId: kSel.keyId, chordKeyId: kSel.chordKeyId, keyLabel: kSel.keyLabel, keyOptionCount: kSel.keyOptionCount };
    await evaluate('document.getElementById("chord-stop").click()');
    const kStop = await getState();
    key.stopped = { chordKeyId: kStop.chordKeyId, keyId: kStop.keyId, chordStatus: kStop.chordStatus };
    // 再生中に主和音が予約されるか。
    await evaluate('document.querySelector("#key-candidates .key-btn").click()');
    await evaluate('document.getElementById("play-btn").click()');
    const stChordPlay = await waitState((s) => s.playing && s.chordScheduledCount > 0, 25000);
    key.scheduledWhilePlaying = { playing: stChordPlay.playing, chordScheduledCount: stChordPlay.chordScheduledCount, chordKeyId: stChordPlay.chordKeyId };
    await evaluate('document.getElementById("play-btn").click()');
    await waitState((s) => !s.playing, 10000);
    await evaluate('document.getElementById("chord-stop").click()');
    results.key = key;

    //==== 記録と保存 ====
    const rec = {};
    await evaluate('document.querySelector(\'input[name="rec-bpm"][value="ok"]\').click()');
    await evaluate('document.querySelector(\'input[name="rec-downbeat"][value="fixed"]\').click()');
    await evaluate('document.querySelector(\'input[name="rec-key"][value="unknown"]\').click()');
    const r1 = await getState();
    rec.song1Set = { ...r1.statuses };
    await evaluate('(() => { const s = document.getElementById("song-select"); s.value = "song2"; s.dispatchEvent(new Event("change", { bubbles: true })); return true; })()');
    await waitState((s) => s.selectedSongId === 'song2', 10000);
    const r2 = await getState();
    rec.song2Initial = { selectedLabel: r2.selectedLabel, statuses: { ...r2.statuses }, bpmDisplay: r2.bpmDisplay };
    await evaluate('document.querySelector(\'input[name="rec-bpm"][value="unknown"]\').click()');
    await evaluate('(() => { const i = document.getElementById("bpm-input"); i.value = "123.45"; i.dispatchEvent(new Event("change", { bubbles: true })); return true; })()');
    await evaluate('(() => { const s = document.getElementById("song-select"); s.value = "song1"; s.dispatchEvent(new Event("change", { bubbles: true })); return true; })()');
    await waitState((s) => s.selectedSongId === 'song1', 10000);
    const r1back = await getState();
    rec.song1Restored = { statuses: { ...r1back.statuses }, bpmDisplay: r1back.bpmDisplay, keyLabel: r1back.keyLabel, phaseShiftBeats: r1back.phaseShiftBeats, shiftMs: r1back.shiftMs };
    results.record = rec;

    // 読み直しても残る。
    await session.reload();
    await waitReady();
    const rReload = await getState();
    results.record.afterReload = {
      selectedSongId: rReload.selectedSongId,
      statuses: { ...rReload.statuses },
      bpmDisplay: rReload.bpmDisplay,
      keyLabel: rReload.keyLabel,
      clickVolume: rReload.clickVolume,
      phaseShiftBeats: rReload.phaseShiftBeats,
      shiftMs: rReload.shiftMs,
    };

    // 全曲の記録をコピー。
    await evaluate('document.getElementById("copy-btn").click()');
    const stCopy = await waitState((s) => s.lastCopied && s.lastCopied.length > 0, 5000);
    const lines = stCopy.lastCopied.split('\n');
    results.copy = {
      lineCount: lines.length,
      allNumbered: lines.every((l, i) => l.startsWith('曲' + (i + 1) + ' ')),
      line1: lines[0],
      line1Format: /^曲1 BPM \d+\.\d{2} 合っている \/ 1拍目 \d+\.\d{3}秒 直した \/ 調 \S+(メジャー|マイナー) 分からない$/.test(lines[0] || ''),
      line2: lines[1],
      line2Format: /^曲2 BPM 123\.45 分からない \/ 1拍目 \d+\.\d{3}秒 未選択 \/ 調 \S+(メジャー|マイナー) 未選択$/.test(lines[1] || ''),
      line3Unselected: /^曲3 BPM \d+\.\d{2} 未選択 \/ 1拍目 \d+\.\d{3}秒 未選択 \/ 調 \S+(メジャー|マイナー) 未選択$/.test(lines[2] || ''),
      copyStatus: stCopy.copyStatus,
    };

    //==== 曲名を番号に替えた画面で写真を撮る ====
    await evaluate('localStorage.clear(); true');
    await session.navigate(baseUrl + 'index.html?numbers=1');
    await waitReady();
    const titleCheck = await evaluate(`(async () => {
      const d = await (await fetch('./data.json')).json();
      const texts = Array.from(document.getElementById('song-select').options).map((o) => o.textContent);
      const body = document.body.innerText;
      return {
        optionsOnlyNumbers: texts.every((t, i) => t === '曲' + (i + 1)),
        anyTitleVisible: d.songs.some((s) => s.title && body.includes(s.title)),
        maskTitles: window.__bpmLab.state().maskTitles
      };
    })()`);
    results.maskedScreenshot = titleCheck;

    results.layout1440 = await evaluate(layoutCheckExpr);
    const metrics1440 = await session.send('Page.getLayoutMetrics');
    const content1440 = metrics1440.cssContentSize || metrics1440.contentSize;
    const shot1440 = await session.send('Page.captureScreenshot', {
      format: 'png', captureBeyondViewport: true, fromSurface: true,
      clip: { x: 0, y: 0, width: Math.ceil(content1440.width), height: Math.ceil(content1440.height), scale: 1 },
    });
    if (writeReport) fs.writeFileSync(path.join(reportDir, 'listen-1440.png'), Buffer.from(shot1440.data, 'base64'));

    await session.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await new Promise((r) => setTimeout(r, 500));
    results.layout390 = await evaluate(layoutCheckExpr);
    const metrics390 = await session.send('Page.getLayoutMetrics');
    const content390 = metrics390.cssContentSize || metrics390.contentSize;
    const shot390 = await session.send('Page.captureScreenshot', {
      format: 'png', captureBeyondViewport: true, fromSurface: true,
      clip: { x: 0, y: 0, width: Math.ceil(content390.width), height: Math.ceil(content390.height), scale: 1 },
    });
    if (writeReport) fs.writeFileSync(path.join(reportDir, 'listen-390.png'), Buffer.from(shot390.data, 'base64'));
    await session.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

    const externalRequests = session.requests
      .map((r) => r.url)
      .filter((u) => !u.startsWith(baseUrl) && !u.startsWith('data:') && !u.startsWith('blob:'));
    const audioRequests = session.requests.filter((r) => /\/audio\/song\d+\.mp3$/.test(new URL(r.url).pathname));
    const audioWithRange = audioRequests.filter((r) => Object.keys(r.headers).some((k) => k.toLowerCase() === 'range'));
    results.network = {
      requestCount: session.requests.length,
      audioRequestCount: audioRequests.length,
      audioWithRange: audioWithRange.length,
      externalRequests,
    };
    results.exceptions = session.exceptions.slice();
    results.consoleErrors = session.consoleErrors.slice();
    results.failedRequests = session.failedRequests.slice();
    return results;
  } finally {
    await session.close();
    await new Promise((r) => server.close(r));
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const res = await verifyListen();
  console.log('layout1440:', JSON.stringify(res.layout1440));
  console.log('layout390:', JSON.stringify(res.layout390));
  console.log('initial:', JSON.stringify(res.initial));
  console.log('play:', JSON.stringify(res.play));
  console.log('bpm:', JSON.stringify({
    base: res.bpm.base, half: res.bpm.half.bpm, halfThenDouble: res.bpm.halfThenDouble.bpm,
    double: res.bpm.double.bpm, doubleThenHalf: res.bpm.doubleThenHalf.bpm,
    numeric: res.bpm.numeric.bpm, liveReschedule: res.bpm.liveReschedule, afterRestore: res.bpm.afterRestore.bpm,
  }));
  console.log('downbeat:', JSON.stringify(res.downbeat));
  console.log('key:', JSON.stringify(res.key));
  console.log('record:', JSON.stringify(res.record));
  console.log('copy:', JSON.stringify(res.copy));
  console.log('network:', JSON.stringify(res.network));
  console.log('exceptions:', res.exceptions.length, res.exceptions);
  console.log('consoleErrors:', res.consoleErrors.length, res.consoleErrors);
  console.log('failedRequests:', res.failedRequests.length, res.failedRequests);
  const checks = [];
  checks.push(res.songOptions.count === 7 && res.songOptions.numbersOk && res.songOptions.titlesPresent);
  checks.push(res.pageTextChecks.note === '速さが半分・倍に感じたら、下のボタンで直してください');
  checks.push(!res.pageTextChecks.hasConfidence);
  checks.push(/^\d+\.\d{2}$/.test(res.pageTextChecks.bpmValue));
  checks.push(/^\d+\.\d{3} 秒$/.test(res.pageTextChecks.downbeatValue));
  checks.push(/(メジャー|マイナー)$/.test(res.pageTextChecks.keyValue));
  checks.push(res.initial.statuses.bpm === null && res.initial.statuses.downbeat === null && res.initial.statuses.key === null);
  checks.push(res.initial.candidateCount === 3 && res.initial.keyOptionCount === 24);
  checks.push(res.play.started.playing && res.play.started.audioReady && res.play.started.position > 0.15);
  checks.push(!res.play.stopped.playing);
  checks.push(Math.abs(res.play.jumpEnd.position - res.play.jumpEnd.expected) < 0.05);
  checks.push(Math.abs(res.play.jumpMid.position - res.play.jumpMid.expected) < 0.05);
  checks.push(Math.abs(res.play.jumpStart.position) < 0.01);
  checks.push(Math.abs(res.play.positionInput.position - 12.34) < 0.02);
  checks.push(res.play.jumpMidWhilePlaying.playing && Math.abs(res.play.jumpMidWhilePlaying.position - res.play.jumpMidWhilePlaying.expected) < 0.8);
  checks.push(res.click.off === false && res.click.on === true && res.click.volume === 30 && res.click.volumeLabel === '30%');
  checks.push(Math.abs(res.bpm.half.bpm - res.bpm.base / 2) < 0.01);
  checks.push(Math.abs(res.bpm.halfThenDouble.bpm - res.bpm.base) < 0.01);
  checks.push(Math.abs(res.bpm.double.bpm - res.bpm.base * 2) < 0.01);
  checks.push(Math.abs(res.bpm.doubleThenHalf.bpm - res.bpm.base) < 0.01);
  checks.push(Math.abs(res.bpm.numeric.bpm - 150.25) < 0.001 && res.bpm.numeric.bpmDisplay === '150.25');
  checks.push(res.bpm.liveReschedule.playing && res.bpm.liveReschedule.after > res.bpm.liveReschedule.before);
  checks.push(res.downbeat.next.phaseShiftBeats === 1 && res.downbeat.prev.phaseShiftBeats === 0);
  checks.push(Math.abs(res.downbeat.prev.downbeatSec - res.downbeat.before.downbeatSec) < 0.002);
  const wrap = (d, period4) => { let x = d % period4; if (x < 0) x += period4; return x; };
  const nextDelta = wrap(res.downbeat.next.downbeatSec - res.downbeat.before.downbeatSec, 4 * res.downbeat.period);
  const plusDelta = wrap(res.downbeat.plus.downbeatSec - res.downbeat.before.downbeatSec, 4 * res.downbeat.period);
  checks.push(Math.abs(nextDelta - res.downbeat.period) < 0.003);
  checks.push(Math.abs(plusDelta - 0.005) < 0.003);
  checks.push(Math.abs(res.downbeat.minus.shiftMs) < 1e-6);
  checks.push(res.downbeat.liveReschedule.playing && res.downbeat.liveReschedule.after > res.downbeat.liveReschedule.before);
  checks.push(res.key.candidates.length === 3 && res.key.candidates.every((c) => c.hasMode));
  checks.push(!!res.key.pressedFirst.chordKeyId && res.key.pressedFirst.chordKeyId === res.key.pressedFirst.keyId);
  checks.push(res.key.pressedAgain.chordKeyId === null && res.key.pressedAgain.keyId === res.key.pressedFirst.keyId);
  checks.push(!!res.key.pressedSecond.chordKeyId && res.key.pressedSecond.chordKeyId !== res.key.pressedFirst.chordKeyId);
  checks.push(res.key.volume === 50 && res.key.volumeLabel === '50%');
  checks.push(res.key.selected24.keyId === '0-major' && res.key.selected24.chordKeyId === '0-major' && res.key.selected24.keyLabel === 'Cメジャー' && res.key.selected24.keyOptionCount === 24);
  checks.push(res.key.stopped.chordKeyId === null && res.key.stopped.keyId === '0-major');
  checks.push(res.key.scheduledWhilePlaying.playing && res.key.scheduledWhilePlaying.chordScheduledCount > 0);
  checks.push(res.record.song1Set.bpm === 'ok' && res.record.song1Set.downbeat === 'fixed' && res.record.song1Set.key === 'unknown');
  checks.push(res.record.song2Initial.selectedLabel === '曲2' && res.record.song2Initial.statuses.bpm === null);
  checks.push(res.record.song1Restored.statuses.bpm === 'ok' && res.record.song1Restored.statuses.downbeat === 'fixed' && res.record.song1Restored.statuses.key === 'unknown');
  checks.push(res.record.afterReload.selectedSongId === 'song1' && res.record.afterReload.statuses.bpm === 'ok' && res.record.afterReload.clickVolume === 30 && res.record.afterReload.keyLabel === res.record.song1Restored.keyLabel && !!res.record.afterReload.keyLabel);
  checks.push(res.copy.lineCount === 7 && res.copy.allNumbered && res.copy.line1Format && res.copy.line2Format && res.copy.line3Unselected);
  checks.push(res.maskedScreenshot.optionsOnlyNumbers && !res.maskedScreenshot.anyTitleVisible && res.maskedScreenshot.maskTitles);
  checks.push(res.layout1440.issues.length === 0 && res.layout390.issues.length === 0);
  checks.push(res.network.externalRequests.length === 0 && res.network.audioWithRange === 0 && res.network.audioRequestCount > 0);
  checks.push(res.exceptions.length === 0 && res.consoleErrors.length === 0 && res.failedRequests.length === 0);
  const failed = checks.map((ok, i) => (ok ? null : i)).filter((x) => x !== null);
  console.log('checks:', checks.length - failed.length, '/', checks.length, failed.length ? 'failed indexes: ' + failed.join(',') : '');
  if (failed.length) process.exitCode = 1;
}
