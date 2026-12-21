# 声ツールの試作 2/3: 平らにする

## 目的
声の言葉はそのままに、高さだけを1つの音にそろえる処理を、ブラウザで動く形にする。できた音は、訪問者が PC のサンプラーに入れて使う。
作者(ユーザー)自身の VST「Nama Tune」の倍音合成を JavaScript に移す。声を倍音に分けて組み直し、息や子音は元の音から足す方式。

`tasks/2026-12-22-voice-lab-1-pitch.md` の続き。先に、そのシートと `report/voice-lab-1/report.md` を読む。

## 移す元
`D:\vstdev` は**読むだけ**。必ず commit `603cb53` の中身を `git -C D:/vstdev show` で読む。

- `plugins/nama-tune/HarmonicEngine.h`: `renderHarmonic()` と、そこから呼ばれるもの。
- `plugins/nama-tune/PitchTrajectory.h`、`MidiTargets.h`、`CentCurve.h`: 上の処理が実際に通る所だけ。
- 診断用の `FloorDiag.h`、`..._LAB` の中、古い PSOLA の合成、位相の進め方の古い方式(`midiSynthesis` が 0 と 2)は移さない。

使う設定は次の値に固定する。
`engine=1`、`midiSynthesis=1`、`retuneMs=5`、`formant=1`、`formantShift=0`、`mix=1`、`outputDb=0`、`delta / bypass / match = false`、`curveAmount=0`、`vibratoAmount=0`、`testRatio=0`。`strength` が「平らにする強さ」(0〜1)、`inputType` は検出が選んだ種類。
目標の高さは、0 秒に1つの音を置いた `MidiRegionTargets` で渡す(`playbackStart`、`sourceStart`、`globalFirstEventTime` は 0、`playbackDuration` と `sourceDuration` は音声の長さ)。

## 完了の条件
1. `lab/voice/dsp/flatten.js` に `flatten(samples, sampleRate, analysis, { note, strength })` がある。ブラウザ(Web Worker を含む)と Node で動く。入力と出力はモノラルで、長さが同じ。
2. **C++ 版と一致する**。同じ音声、同じ目標、強さ 100% と 50% で、差の音量が元の音より 50dB 以上小さい。満たさない素材は、基準を下げずに、どこで違うかをレポートに書く。
3. **平らになっている**。できた音をもう一度検出に通し、元の音と並べて表にする。
   - 声の部分(境目の前後 30ms を除く)で、目標からの差の中央値と、10 cent 以内に入った割合。
   - 目安は、中央値 3 cent 以内、10 cent 以内が 95% 以上。届かない素材は、そのまま数字を書く。
4. **ガビガビになっていない**。次を、素材ごとに元の音と並べて表にする。
   - 300〜2000Hz で、倍音の ±30Hz の外に出た音の割合(dB)。
   - 1サンプルでの急な飛び(プチッという音)の数。
   - 最大の音量。1.0 を超えないように、超える時だけ全体を下げ、下げた量も返す。
5. **高さの読み違いに強い**。次の2つを試して結果を書く。
   - 検出の自信が低い所を平らにせず、元の音のまま通す設定。境目は短くつないで、プチッと言わないようにする。既定は切で、入と切の両方の音を出す。自信のしきい値は、1件目の結果から選び、理由を書く。
   - 指定した範囲の高さを、1オクターブ上か下に直してから平らにする `analysis` の直し方(`shiftOctave(analysis, start, end, ±1)`)。
6. 強さ 0% では、元の音とサンプル単位で同じ。無音、雑音だけ、短い音(0.1 / 0.2 秒)でも、例外と NaN が出ない。
7. 10秒の音声にかかった時間(Node と Edge)が、レポートにある。Edge では Web Worker で動かす。
8. `npm run build` が通り、`dist/` に試作のファイルが入っていない。作業ツリーがクリーン。

## やること
- `lab/voice/dsp/flatten.js`、`lab/voice/test/` への追加、`lab/voice/ref/` の C++ プログラムへの追加。
- できた音は `../voice-lab/out/flatten/` に、48kHz / 24bit の WAV で置く。素材ごとに「元の音」「いちばん近い音・強さ 100%」「同 50%」「5半音上」「5半音下」「自信の低い所を残した 100%」。
- 1〜4 commit。push はしない。移したファイルの先頭に、AGPL の表記と元のファイル名、commit を書く。

## 素材
1件目と同じ7本(`../voice-lab/in/`)と、1件目で作った合成音。

## やらないこと・変えない所
- 1件目の検出の計算としきい値は変えない。間違いを見つけた時は、C++ 版と違う所だけを直して、レポートに書く。
- 倍音合成の計算を、自分の考えで変えない。速くするための書き換えは、条件2を満たす範囲でよい。
- `D:\vstdev` と、素材の元のファイルを、作る・変える・消すことは一切しない。`D:\vstdev` で git の状態を変える操作もしない。
- サイトのページ、メニュー、書く画面、`src/`、`public/` は変えない。新しい依存は入れない。
- 音声ファイルとビルドの出力を commit しない。レポートに、素材の曲名やファイル名を出さない。
- ポート 8950 は使わない。`../repo` に触らない。

## 見てほしい点
- 数字が悪い素材ほど詳しく書く。良い所だけを選ばない。
- レポートは `report/voice-lab-2/report.md`。元の音とできた音の、高さの線と周波数の図(スペクトログラム)を素材ごとに付ける。
