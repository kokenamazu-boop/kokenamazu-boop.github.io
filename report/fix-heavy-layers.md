# 浮かぶ絵・青い帯の影・3Dの影による重さを減らす 実装レポート

ブランチ `z-prod`。**push していません。** 修正は1件ずつ commit し、最後にこのレポートと写真を commit しました。`../repo` には触れていません。ポート 8950 は使っていません。

| コミット | 内容 |
| --- | --- |
| `5c329c4` | 浮かぶ絵の影を焼き込み、画面内だけ揺らす（修正1） |
| `84bac70` | 青い帯の影つきSVGをレイヤー化して使い回す（修正2） |
| （レポートcommit） | `report/fix-heavy-layers.md`、確認写真、`scripts/measure-heavy-layers.mjs` |

修正3（浮かぶ3Dの影）は測定の結果、外しても目標に近づかなかったため**何もしませんでした**（コード変更なし）。

`npm run build` は成功（14ページ）。作業に使ったサーバーは `127.0.0.1:4401`（直す前 5f15e1c）、`127.0.0.1:4403`（修正1）、`127.0.0.1:4402`（修正2・最終）だけで、終了時に停止しました。ポート 8765 の既存プロセスなど、自分で起動していないものは止めていません。

---

## 修正1: 浮かぶ絵の影を焼き込み、画面内だけ揺らす

### 直した内容

1. **影を画像に焼き込む**（`scripts/bake-float-shadows.mjs`）
   - 入力は必ず影なしの元画像 `design/images-original/` から読みます（`public/images/` の書き出し結果は読みません）。何度実行しても同じ結果になることを、2回実行して13ファイルの SHA-256 が一致することで確認しました。
   - 対象は `.zfl` で実際に浮かぶ絵として使う13枚（`3` `5` `6` `7` `14` `18` `28_2` `29` `35` `36` `41` `44` `46`。PC 11枚＋スマホで追加の `3` `18`）。`11` `27` `39` は絵のウィンドウ内の画像で drop-shadow が元々ないため変更していません。
   - 1440px 表示（`ks` = 1）の CSS `drop-shadow(0 10px 14px rgba(0,0,0,0.4))` に合わせ、元画像が2倍画素なので下方向 20px・黒 40%・ぼかしは Edge の実写と画素差が最小になる sigma 32px（前回途中の値 14px から修正）で焼き込みました。影が切れないよう周囲に80pxの透明余白を足し、`overflow` のない WebP（quality 90 / alphaQuality 100）で書き出しています。
   - `src/components/ZSection.astro` の `.zfl img` から `filter: drop-shadow(...)` を外し、焼き込み画像の余白ぶん `--fp` / `--fw` で表示幅と位置を補正しました。表示の大きさ・位置・傾き・重なり順は元の計算式のままです。
   - 途中の変更で Astro のコンポーネント `<script>` が区切りの間に要素として入り、スマホの `.zsec + .zsec` の36px余白が消えていたため、`.zsec ~ .zsec` にして余白を戻しました（`1440px` 以下の寸法差はすべて0に戻りました）。
2. **揺れる絵をレイヤーに分ける**
   - `.zfl img` に `will-change: transform`。アニメーションは `transform` のみ（`zfl-bob` の振れ幅・周期・`--zks` の仕組みは未変更）。
3. **画面の外の絵を止める**
   - `IntersectionObserver`（`rootMargin: '200px 0px'`）で `.zfl` を監視し、外れたとき `.is-far` を付けます。`.zfl.is-far img` は `animation-play-state: paused; will-change: auto;`。`prefers-reduced-motion: reduce` では従来どおり `animation: none; transform: none; will-change: auto;`。

### 変えない所の確認（修正1）

- **位置・寸法**: `prefers-reduced-motion: reduce` で、1440 / 1000 / 761 / 390 / 1920 / 2560px の主要素（区切り3、中身の枠3、タイトルバー3、絵の窓3、浮かぶ3D 2、帯、区切りの高さ、ページ高さ、横スクロール）を直す前と比較し、**差はすべて0（小数2桁）**。ページ高さは 4117 / 3095 / 2548 / 3266 / 5315 / 6913px で同じ、横スクロールなし。
- **見た目（画素差・全ページ、reduced motion）**: 直す前（5f15e1c）と修正1のフルページ写真の RGB 絶対差。

| 幅 | 平均 | 最大 | 差のあるチャンネル | 差>2 の割合 |
| --- | --- | --- | --- | --- |
| 1440px | **0.0079** | 66 | 0.470% | 0.044% |
| 2560px | **0.0551** | 236 | 0.629% | 0.209% |
| 390px | **0.0214** | 151 | 0.610% | 0.195% |

平均はごく小さく、最大値は WebP 再エンコードによる輪郭1px程度の差です。並べた写真では影の向き・濃さ・ぼかしの割合に目立つ違いはありません（下の写真）。

- **揺れ（2秒間隔3枚、1440×900）**: 画面内の4枚が `running` で、画像の `top` の変化は 1枚目→2枚目→3枚目で、0番 `-16.49 / +17.48px`、1番 `-5.68 / +16.81px`、2番 `+17.55 / -7.07px`、3番 `+4.07 / -16.14px`。振れ幅と周期は元の `zfl-bob` のままです。
- **画面外**: 2560×1300 で画面外の7枚はすべて `paused`・`will-change: auto`、画面内は `running`・`will-change: transform`。`aria-hidden="true"`・`pointer-events: none`・枚数（PC 11・スマホ各区切り2）は未変更。コンソールエラー0。

### 写真（修正1: 左が直す前、右が直した後。reduced motion の同じ位置）

| 幅 | 直す前 | 直した後 |
| --- | --- | --- |
| 1440px（みみっち区切り） | <img src="fix-heavy-layers/floats/before-1440.jpg" width="360" alt="浮かぶ絵 1440 前"> | <img src="fix-heavy-layers/floats/after-1440.jpg" width="360" alt="浮かぶ絵 1440 後"> |
| 2560px（みみっち区切り） | <img src="fix-heavy-layers/floats/before-2560.jpg" width="360" alt="浮かぶ絵 2560 前"> | <img src="fix-heavy-layers/floats/after-2560.jpg" width="360" alt="浮かぶ絵 2560 後"> |
| 390px（新着〜みみっち） | <img src="fix-heavy-layers/floats/before-390.jpg" width="180" alt="浮かぶ絵 390 前"> | <img src="fix-heavy-layers/floats/after-390.jpg" width="180" alt="浮かぶ絵 390 後"> |

---

## 修正2: 青い帯の影を軽くする

### 直した内容

`src/components/ZSection.astro` の `.zsec-bg :global(svg)`（`<svg class="zsvg">`）に `will-change: transform` と `contain: paint` を付け、影つきの帯を一度描いたレイヤーとして使い回すようにしました。

- そのまま `contain: paint` だけを付けると、SVG の外へはみ出す**最初の区切りの耳**と帯の影が切れ、直す前との画素差が最大242になりました（見た目が変わるため不採用）。`overflow-clip-margin: 400px` を併記して切り取り範囲を広げ、耳・影を含めて直す前と同じ見た目を保っています。
- シートの手順2（`filter` を外して6段の半透明線で影を描く案）も試しましたが、6段の濃さの境目が影に縞として見え、写真で目立つ違いが出たため**採用していません**（見た目が変わる手は使わない方針のため。背景の下端に影の縞が出るのを確認）。`src/lib/zgeom.ts` は元の `feDropShadow` のままです（`zgeom.ts` が作る帯の形・座標も未変更）。

### 変えない所の確認（修正2）

`prefers-reduced-motion: reduce` で、帯の見える区切り（model / pillars）を同じ位置で撮り、修正1（修正2前）と修正2の RGB 絶対差。

| 幅 | 区切り | 平均 | 最大 | 差>2 の割合 |
| --- | --- | --- | --- | --- |
| 1440px | model | 0.0045 | 27 | 0.000% |
| 1440px | pillars | 0.0218 | 2 | 0.000% |
| 1920px | model | 0.0053 | 26 | 0.001% |
| 1920px | pillars | 0.0307 | 2 | 0.000% |
| 2560px | model | 0.0033 | 27 | 0.000% |
| 2560px | pillars | 0.0295 | 2 | 0.000% |
| 390px | model | 0.0000 | 0 | 0.000% |
| 390px | pillars | 0.0000 | 0 | 0.000% |

フルページ比較でも 1440px 平均 0.0039 / 最大63 / 差>2 0.0004%、2560px 平均 0.0030 / 最大63 / 差>2 0.0001%、390px 差0。帯と白い面の形・色・耳、影の向き・濃さ・広がり、1440px 以下の寸法（差0）、区切りの高さ、帯の座標は同じです。

### 写真（修正2: 左が直す前、右が直した後。reduced motion）

| 幅・区切り | 直す前 | 直した後 |
| --- | --- | --- |
| 1440px model | <img src="fix-heavy-layers/bands/before-1440-model.jpg" width="300" alt="帯 1440 model 前"> | <img src="fix-heavy-layers/bands/after-1440-model.jpg" width="300" alt="帯 1440 model 後"> |
| 1440px pillars | <img src="fix-heavy-layers/bands/before-1440-pillars.jpg" width="300" alt="帯 1440 pillars 前"> | <img src="fix-heavy-layers/bands/after-1440-pillars.jpg" width="300" alt="帯 1440 pillars 後"> |
| 1920px model | <img src="fix-heavy-layers/bands/before-1920-model.jpg" width="300" alt="帯 1920 model 前"> | <img src="fix-heavy-layers/bands/after-1920-model.jpg" width="300" alt="帯 1920 model 後"> |
| 1920px pillars | <img src="fix-heavy-layers/bands/before-1920-pillars.jpg" width="300" alt="帯 1920 pillars 前"> | <img src="fix-heavy-layers/bands/after-1920-pillars.jpg" width="300" alt="帯 1920 pillars 後"> |
| 2560px model | <img src="fix-heavy-layers/bands/before-2560-model.jpg" width="360" alt="帯 2560 model 前"> | <img src="fix-heavy-layers/bands/after-2560-model.jpg" width="360" alt="帯 2560 model 後"> |
| 2560px pillars | <img src="fix-heavy-layers/bands/before-2560-pillars.jpg" width="360" alt="帯 2560 pillars 前"> | <img src="fix-heavy-layers/bands/after-2560-pillars.jpg" width="360" alt="帯 2560 pillars 後"> |
| 390px model | <img src="fix-heavy-layers/bands/before-390-model.jpg" width="180" alt="帯 390 model 前"> | <img src="fix-heavy-layers/bands/after-390-model.jpg" width="180" alt="帯 390 model 後"> |
| 390px pillars | <img src="fix-heavy-layers/bands/before-390-pillars.jpg" width="180" alt="帯 390 pillars 前"> | <img src="fix-heavy-layers/bands/after-390-pillars.jpg" width="180" alt="帯 390 pillars 後"> |

---

## 修正3: 浮かぶ3Dの影を軽くする（測定してから）

修正2のあと（最終ビルド）で、`index.astro` の浮かぶ3D 2体の `canvas` の `filter: drop-shadow(...)` だけを外した場合を、`scripts/measure-heavy-layers.mjs` の `EXTRA_CSS='.z3d canvas{filter:none!important}'` で同じ手順で測定しました（各3回中央値、2560×1300、deviceScaleFactor 1、CPU 4倍遅く、40回ホイール、静止4秒）。

| 指標 | 影あり（修正2の最終） | 影なし | 目標 | 差の見方 |
| --- | --- | --- | --- | --- |
| スクロール 95パーセンタイル | 33.5ms | 99.9ms | 25ms以下 | 影なしで良くならない（測定時負荷変動あり） |
| スクロール最大 | 216.7ms | 233.4ms | — | 同程度 |
| スクロール GPU | 198.6ms | 138.0ms | 450ms以下 | 60ms減るが、どちらも目標内。未達のp95・静止には効かない |
| スクロール レイアウト+スタイル+描画 | 395.5ms | 391.9ms | — | ほぼ同じ |
| 静止4秒（新着）レイアウト+スタイル+描画 | 423.5ms | 435.5ms | 250ms以下 | 良くならない |
| 静止4秒（新着）GPU | 26.0ms | 26.0ms | — | 同じ |

- **判定: 近づかない（差が小さい）ため何もしない。** GPU は元々目標を大きく下回っており、外しても未達の p95 と静止時間は改善しませんでした。
- もし将来 3D の影を軽くする必要が出た場合は、`three` のモデル下に影用の板を置く「足元の丸い影」への変更（見た目が「モデルの形に沿った影」から変わる）を、写真を並べて依頼者に確認してから実装するのが良いと考えます。今回は実装していません。3D の向き・明るさ・揺れ・位置・大きさ・30fps間引き・画面外停止は未変更です。

---

## 測定（直す前 → 修正ごと）

### 手順

- Edge（`msedge.exe`、Playwright の `chromium.launch` 経由・headless、`--enable-gpu`）、**2560×1300、`deviceScaleFactor` 1**、CPU を4倍遅く。
- スクロール: ページを先に端までスクロールして読み込ませ、先頭へ戻してから、ホイール `deltaY: 260` を **90ms間隔で40回**。`requestAnimationFrame` の間隔から平均・95パーセンタイル（nearest-rank）・最大を出し、Chrome trace の `Layout` + `UpdateLayoutTree`（レイアウト+スタイル）+ `Paint`（描画）、`RasterTask`、`GPUTask`（GPU）を合計しました。各3回の中央値です。
- 静止4秒: 同じ2560×1300で、`#posts`（新着の区切り）を上端80px上に置いて4秒止め、trace を集計。各3回の中央値です。
- 計測スクリプトは `scripts/measure-heavy-layers.mjs` に残しました（`perf` / `fixed-shot` / `elements` / `verify`、`EXTRA_CSS` で条件比較用CSSを追加可能。`playwright-core` は既存の一時利用で、`package.json` の依存は増やしていません）。
- **注意（測定環境）**: 今回の最終計測中、このPCで他のアプリ（`strata`・`Cherry Studio` など）がCPUを使用しており、Windows の CPU 使用率が 91〜100% の時間帯がありました。そのため絶対値は変動し、直す前と修正1ではホイールイベントの送信自体が詰まって `scrollMs` が 5.5〜7.7秒に伸びています（修正2は 3.5秒で安定）。下表は同じ手順・同じ時刻帯の3回中央値です。参考として、負荷が低かった別時刻の修正2の測定値も併記します。

### スクロール（2560×1300、40回ホイール、3回中央値）

| 指標 | 直す前 (5f15e1c) | 修正1 | 修正2（最終） | 修正3 影なし（参考） | 目標 |
| --- | --- | --- | --- | --- | --- |
| フレーム平均 | 76.3ms | 64.2ms | **23.7ms** | 28.5ms | — |
| フレーム95パーセンタイル | 316.9ms | 233.5ms | **33.5ms** | 99.9ms | 25ms以下 |
| フレーム最大 | 500.6ms | 383.7ms | **216.7ms** | 233.4ms | — |
| レイアウト (`Layout`) | 73.8ms | 82.3ms | 71.2ms | 81.0ms | — |
| スタイル (`UpdateLayoutTree`) | 257.2ms | 184.3ms | 212.2ms | 207.2ms | — |
| 描画 (`Paint`) | 120.7ms | 134.7ms | 112.1ms | 131.9ms | — |
| レイアウト+スタイル+描画 | 452.4ms | 391.1ms | 395.5ms | 391.9ms | — |
| ラスタライズ (`RasterTask`) | 127.8ms | 135.9ms | 116.2ms | 116.6ms | — |
| GPU (`GPUTask`) | 180.7ms | 158.1ms | **198.6ms** | 138.0ms | 450ms以下 |
| フレーム数 | 100 | 97 | **165** | 136 | — |

- 最終計測では、**GPU は目標（450ms以下）を達成**しました。**95パーセンタイルは 33.5ms で目標 25ms 以下には未達**でした。
- 参考: 負荷が低かった時刻の同じ修正2の測定では、95パーセンタイル **16.8ms**、GPU **115.7ms**、平均 17.3ms（フレーム数225）でした。また `overflow-clip-margin` を0にした場合の参考測定では 95パーセンタイル 33.4ms、GPU 116.2ms でした。環境負荷の影響が大きいため、目標判定は最終値の未達として報告します。
- 直す前（5f15e1c）から修正1（焼き込み＋画面内だけの揺れ）にしたことで、`scrollMs` が 7.7秒 → 4.5〜6.3秒、95パーセンタイルが 316.9 → 233.5ms に改善しています。

### 静止4秒（2560×1300、新着の区切り、3回中央値）

| 指標 | 直す前 | 修正1 | 修正2（最終） | 修正3 影なし（参考） | 目標 |
| --- | --- | --- | --- | --- | --- |
| レイアウト (`Layout`) | 0ms | 0ms | 0ms | 0ms | — |
| 描画 (`Paint`) | 0ms | 0ms | 0ms | 0ms | — |
| スタイル (`UpdateLayoutTree`) | 807.9ms | 434.7ms | 423.5ms | 435.5ms | — |
| レイアウト+スタイル+描画 合計 | 807.9ms | 434.7ms | **423.5ms** | 435.5ms | 250ms以下 |
| ラスタライズ (`RasterTask`) | 0ms | 0ms | 0ms | 0ms | — |
| GPU (`GPUTask`) | 29.9ms | 25.3ms | 26.0ms | 26.0ms | — |

- シートの「レイアウト+描画 573ms / 止まっているとき 250ms以下」は、trace の `Layout` + `UpdateLayoutTree` + `Paint` の合計（`Layout` と `Paint` だけなら前後とも0msのため、スタイル再計算を含む値と解釈）として比較しています。
- 最終計測では **423.5ms で目標 250ms 以下には未達**でした。直す前の 807.9ms から約48%減っています。参考として、負荷が低かった時刻の修正2の測定では 340.4ms（仕様変更前の途中値）、`overflow-clip-margin` を0にした参考測定では **249.0ms** でした。`UpdateLayoutTree` は主に固定の読み込み表示の子アニメーション（`cl-bob` / `cl-eq`、親は非表示）・浮かぶ3Dの `canvas.style.transform` 更新（30fps）・浮かぶ絵の揺れ（可視4枚）によるもので、帯の影ではありません。
- **目標に届かなかった項目と次の案（見た目は変えていません）**:
  1. スクロール95パーセンタイル（33.5ms / 目標25ms）: まず上記のCPU負荷が低い環境で再測定したいです。コード面では、帯の影を外す手順2は縞が見えて不採用にしたため、次は固定の読み込み表示（`corner-load`）のフェード後に子アニメーションを止める（見た目は変わらない）、描画負荷の内訳をさらに trace で切り分ける、が候補です。
  2. 静止時のレイアウト+スタイル+描画（423.5ms / 目標250ms）: 同じく `corner-load` の非表示後の子アニメーション停止、3Dの `canvas.style.transform` 更新とスタイル再計算の削減（30fps・画面外停止は変えない範囲で、transform を合成レイヤー側だけで更新する方法を検討）が候補です。
  3. 帯の影の手順2（6段の半透明線）をどうしても使う場合は、縞が出ないよう段数を増やす／影をぼかす別手法の検討が必要ですが、見た目が変わる可能性があるため、先に依頼者の確認が必要です。

---

## 変えない所・やらないことの確認（全体）

- 見た目の調整（色・形・座標・数）は、依頼シートの修正1・2の範囲外では変えていません。修正1の浮かぶ絵は直す前後のフルページ画素差の平均が 1440px 0.0079 / 2560px 0.0551 / 390px 0.0214、修正2の帯は区切りごとの平均 0〜0.031 で、写真でも目立つ違いはありません。
- `design/` の既存ファイル（`design/images-original/` の追加もなし）と `tasks/` の既存ファイルは変更していません。`public/images/` は浮かぶ絵13枚のみ変更（元画像から再生成可能）、`src/lib/zgeom.ts` は未変更です。
- `package.json` の依存は増やしていません。push と main への反映はしていません。`../repo`・ポート8950は使っていません。起動したサーバー（4401 / 4402 / 4403）は停止済みです。
