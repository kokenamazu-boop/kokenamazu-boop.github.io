# スクロール中と3Dの揺れの重さを直す 実装レポート

ブランチ `z-prod`。**push していません。** 修正は1件ずつ commit し、最後にこのレポートと写真を commit しました。

| コミット | 内容 |
| --- | --- |
| `f42724e` | 流れる帯を、見えている間だけ30fpsで動かし、文字数を画面分に抑える（修正1） |
| `7a1141a` | 浮かぶ3Dの描画を30fps・解像度上限1.5に抑える（修正2） |

`npm run build` は成功（14ページ）。作業に使ったサーバーは `127.0.0.1:4392`（修正後）と `127.0.0.1:4393`（直す前の比較用）だけで、終了時に両方停止しました。ポート 8950 と `../repo` は使っていません。

---

## 修正1: 流れる帯を、見えている間だけ、軽く動かす

### 直した内容

1. **見えていない帯を止める**
   - `src/pages/index.astro` の帯スクリプトで、各帯の `<svg>` を `IntersectionObserver`（`rootMargin: '200px 0px'`）で監視し、画面（上下200pxの余裕を含む）に入っている帯だけ `startOffset` を更新するようにしました。
   - PC では `display: none` のスマホ用帯、スマホ（760px以下）では PC 用帯を更新しません（`matchMedia('(min-width: 761px)')` と SVG のクラスで判定）。
   - `prefers-reduced-motion: reduce` のときは今まで通り `setStatic()` で `period * 0.25` の固定位置に止めます。
2. **帯の文字を必要な分だけにする**
   - サーバー側の初期文字列を45回繰り返し（900文字）から12回繰り返し（240文字）に減らしました。
   - 表示後に `fitText()` で、その幅の SVG の実位置・`viewBox`・曲線の実長から「画面の右端（+24px余裕）まで届くのに必要な文字数」を計算し、`bandUnit.repeat(repeats)` に置き換えます。左へ流れて文字の1周期ぶん進んだら先頭へ戻る仕組み（`measurePeriod` の `'M'.repeat(20)` と `startOffset = period - moved`）はそのままです。
   - 実際の文字数: PC は45回→**11回（220文字）**、スマホは45回→**7回（140文字）**（PCで非表示のスマホ用は初期値12回のまま更新しない）。広い画面でも 3000px で11回、3840px で12回に収まります。帯の白い面（`<path stroke="#fff">`）・波のパス・`viewBox`・CSS の位置と大きさは変えていません。
3. 上の2つ（見える帯だけ更新＋文字数削減）だけでは、2560×1300 の静止時の表示帯の合計が目標（直す前の40%以下）に届かなかったため、**更新を1秒に30回**に落としました（`now - lastBandUpdate < 33` の間は `startOffset` を書かない）。位相は実時刻 `now` から計算するので、動きの速さ（PC 毎秒40px前後、スマホ幅比例）は変わりません。
   - 依頼シートの順番どおり `contain: layout paint style`・`content-visibility: auto`・`will-change: transform` も試しましたが、この環境では表示帯のラスタライズが約2倍に増えたため採用せず、30fps の時点で目標に届いたのでそこで止めました。見た目・動きが変わる他の手（1文字ずつの要素化・画像化など）は使っていません。

### 変えない所の確認（帯）

- **見た目・位置・文字・波の形・切れ目**: `prefers-reduced-motion: reduce` の固定位置で、1440 / 1920 / 2560 / 390px の帯を直す前後で撮り、画素差を比べました。**平均・最大とも差 0（差のある画素 0）** で、文字の位置・波の形・白い面の切れ目は完全に一致しています（`fixed-before-*.png` / `fixed-after-*.png`）。
- **流れていること・速さ**: 2秒間隔の3枚で、`startOffset` が PC は約256→約172→約88（2秒で約80＝毎秒40前後）、スマホは約107→約85→約63（2秒で約21.6＝幅比例の10.8）と左へ流れています。前後で同じ向き・同じ速さです。
- **継ぎ目**: 周期の測り方と `period - moved` の式は変えていないので、周期で先頭に戻るときの文字の並びは同じです。
- `aria-hidden="true"`、`pointer-events: none`、`z-index: 4`、帯の前後の重なり順は未変更です。
- 1440 / 1000 / 761 / 390 / 1920 / 2560px で主要素（区切り3、中身の枠3、タイトルバー3、絵のウィンドウ3、浮かぶ3D 2、帯2、区切りの高さ、3Dの枠・影・ヒント）の外形を直す前後で比較し、**差はすべて 0（測定は小数2桁）**。ページ全体の高さも 4117 / 3095 / 2548 / 3266 / 5315 / 6913px で同じ、横スクロールなし、コンソールエラー0でした。
- 広い画面の `ks` / `kp` の仕組み（`--zk` / `--zks` と `Math.pow(kp, 0.82)`）は変えていません。

---

## 修正2: 3Dの揺れの描画を軽くする

### 直した内容

- `src/pages/index.astro` の浮かぶ3D 2体（`mimitchi-wii.glb` / `mimitchi-3ds.glb`）の `tick` で、前回の描画から **33ms 未満なら描画を飛ばす**ようにしました（`requestAnimationFrame` は回したまま、回転・上下の揺れ・`renderer.render` を間引く）。初回・画面に入ったとき・リサイズ・`prefers-reduced-motion` の1回描画（`needsRender`）はすぐ描画します。
- 浮かぶ3D 2体の `setPixelRatio` を **1.5 まで**（初期化時と `resize` 時の両方）にしました。
- 既存の3Dの枠（`c004.glb`）は、ドラッグ回転・タップ反応を今まで通り毎フレーム描画のままにするため変更していません。

### 変えない所の確認（3D）

- 浮かぶ3D 2体の描画回数は 4秒で 169回（約59.9fps）→ **85回（約30.1fps）**。
- `deviceScaleFactor: 2` で `setPixelRatio` は 2 → **1.5**（canvas 680→510、660→495px など）になり、`deviceScaleFactor: 1` では 1 のままです。
- `prefers-reduced-motion: reduce` では描画は1回だけで止まり（draws 1）、姿勢も固定のまま。浮かぶ3Dの向き・明るさ・揺れの振れ幅（15°）と周期（6秒）・影・位置と大きさ・画面外で止まる仕組み・load 後に読み込む仕組みは変えていません。
- 既存の3Dの枠（`c004.glb`）のコードは未変更です（ドラッグ回転・タップ反応・毎フレーム描画のまま）。

---

## 測定

### 手順

- Edge（`msedge.exe`、Playwright の `chromium.launch` 経由・headless、`--enable-gpu`）、**2560×1300、`deviceScaleFactor` 1**。
- スクロール: ページを先に一度端までスクロールして遅延読み込み画像を読み込ませ、先頭へ戻ってから、ホイール `deltaY: 260` を **90ms間隔で40回**。`requestAnimationFrame` の間隔から平均・95パーセンタイル（nearest-rank）・最大を出し、同時に Chrome trace の `Layout` + `UpdateLayoutTree`（レイアウト+スタイル）、`Paint`（描画）、`RasterTask`（ラスタライズ）、`GPUTask`（GPU）の時間を合計しました。各3回の中央値です。
  - 前後とも同じ手順です。準備なしの参考値: 直す前 p95 50.2ms / 最大250.3ms、直した後 p95 33.3ms（残る引っかかりは遅延画像の初回デコードと帯の描画が重なるタイミング。帯を消すと16.8ms、事前読み込みでも16.9msでした）。
- 静止（4秒）: 同じ2560×1300で、帯が画面に入っていない位置（`scrollY=600`、上下200pxの監視余裕でも帯が入らない位置）と、帯と3Dが見える位置（`scrollY=2100`）で4秒止めて trace を集計。各3回の中央値。静的測定の「レイアウト」は trace の `Layout`、「描画」は `Paint`、「ラスタライズ」は `RasterTask` の合計です（`UpdateLayoutTree` は「スタイル」として別欄に記載）。
- 計測スクリプトは `scripts/measure-scroll-weight.mjs` に残しました（`playwright-core` は一時的に使い、`package.json` の依存は増やしていません）。

### スクロール測定（2560×1300、40回ホイール、3回中央値）

| 指標 | 依頼シートの直す前（参考） | 今回 直す前 | 今回 直した後 | 目標 | 判定 |
| --- | --- | --- | --- | --- | --- |
| フレーム平均 | 21.1ms | 19.1ms | **18.4ms** | — | — |
| フレーム95パーセンタイル | 49.9ms | 33.4ms | **16.8ms** | 20ms以下 | **達成** |
| フレーム最大 | 217ms | 133.4ms | 150.1ms | — | — |
| レイアウト+スタイル | 715ms | 385.5ms | **103.2ms** | — | 約73%減 |
| 描画 | 650ms | 205.5ms | **26.7ms** | — | 約87%減 |
| ラスタライズ | 237ms | 122.0ms | **110.1ms** | — | 約10%減 |
| GPU | 852ms | 313.2ms | **240.4ms** | — | 約23%減 |

3回の値: 直す前 p95 = 17.8 / 33.4 / 33.4ms、直した後 p95 = 16.8 / 16.8 / 16.9ms。

### 静止4秒（2560×1300、3回中央値）

帯が画面に入っていない位置（`scrollY=600`）:

| 指標 | 直す前 | 直した後 | 目標 | 判定 |
| --- | --- | --- | --- | --- |
| レイアウト (`Layout`) | 588.2ms | **0ms** | — | — |
| 描画 (`Paint`) | 397.3ms | **0ms** | — | — |
| ラスタライズ (`RasterTask`) | 0ms | **0ms** | — | — |
| 3項目合計 | 985.5ms | **0ms** | 50ms以下 | **達成** |
| （参考）スタイル (`UpdateLayoutTree`) | 108.1ms | 104.0ms | — | 下記参照 |

帯と3Dが見える位置（`scrollY=2100`）:

| 指標 | 依頼シートの直す前（参考） | 今回 直す前 | 今回 直した後 | 判定 |
| --- | --- | --- | --- | --- |
| レイアウト (`Layout`) | 714ms | 585.2ms | **54.7ms** | — |
| 描画 (`Paint`) | 398ms | 388.8ms | **67.4ms** | — |
| ラスタライズ (`RasterTask`) | 350ms | 377.2ms | **235.8ms** | — |
| 3項目合計 | 1,462ms | 1,351.2ms | **357.9ms** | 目標(40%以下) **達成** |
| 直す前に対する割合 | — | 100% | **26.5%** | 40%以下（依頼シートの1,462msに対しては24.5%） |
| （参考）スタイル込みの合計 | — | 1,449.7ms | 461.5ms | 直す前の31.8%（40%以下） |

- 帯の修正1だけ（30fps化まで）でも静止時の3項目合計は約278〜358msまで下がり、修正2で浮かぶ3Dの描画回数が約半分（4秒で約360→約160回）になりました。
- `UpdateLayoutTree`（スタイル再計算）は、帯を止めている間も4秒あたり約104ms残ります。これは帯ではなく、既存の浮かぶ絵のCSSの揺れ（`zfl-bob`）・フェード後に非表示になる読み込み表示の子アニメーション（`cl-bob` / `cl-eq`）・30fpsにした浮かぶ3Dの `canvas.style.transform` 更新によるもので、帯のSVGを外しても同程度残ることを確認しました。今回の依頼範囲（帯と3D）の外なので変更していません。もしこのスタイル再計算も含めて50ms以下にする必要がある場合は、次に、読み込み表示が消えたら子アニメーションを止める（見た目は変わらない）、浮かぶ絵の揺れを合成レイヤー化する／画面外で一時停止する、を試すのが候補です。

---

## 写真（直す前 → 直した後）

### 帯: 2秒間隔の3枚（流れていることの確認）

各幅とも、左が直す前、右が直した後。1枚目は同じ位相付近に合わせて撮り、2・3枚目は2秒後に撮っています。波の形・文字・白い面の切れ目は同じで、文字が左へ流れています（ファイルは `report/fix-scroll-weight/bands/`）。

#### 1440px

| 枚 | 直す前 | 直した後 |
| --- | --- | --- |
| 1枚目 | <img src="fix-scroll-weight/bands/before-1440-1.jpg" width="360" alt="帯 1440 前 1"> | <img src="fix-scroll-weight/bands/after-1440-1.jpg" width="360" alt="帯 1440 後 1"> |
| 2枚目（2秒後） | <img src="fix-scroll-weight/bands/before-1440-2.jpg" width="360" alt="帯 1440 前 2"> | <img src="fix-scroll-weight/bands/after-1440-2.jpg" width="360" alt="帯 1440 後 2"> |
| 3枚目（4秒後） | <img src="fix-scroll-weight/bands/before-1440-3.jpg" width="360" alt="帯 1440 前 3"> | <img src="fix-scroll-weight/bands/after-1440-3.jpg" width="360" alt="帯 1440 後 3"> |

#### 1920px

| 枚 | 直す前 | 直した後 |
| --- | --- | --- |
| 1枚目 | <img src="fix-scroll-weight/bands/before-1920-1.jpg" width="360" alt="帯 1920 前 1"> | <img src="fix-scroll-weight/bands/after-1920-1.jpg" width="360" alt="帯 1920 後 1"> |
| 2枚目（2秒後） | <img src="fix-scroll-weight/bands/before-1920-2.jpg" width="360" alt="帯 1920 前 2"> | <img src="fix-scroll-weight/bands/after-1920-2.jpg" width="360" alt="帯 1920 後 2"> |
| 3枚目（4秒後） | <img src="fix-scroll-weight/bands/before-1920-3.jpg" width="360" alt="帯 1920 前 3"> | <img src="fix-scroll-weight/bands/after-1920-3.jpg" width="360" alt="帯 1920 後 3"> |

#### 2560px

| 枚 | 直す前 | 直した後 |
| --- | --- | --- |
| 1枚目 | <img src="fix-scroll-weight/bands/before-2560-1.jpg" width="360" alt="帯 2560 前 1"> | <img src="fix-scroll-weight/bands/after-2560-1.jpg" width="360" alt="帯 2560 後 1"> |
| 2枚目（2秒後） | <img src="fix-scroll-weight/bands/before-2560-2.jpg" width="360" alt="帯 2560 前 2"> | <img src="fix-scroll-weight/bands/after-2560-2.jpg" width="360" alt="帯 2560 後 2"> |
| 3枚目（4秒後） | <img src="fix-scroll-weight/bands/before-2560-3.jpg" width="360" alt="帯 2560 前 3"> | <img src="fix-scroll-weight/bands/after-2560-3.jpg" width="360" alt="帯 2560 後 3"> |

#### 390px

| 枚 | 直す前 | 直した後 |
| --- | --- | --- |
| 1枚目 | <img src="fix-scroll-weight/bands/before-390-1.jpg" width="180" alt="帯 390 前 1"> | <img src="fix-scroll-weight/bands/after-390-1.jpg" width="180" alt="帯 390 後 1"> |
| 2枚目（2秒後） | <img src="fix-scroll-weight/bands/before-390-2.jpg" width="180" alt="帯 390 前 2"> | <img src="fix-scroll-weight/bands/after-390-2.jpg" width="180" alt="帯 390 後 2"> |
| 3枚目（4秒後） | <img src="fix-scroll-weight/bands/before-390-3.jpg" width="180" alt="帯 390 前 3"> | <img src="fix-scroll-weight/bands/after-390-3.jpg" width="180" alt="帯 390 後 3"> |

### 帯: 動きを止めた同位置の比較

`prefers-reduced-motion: reduce` の固定位置で撮った比較です。1440 / 1920 / 2560 / 390px のすべてで、直す前後の画素差は **平均 0.0000・最大 0・差のある画素 0%** でした（画像: [1440前](fix-scroll-weight/bands/fixed-before-1440.png) / [1440後](fix-scroll-weight/bands/fixed-after-1440.png)、[1920前](fix-scroll-weight/bands/fixed-before-1920.png) / [1920後](fix-scroll-weight/bands/fixed-after-1920.png)、[2560前](fix-scroll-weight/bands/fixed-before-2560.png) / [2560後](fix-scroll-weight/bands/fixed-after-2560.png)、[390前](fix-scroll-weight/bands/fixed-before-390.png) / [390後](fix-scroll-weight/bands/fixed-after-390.png)）。

### 3D: 直す前 → 直した後

同じ固定姿勢（`prefers-reduced-motion: reduce`、向きと揺れ0）で、各要素を撮りました。`deviceScaleFactor: 1` では pixel ratio は前後とも1で、画素差は **平均・最大とも 0**。`deviceScaleFactor: 2`（pixel ratio 2 → 1.5 の影響が出る条件）の写真を並べます（ファイルは `report/fix-scroll-weight/3d/`、`-dsf1.png` も同梱）。

| 幅・モデル | 直す前（dsf2） | 直した後（dsf2） |
| --- | --- | --- |
| 1440px wii | <img src="fix-scroll-weight/3d/before-1440-wii-dsf2.png" width="180" alt="3D 1440 wii 前"> | <img src="fix-scroll-weight/3d/after-1440-wii-dsf2.png" width="180" alt="3D 1440 wii 後"> |
| 1440px 3ds | <img src="fix-scroll-weight/3d/before-1440-3ds-dsf2.png" width="180" alt="3D 1440 3ds 前"> | <img src="fix-scroll-weight/3d/after-1440-3ds-dsf2.png" width="180" alt="3D 1440 3ds 後"> |
| 2560px wii | <img src="fix-scroll-weight/3d/before-2560-wii-dsf2.png" width="240" alt="3D 2560 wii 前"> | <img src="fix-scroll-weight/3d/after-2560-wii-dsf2.png" width="240" alt="3D 2560 wii 後"> |
| 2560px 3ds | <img src="fix-scroll-weight/3d/before-2560-3ds-dsf2.png" width="240" alt="3D 2560 3ds 前"> | <img src="fix-scroll-weight/3d/after-2560-3ds-dsf2.png" width="240" alt="3D 2560 3ds 後"> |

画素差（RGB 各値の絶対差、0〜255）:

| 幅・モデル | dsf1 平均 / 最大 / 差>2の画素 | dsf2 平均 / 最大 / 差>2の画素 |
| --- | --- | --- |
| 1440px wii | 0 / 0 / 0% | 0.182 / 85 / 1.71%（差>5は1.19%） |
| 1440px 3ds | 0 / 0 / 0% | 0.160 / 90 / 1.45%（差>5は0.83%） |
| 2560px wii | 0 / 0 / 0% | 0.100 / 91 / 0.98%（差>5は0.60%） |
| 2560px 3ds | 0 / 0 / 0% | 0.097 / 92 / 0.82%（差>5は0.48%） |

dsf2 の差は輪郭の1px程度（平均0.1〜0.2、差のある画素は1.7%以下）で、並べても縁のぎざぎざが増えたようには見えません。dsf1 は完全に同一です。

### 3D: 揺れの滑らかさ（2560×1300、300ms間隔で10回）

浮かぶ3D（3ds）の `group.rotation.y` を10回取得し、最初の向きからの変化（度）と、隣り合う変化の加速度に相当する2階差分の最大値を出しました。

| | 直す前 | 直した後 |
| --- | --- | --- |
| 向きの変化（10回、度） | 0, 0.791, 0.031, -2.283, -5.899, -10.423, -15.358, -19.928, -24.134, -27.256 | 0, 1.031, 0.409, -1.623, -5.287, -9.497, -14.145, -19.267, -23.347, -26.787 |
| 2階差分の最大（度） | 1.554 | 1.653 |
| 描画回数（2.8秒） / fps | 169 / 59.9 | 85 / 30.1 |

6秒周期のサイン波を300ms間隔で見たときの2階差分の最大は約1.5度で、直した後も1.65度とほぼ同じ連続した滑らかな曲線です。30fpsになっても向きの変化に飛び・段差は見られず、見た目でカクつく差はありません。

---

## 変えない所・やらないことの確認

- 見た目の調整（色・形・座標・数）は、修正1・2の範囲外では変えていません。1440px以下（1440/1000/761/390px）の主要素の外形差は 0、ページ高さ・横スクロールなし・コンソールエラー0でした。
- `design/`・`tasks/` の既存ファイル、`public/` の画像・モデルは変更していません。`package.json` の依存も増やしていません。
- push と main への反映はしていません。ポート 8950、`../repo` は使っていません。起動した2つのサーバーは停止済みです。
- 見本（`design/d-elements/`）と違って見える所は、今回の範囲では新たに見つかっていません（記事・Scrapbox・ニコニコの取得内容の差は前回レポートのままです）。

## 依頼者に見てほしい所

- スクロールが滑らかになったか（2560×1300 の95パーセンタイル 33.4ms → 16.8ms、描画・レイアウトが大きく減少）。
- 帯の文字の流れが前と同じに見えるか（固定位置の前後画素差0、2秒間隔の写真で同じ速さ・向き・切れ目）。
- 3Dの揺れが重く感じなくなったか（描画60→30fps、pixel ratio上限1.5、向きの変化は連続）。
- もしスタイル再計算も含めた静止時の50ms以下が必要な場合は、上記のとおり帯以外（読み込み表示の非表示後のアニメーション停止、浮かぶ絵の揺れの合成レイヤー化・画面外一時停止）が次の候補です。
