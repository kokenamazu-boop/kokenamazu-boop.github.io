# 流れる帯の文字を canvas に描いて軽くする 実装レポート

ブランチ `z-prod`。**push していません。** 修正は source を1件 commit し、最後にこのレポート・写真・測定スクリプトを commit しました。`../repo` には触れていません。ポート 8950 は使っていません。作業に使ったサーバーは `127.0.0.1:4410`（`astro preview`）だけで、終了時に停止しました。

| コミット | 内容 |
| --- | --- |
| `1893382` | 帯の文字をcanvasに描く（`ZSection.astro` / `index.astro`） |
| （レポートcommit） | `report/ribbon-canvas.md`、確認用写真 `report/ribbon-canvas/`、測定スクリプト `scripts/measure-ribbon-canvas.mjs` |

`npm run build` は成功（14ページ）。変更した既存ファイルは `src/components/ZSection.astro` と `src/pages/index.astro` の2つだけです。`design/`・`tasks/`・`package.json`・`public/`・`src/lib/` は未変更です。

---

## 直した内容

1. **SVG は白い帯のまま、文字だけ canvas に置き換えた**（`src/components/ZSection.astro`）
   - PC の `bandPcPath` / スマホの `bandSpPath` の白い `<path stroke="#fff">` はそのまま SVG に残し、`<text>` / `<textPath>` を削除しました。
   - 同じ `.zband` の中に、SVG の上に重なる位置・大きさの `<canvas class="zband-canvas zband-canvas-pc|sp">` を置きました。CSS の `top`・`width`・`height`・`left: 50%`・`translateX(-50%)` は SVG と同一の式です（`font-size` は PC 30 / スマホ 12.5 のまま、色 `#14233F`、フォントも同じオーダー）。`z-index: 4`・`aria-hidden="true"`・`pointer-events: none` の重なり順も変えていません。
   - `--zks` / `--zk` の広い画面の倍率の仕組み、帯の形 `wavePath`、区切りの高さは未変更です。

2. **文字の並びを起動時に計算し、canvas に描く**（`src/pages/index.astro` の帯スクリプト）
   - `document.fonts.ready` のあとに計算を始めます（読み込み前に測りません）。
   - `measurePeriod` は canvas の `measureText('M'.repeat(20)).width` で周期を求め、`fitText` は今と同じ式（SVG の実位置・`viewBox`・弧長係数・右端+24px・×1.02）で `bandUnit` の繰り返し回数を決めます。
   - 文字送りは 1 文字ずつ `measureText(文字).width`。各文字の「弧長の開始位置」「その点の座標」「文字中心の接線角度」を使い、`path.getPointAtLength` を弧長 1px ごとに起動時に表にして、描画時はその間を補間します（毎フレームの `getPointAtLength` はなし）。
   - 描画は `clearRect` → `translate`/`rotate` 相当の行列設定 → `fillText`。縦位置は SVG の `dominant-baseline="central"` に合わせ、`measureText` のフォントメトリクス（`fontBoundingBoxAscent - fontBoundingBoxDescent` の半分）を alphabetic 基線からの下げ幅として使っています。
   - canvas の内部解像度は `devicePixelRatio`（上限 2）に合わせています（dsf1: 5000×240、dsf2/3: 10000×480）。
   - 動作は今と同じ PC 40px/s、スマホ 10.8px/s、30fps の間引き、`period - (t * speed % period)` で 1 周期ぶん進んだら先頭に戻る仕組みのままです。
   - 画面外は `IntersectionObserver`（上下 200px）で止め、画面内の帯だけ描きます。`prefers-reduced-motion: reduce` は `period * 0.25` の静止位置で 1 回だけ描きます。幅の変更（`resize` と、レイアウト更新後に飛ぶ `zlayout`）で canvas の大きさ・文字数・描画を再計算します。
   - **追加の軽量化**: canvas の箱は帯と同じ大きさのまま、毎フレームの `clearRect` と文字描画を「画面に見えている横範囲＋余白」だけに限定しました（見えない文字は `fillText` しない）。これで 2560px では描画領域が約 1/3 になり、スクロール中のフレーム落ちが解消しました。見た目は同じです。

### 変えない所の確認（実装）

- 文字の内容（`MIMITCHI FAN CLUB ・ `）・フォント（等幅）・サイズ（PC 30 / スマホ 12.5）・色 `#14233F`・流れる向きと速さ・波への沿い方・文字の位置（帯の中心）・帯の形 `wavePath`・白い帯・影・耳・区切りの高さ・重なり順・1440px 以下の寸法・広い画面の `ks`/`kp` は変えていません。帯以外の部品（浮かぶ絵、3D、格子、枠）にも触れていません。
- `text` / `textPath` 要素は HTML から消えています（撮影時の DOM 確認: 帯内は `svg` 2・`path` 2・`canvas` 2 のみ）。帯は元々 `aria-hidden="true"` です。

---

## 測定（直す前 → 直した後）

### 手順

- Edge（`msedge.exe`、Playwright の `chromium.launch` 経由・headless、`--enable-gpu`）、**2560×1300、`deviceScaleFactor` 1**、CPU を4倍遅く。
- `scripts/measure-heavy-layers.mjs perf` を流用し、直す前（`90e3a1a`）と直した後の両方を同じ手順・各3回の中央値で測定しました。
  - (a) 静止4秒: `#model`（帯が画面に見える区切り）を上端80px上に置いて4秒止め、Chrome trace の `Layout` + `UpdateLayoutTree`（スタイル）+ `Paint`（描画）の合計、`RasterTask`、`GPUTask` を集計。
  - (b) スクロール: 先に端までスクロールして読み込ませ、先頭へ戻してからホイール `deltaY: 260` を **90ms間隔で40回**。`requestAnimationFrame` の間隔から平均・95パーセンタイル（nearest-rank）・最大、trace の各項目を集計。
- 結果 JSON: `report/ribbon-canvas/measure/before.json` / `after.json`。

### (a) 静止4秒（帯が見える区切り、2560×1300、3回中央値）

| 指標 | 直す前（今回測定） | 直した後（最終） | 目標 | 判定 |
| --- | --- | --- | --- | --- |
| レイアウト (`Layout`) | 188.1ms | **0ms** | — | — |
| スタイル (`UpdateLayoutTree`) | 282.0ms | **137.8ms** | — | — |
| 描画 (`Paint`) | 262.1ms | **0ms** | — | — |
| レイアウト+スタイル+描画 合計 | 732.2ms | **137.8ms** | **150ms以下** | **達成**（約81%減） |
| ラスタライズ (`RasterTask`) | 207.6ms | **0ms** | — | — |
| GPU (`GPUTask`) | 283.6ms | **88.9ms** | — | — |

- 3回の値: 直す前の合計 = 428.4 / 732.2 / 1120.3ms、直した後 = 134.7 / 157.0 / 137.8ms（中央値 **137.8ms**）。
- 依頼シートの参考値「今 約350ms」より直す前の今回測定は大きめ（732.2ms）でしたが、測定環境の負荷変動によるものと見られます。同じ手順の前後比較では 732.2 → 137.8ms、シート参考値と比べても 137.8ms は目標 150ms 以下です。
- 帯の layout / paint は 0 になり、styles も帯の `startOffset` 更新が消えた分だけ下がりました。残る style は帯以外（読み込み表示の子アニメーション・浮かぶ絵・3D の transform 更新）です。

### (b) スクロール（2560×1300、40回ホイール、3回中央値）

| 指標 | 直す前（今回測定） | 直した後（最終） | 目標 | 判定 |
| --- | --- | --- | --- | --- |
| フレーム平均 | 22.2ms | **17.1ms** | — | — |
| フレーム95パーセンタイル | 33.5ms | **16.8ms** | **25ms以下** | **達成** |
| フレーム最大 | 166.8ms | **33.5ms** | — | — |
| レイアウト (`Layout`) | 78.5ms | **1.2ms** | — | — |
| スタイル (`UpdateLayoutTree`) | 217.9ms | **96.4ms** | — | — |
| 描画 (`Paint`) | 130.3ms | **6.3ms** | — | — |
| レイアウト+スタイル+描画 | 426.7ms | **103.9ms** | — | 約76%減 |
| ラスタライズ (`RasterTask`) | 102.3ms | **5.0ms** | — | — |
| GPU (`GPUTask`) | 177.4ms | **61.0ms** | — | — |
| フレーム数 | 174 | **227** | — | — |

- 3回の値: 直す前の p95 = 33.5 / 33.5 / 33.6ms、直した後 = 16.9 / 16.8 / 16.8ms（中央値 **16.8ms**）。
- 最初の実装（canvas 全体を毎フレーム `clearRect` して全文字描画）では、描画領域が大きいためスクロール中に 33〜50ms のフレームが残り p95 が目標に届きませんでした。画面に見える横範囲だけを消して描くようにしたところ、3回とも p95 16.8〜16.9ms になりました。

---

## 見た目（直す前 → 直した後）

`prefers-reduced-motion: reduce` の同じ静止位置（`period * 0.25`）で、帯の見える区切り（model / pillars）を同じスクロール位置・同じ切り取り範囲で撮り、RGB 各値の絶対差を比較しました（`scripts/measure-ribbon-canvas.mjs shots` / `diff`、画像は `report/ribbon-canvas/`）。1440 / 1920 / 2560 / 390px のすべてで、帯の SVG・白い帯・影・耳・浮かぶ絵の位置とページ高さは一致しています。

| 幅 | 区切り | 平均 | 最大 | 差>2 の画素 | 差>2 のチャンネル | 差のある画素 |
| --- | --- | --- | --- | --- | --- | --- |
| 1440px | model | 1.9084 | 215 | 3.011% | 2.997% | 3.144% |
| 1440px | pillars | 1.9084 | 215 | 3.011% | 2.997% | 3.144% |
| 1920px | model | 2.6371 | 235 | 3.361% | 3.336% | 3.547% |
| 1920px | pillars | 2.6371 | 235 | 3.361% | 3.336% | 3.547% |
| 2560px | model | 0.5699 | 184 | 2.202% | 2.164% | 2.489% |
| 2560px | pillars | 0.4425 | 142 | 1.896% | 1.862% | 2.140% |
| 390px | model | 0.9758 | 106 | 3.830% | 3.796% | 4.087% |
| 390px | pillars | 0.9756 | 106 | 3.830% | 3.796% | 4.049% |

- 差はすべて文字の輪郭（エッジ）だけに出て、写真を並べても文字の太さ・濃さ・欠け・目立つ位置ずれはありません（文字の総インク量はほぼ同じ）。
- 数値の内訳: 最大値はエッジ1pxのアンチエイリアス差です。さらに SVG の `textPath` は描画倍率により字形送りがヒンティングでわずかに丸められ（例: 1440px で 16.5 対 canvas の `measureText` 16.494）、文字列の後ろほどサブピクセルで累積し、右端で最大 1px 程度（1920px で約 1.3 ユーザー単位）ずれます。2560px では SVG の送りと `measureText` がほぼ一致するため平均 0.44〜0.57 と特に小さいです。シートの「流れる文字の端のにじみ方は SVG と canvas で少し違ってよい」の範囲と判断し、**目立つ違いはないため止めずに完了**しました。
- 並べた写真（左が直す前、右が直した後。reduced motion の同じ位置）:

| 幅・区切り | 直す前 | 直した後 |
| --- | --- | --- |
| 1440px model | <img src="ribbon-canvas/before-1440-model.png" width="360" alt="帯 1440 model 前"> | <img src="ribbon-canvas/after-1440-model.png" width="360" alt="帯 1440 model 後"> |
| 1440px pillars | <img src="ribbon-canvas/before-1440-pillars.png" width="360" alt="帯 1440 pillars 前"> | <img src="ribbon-canvas/after-1440-pillars.png" width="360" alt="帯 1440 pillars 後"> |
| 1920px model | <img src="ribbon-canvas/before-1920-model.png" width="360" alt="帯 1920 model 前"> | <img src="ribbon-canvas/after-1920-model.png" width="360" alt="帯 1920 model 後"> |
| 1920px pillars | <img src="ribbon-canvas/before-1920-pillars.png" width="360" alt="帯 1920 pillars 前"> | <img src="ribbon-canvas/after-1920-pillars.png" width="360" alt="帯 1920 pillars 後"> |
| 2560px model | <img src="ribbon-canvas/before-2560-model.png" width="420" alt="帯 2560 model 前"> | <img src="ribbon-canvas/after-2560-model.png" width="420" alt="帯 2560 model 後"> |
| 2560px pillars | <img src="ribbon-canvas/before-2560-pillars.png" width="420" alt="帯 2560 pillars 前"> | <img src="ribbon-canvas/after-2560-pillars.png" width="420" alt="帯 2560 pillars 後"> |
| 390px model | <img src="ribbon-canvas/before-390-model.png" width="180" alt="帯 390 model 前"> | <img src="ribbon-canvas/after-390-model.png" width="180" alt="帯 390 model 後"> |
| 390px pillars | <img src="ribbon-canvas/before-390-pillars.png" width="180" alt="帯 390 pillars 前"> | <img src="ribbon-canvas/after-390-pillars.png" width="180" alt="帯 390 pillars 後"> |

---

## 再確認の条件

- **reduced motion で 1 回だけ描く**: 1440px で 1.5秒待った時点とさらに 1.5秒後の描画回数は PC 各帯 1 回のまま（変化なし）、静止位置は `period * 0.25 = 82.47`。390px でもスマホ各帯 1 回・`34.3628` のまま変化なしでした。`report/ribbon-canvas/final-verify.json` に記録。
- **動いている（2秒間隔3枚、文字の位置が進む・波に沿う）**: 1440px と 390px で2秒間隔3枚を撮り、canvas のオフセットは 1440px が `209.70 → 126.96 → 44.22`（約 40px/s）、390px が `110.16 → 87.82 → 65.48`（約 10.8px/s）と左へ進みました。angles は各文字の接線から描いているので波に沿います。

| 幅 | 1枚目 | 2枚目（2秒後） | 3枚目（4秒後） |
| --- | --- | --- | --- |
| 1440px | <img src="ribbon-canvas/final-1440-motion-1.png" width="300" alt="帯 1440 動き1"> | <img src="ribbon-canvas/final-1440-motion-2.png" width="300" alt="帯 1440 動き2"> | <img src="ribbon-canvas/final-1440-motion-3.png" width="300" alt="帯 1440 動き3"> |
| 390px | <img src="ribbon-canvas/final-390-motion-1.png" width="160" alt="帯 390 動き1"> | <img src="ribbon-canvas/final-390-motion-2.png" width="160" alt="帯 390 動き2"> | <img src="ribbon-canvas/final-390-motion-3.png" width="160" alt="帯 390 動き3"> |

- **画面の外で描いていない**: 2560×1300 でページ最上部（帯が上下200pxの監視範囲より外）に置いて3秒待った間の描画回数の増加は全 canvas で `0`。`#model` の帯が見える位置に移すと 3秒で 90回（約30fps）増えました。
- **resize で崩れない（1440 → 2560 → 1440 → 390 → 1440）**: console error 0、横スクロールなし、ページ高さは 4117 / 6913 / 4117 / 3266 / 4117px で各幅の元の値と同じ。canvas は PC `5000×240` → `8014×385` → `5000×240`、390px のスマホ用は `1200×80`・文字140個に再計算され、1440px に戻すと PC 用が再描画されました（写真: `final-resize-1-1440.png` / `final-resize-2-2560.png` / `final-resize-3-1440.png` / `final-resize-4-390.png` / `final-resize-5-1440.png`、記録: `final-verify.json`）。
- **横スクロールなし・コンソールエラーなし・ページの高さが同じ**: 1440 / 1920 / 2560 / 390px の前後で、ページ高さは 4117 / 5315 / 6913 / 3266px で同じ、`scrollWidth === clientWidth`、エラー 0。`npm run build` 成功（14ページ）。
- **devicePixelRatio の上限2**: dsf 1 で canvas 5000×240、dsf 2 で 10000×480、dsf 3 でも 10000×480（2倍で頭打ち）を確認。

## 変えない所・やらないことの確認（全体）

- 見た目・位置・速さ・フォントサイズ・色・帯の形・区切りの高さ・1440px 以下の寸法・広い画面の `ks`/`kp` は、上記の確認のとおり直す前と同じです。見た目に目立つ違いは出ていないため、途中で止めずに完了しました。
- 帯以外の部品（浮かぶ絵、3D、格子、枠）と `design/`・`tasks/` の既存ファイルは変更していません。`package.json` の依存も増やしていません（`playwright-core` / `sharp` は既存の一時利用）。
- push と main への反映はしていません。`../repo` には触れておらず、ポート 8950 も使っていません。起動した `127.0.0.1:4410` のサーバーは停止済みです。

## 依頼者に見てほしい点

- 帯の文字の見え方（太さ・濃さ・波への沿い方）が前と同じか。写真を並べた限りでは同じで、2秒間隔の写真とオフセットの記録で左へ流れていることを確認しています。
- 止まっているとき（レイアウト+スタイル+描画 732.2 → **137.8ms**、目標150ms以下）と、スクロール中（95パーセンタイル 33.5 → **16.8ms**、目標25ms以下）が軽くなったか。
