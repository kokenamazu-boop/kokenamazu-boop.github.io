# 表示の修正3件と、右から出るメニュー 実装レポート

ブランチ `z-prod`。**push していません。** 修正は1件ごとに commit し、最後にこのレポートと確認用写真を commit しました。`../repo` には触れていません。ポート 8950 は使っていません。作業に使ったサーバーは `127.0.0.1:4421`（`astro preview`）だけで、終了時に停止しました（停止後にポート 4421 が LISTENING でないことを確認）。

| コミット | 内容 |
| --- | --- |
| `4e96bbc` | 呼び名を「動画」「記事」に変更（修正1） |
| `bbb7807` | つくったもののウィンドウ名を `makes_folder` に変更（修正2） |
| `1ce1612` | 最初の区切りのみみを白い枠線より手前に表示（修正3） |
| `e5222ae` | 右から出るメニューを追加（修正4） |
| （このレポートの commit） | `report/labels-ears-menu.md`、確認用写真・検証結果 `report/labels-ears-menu/` |

`npm run build` は最終状態で成功（14ページ）。`package.json` の依存は増やしていません。`design/`・`tasks/` の既存ファイルは未変更です。

---

## 修正1: 呼び名を変える（サイト全体）

### 直した場所

- `src/pages/index.astro`: 分類ラベル `catLabel` を `動画` / `記事` に、ヒーローの動画バッジを `動画` に、「つくったもの」の見出しを `動画` に変更。
- `src/pages/posts/index.astro`: 分類ラベルを `動画` / `記事` に変更。
- `src/pages/posts/[slug].astro`: 分類ラベルを `動画` / `記事` に変更。
- `src/pages/tech.astro`: `<title>`・ページ見出し・タグを `記事` に変更。
- `src/pages/works.astro`: タグを `動画` に変更（ページタイトル・見出し「作品」はそのまま）。
- `public/admin/config.yml`: タグ選択肢の `label` だけを `動画` / `記事` に変更（`value` は `音MAD` / `プラグイン` のまま）。
- `public/write/index.html`: 書き込み画面のタグチップの `label` を `動画` / `記事` に変更（`value` はそのまま）。

### 変えていない所

- データの値（記事 frontmatter のタグ `音MAD` / `プラグイン`、`config.yml` と `/write` の `value`）。
- 判定 `tags.includes('音MAD')`、プラグイン判定、URL `/works/` `/tech/`、記事本文・タイトル、`works.astro` の見出し「作品」、`Scrapbox`。
- 分類のクラス（`mad` / `plug` / `diary` / `news`）と色。確認結果: トップの分類見出しは `動画 / 記事 / Scrapbox`、バッジ・タグの背景色は `動画` = `rgb(13, 79, 140)`（`--blue`）、`記事` = `rgb(43, 114, 181)`（`--blue-mid`）で従来どおり。記事ページのチップも `後記`=`chip diary`、`記事`=`chip plug` と従来のクラスのまま。

### ビルド後の `dist` に残る文字の確認

`dist` の HTML/JS の画面表示テキスト（script/style/タグを除いた文字）を走査しました。

- 「技術共有」は **0件**。
- 「音MAD」が残る画面表示は **`dist/scrapbox/index.html` のみ**。ビルド時に取得した Scrapbox のページタイトル（例: 「【音MAD】昨日で死んだったはずなのに」「ダウナー系お姉さんの音MAD」など）に含まれるもので、依頼シートの「記事の本文・タイトル由来を除く」に相当する外部取得コンテンツです。変更していません。
- 画面表示以外では、`dist/admin/config.yml` の `value: "音MAD"` と `dist/write/index.html` のスクリプト内 `TAG_OPTIONS` の `value: "音MAD"` が残りますが、どちらも「データの値は変えない」指定どおりのものです（表示ラベルは `動画`）。

写真: `report/labels-ears-menu/labels-posts-1440.png`、`labels-top-pillars-1440.png`、`labels-tech-1440.png`、`labels-works-1440.png`

---

## 修正2: ウィンドウのタイトル

- `src/pages/index.astro` の「つくったもの」区切りの `filePc` / `fileSp` を両方 `works_folder` → `makes_folder` に変更。
- ほかのウィンドウ名（`new_posts.webp`、`mimitchi.glb` など）、大きさ、見た目は未変更。
- 確認:
  - PC（1440px）: `#pillars .zwin-fname-pc` は表示された状態で `makes_folder`。
  - スマホ（390px）: `#pillars .zwin-fname-sp` / `filePc` とも DOM 上は `makes_folder`。ただし既存のスマホ用 CSS `.zsec[data-uid='pillars'] .zwin-title { display: none; }` により、つくったもの区切りのウィンドウタイトルバー自体がスマホでは非表示です（変更前の `works_folder` も同じく非表示でした。「変えない所: 見た目」のため CSS は変えていません）。スマホでは代わりに各列の小窓（`oto_mad.mp4` など）が出ます。
- 写真: `report/labels-ears-menu/makes-folder-1440.png`（PC は `makes_folder` が表示）、`makes-folder-390.png`（スマホのつくったもの区切りの見た目・未変更の確認）

---

## 修正3: みみを白い線より手前に出す

### 方法

- 最初の区切り（`#posts`、`first`）の耳だけを、影なしの同じ楕円（同じ位置・形・色 `#0D4F8C`）でもう1枚、新しい層 `.zsec-ears`（`z-index: 4`）に描きました。
  - 白い枠線 `.zmain-frame` は `z-index: 3` のままなので、耳が線の手前に来て、線が耳の後ろを通って見えます。
  - 元の耳は従来どおり `.zsec-bg`（PC）/ `.zm-head`（スマホ）の帯と同じ SVG に残し、`feDropShadow` の影もそのまま1回だけ描いています。手前の `.zsec-ears` には影を付けていないので、**影の二重はありません**。
  - 帯（`.zband`）・浮かぶ絵（z1）・窓（z5）・3D（z6）・中身（z7）の重なり順、枠線のほかの部分、位置・大きさは変えていません。耳のない2番目以降の区切りは空のままです。
- 変更ファイル: `src/lib/zgeom.ts`（`pcEarsSvg` / `spEarsSvg` を追加、既存の `pcSvg` / `spHeadSvg` の耳・影はそのまま）、`src/components/ZSection.astro`（`.zsec-ears` と CSS）、`src/pages/index.astro`（レイアウト時に PC / スマホの耳レイヤーを更新）。

### 確認（1440 / 2560 / 390px）

- 3幅とも、枠の上の白い横線が耳の上を横切らず、耳の部分だけ線が消えています。耳と耳の間の線は従来どおり残っています。
- 影の二重・切れ目・ずれは見当たりません。拡大写真は dsf2 で耳の周囲を切り出し、直す前（`bbb7807`）と直した後を同じ位置で撮っています。

| 幅 | 直す前 | 直した後 | 並べた写真 |
| --- | --- | --- | --- |
| 1440px | ![](labels-ears-menu/ears-before-1440.png) | ![](labels-ears-menu/ears-after-1440.png) | [ears-compare-1440.png](labels-ears-menu/ears-compare-1440.png) |
| 2560px | ![](labels-ears-menu/ears-before-2560.png) | ![](labels-ears-menu/ears-after-2560.png) | [ears-compare-2560.png](labels-ears-menu/ears-compare-2560.png) |
| 390px | ![](labels-ears-menu/ears-before-390.png) | ![](labels-ears-menu/ears-after-390.png) | [ears-compare-390.png](labels-ears-menu/ears-compare-390.png) |

---

## 修正4: 右から出るメニュー（新規）

### 実装

- `src/lib/menu.ts` に `menuGroups` 配列を追加。見出しごとに項目を持ち、`items` が0件の見出しは表示しない作りです。足し方は配列の上にコメントで1行書いています（「見出しを足すときはここに `{ title: '見出し', items: [...] }` を追加する（items が0件の見出しは表示されない）」）。
- 項目:
  - もっと見る: お知らせ `/posts/` ／ 動画 `/works/` ／ 記事 `/tech/` ／ Scrapbox `https://scrapbox.io/namanamanamazun/`（右に「外部 ↗」）
  - リンク: X `https://x.com/namazun_2525` ／ GitHub `https://github.com/kokenamazu-boop`（右に「外部 ↗」、フッターと同じ URL）
  - 便利ツール: 0件なので見出しごと非表示。見本の「（仮）」項目は入れていません。
  - 内部リンクの書き方は既存リンクと同じ `/posts/` などのルート相対です（`astro.config.mjs` に `base` の指定はなく、既存ページのリンクと同じ扱い）。外部リンクは `target="_blank" rel="noopener"` にしています。
- ボタン（`header.site-header` 内、`.menu-toggle`）: 白い 28px × 3px を3本、間隔 6px、押せる範囲 44px 角、右の余白 PC 28px / 760px 以下 14px。中央のロゴは絶対配置なので動きません。`aria-label="メニュー"`、`aria-expanded`、`aria-controls="site-menu"` 付き。
  - 見本画像の白い三本線の画素位置を実測し、PC（1440x900）・スマホ（780x1688 = 390x844 の dsf2）とも **見本とまったく同じ枠**（PC: x1376–1403 / y42–62、SP: x680–735 / y84–125）になるよう合わせました。
- パネル（`.site-menu-panel`、`role="dialog" aria-modal="true"`）: 右からスライド（`transform` 220ms ease、`prefers-reduced-motion: reduce` では transition なしで即表示）。幅 PC 360px、760px 以下 300px、`max-width: 85vw`。背景 `#f4f3fb`、左に `1px solid #14233F`、左方向の影。上バーは高さ 52px・等幅フォントの `menu` と `×`。外側は `rgba(10, 20, 35, .5)` の暗幕。中身は `.site-menu-body` だけ `overflow-y: auto` で、長いときはパネル内だけスクロール。
  - 文字の大きさ・余白・区切り線は見本の実測に合わせました（PC は行の区切り線位置・文字の外接矩形が見本とほぼ1px一致、SP は行の区切り線がほぼ一致。SP の行の文字は 17px、PC は 18px）。
  - 見本との違いは仕様どおり、0件の「便利ツール」見出しと「（仮）」項目を出していない点だけです（そのため見本より項目が2行少ない）。
- 操作（`BaseLayout.astro` のスクリプト）:
  - ボタンで開く。閉じている間は `#site-menu` に `inert` を付け、`visibility: hidden` なのでパネル内にフォーカスできません。
  - 開くと `×` にフォーカス、閉じると（`×`・暗幕クリック・Esc のどれでも）ボタンにフォーカスを戻す。
  - 開いている間は `html` / `body` を `overflow: hidden` にして後ろのページをスクロールさせない。スクロールバー幅ぶんを body の右パディングで補い、開閉でロゴが横に動かないようにしています。
  - Tab / Shift+Tab はパネル内のフォーカス可能要素（× と各リンク）で循環。Esc で閉じる。
  - 閉じている間は keydown リスナーが `if (!open) return` で即戻るだけで、スクロールやアニメーションの処理は動かしていません。ライブラリは増やしていません。
  - レイヤーの `z-index: 100`。下のバー `.z-nav` と「読み込み」の小さな絵 `.corner-load` は `z-index: 60` で、パネルが手前に出ることを `document.elementFromPoint` で確認しました（下のバーはスクロールして表示させた状態、`.corner-load` は表示直後に確認）。`/write` と `/admin` は BaseLayout を使わない独立ページで、メニューのボタン・パネルとも出ません。

### 見本と実装の写真（1440 / 390px）

| 状態 | 見本（`design/menu/`） | 実装 |
| --- | --- | --- |
| PC 閉じている | ![](../design/menu/menu-pc-closed.png) | ![](labels-ears-menu/menu-pc-closed.png) |
| PC 開いている | ![](../design/menu/menu-pc-open.png) | ![](labels-ears-menu/menu-pc-open.png) |
| スマホ 閉じている | ![](../design/menu/menu-sp-closed.png) | ![](labels-ears-menu/menu-sp-closed.png) |
| スマホ 開いている | ![](../design/menu/menu-sp-open.png) | ![](labels-ears-menu/menu-sp-open.png) |

### 動作確認の結果

- 自動チェック 41/41 成功（詳細: `report/labels-ears-menu/verify-menu.json`）。主な内容:
  - トップ・`/posts/`・記事ページ（`/posts/2026-12-08-test-page/`）・`/works/`・`/tech/` の5ページで、閉じた状態の属性、Enter/Space で開く、`×` にフォーカス、Esc で閉じてボタンに戻る、`inert` の付け外しを確認。
  - キーボードだけで開く → Tab がパネル内を循環し外へ出ない → Shift+Tab で末尾へ戻る → 項目（動画）を Enter で選んで `/works/` へ遷移。
  - 暗幕クリック・`×` ボタンで閉じる、開いている間ホイールでページがスクロールしない、ロゴの位置が開閉で変わらない。
  - `prefers-reduced-motion: reduce` で transition が無効になり即表示・フォーカス移動。
  - 1440 / 2560 / 390px でトップの開閉とも横スクロールなし、コンソールエラーなし。
  - `/write/` `/admin/` にメニューの DOM がないこと。
- 追加確認: 高さ 320px の狭い画面で `.site-menu-body` が `scrollHeight 465 / clientHeight 268` になり、`scrollTop` を動かせること（パネル内だけスクロール）。パネルが `.z-nav` / `.corner-load` より手前に出ること。
- 全ページ確認（詳細: `report/labels-ears-menu/verify-pages.json`）: `/`、`/posts/`、記事ページ、`/works/`、`/tech/` を 1440 / 2560 / 390px で確認し、全件 `scrollWidth === clientWidth`、コンソールエラー0件。

---

## 見てほしい点・気になる所（報告）

- **呼び名と `makes_folder`**: 指定どおり「動画」「記事」、`makes_folder` にしました。ただしスマホの「つくったもの」は既存 CSS でウィンドウタイトルバー自体が非表示のため、`makes_folder` はスマホでは画面に出ません（DOM には入っています）。変更前の `works_folder` も同様でした。表示させたい場合は別途ご指示ください（今回は「変えない所: 見た目」を優先しました）。
- **みみの上の線**: 3幅とも線が耳の後ろに隠れ、影もそのまま1回だけです。自然に見えることを写真で確認しました。
- **メニューの開き方と項目の並び**: 見本の順（もっと見る: お知らせ→動画→記事→Scrapbox、リンク: X→GitHub）で、開閉・フォーカス・キーボード操作も問題ありません。
- **「もっと見る → 動画」の先の見出し**: ページ見出しは指定どおり「作品」のままにしています（`/works/` のタイトルも「作品」）。「動画」にそろえるかはご判断ください。
- **その他の気になる所（直さず報告）**:
  - `/scrapbox/` の一覧はビルド時に取得した Scrapbox ページタイトルを表示するため、外部ページ名由来の「音MAD」が画面に残ります（本文・タイトル由来の例外として変更せず）。「技術共有」はありません。
  - 見本のメニューには「便利ツール」と「（仮）」項目がありますが、依頼シートの指定どおり0件の見出しは非表示・仮項目は未収録のため、実装のメニューは見本より短くなっています。
  - `public/admin/config.yml` の `value` と `public/write/index.html` の `TAG_OPTIONS` の `value` にデータ値 `音MAD` / `プラグイン` が残っています（指定どおり表示ラベルだけ変更）。

---

## 追加修正: メニューを開くと上のバーが消える不具合（2026-12-16）

- `src/layouts/BaseLayout.astro` の `html.menu-open, html.menu-open body { overflow: hidden; }` を `html.menu-open { overflow: hidden; }` に変更し、`body` 側の `overflow: hidden` を外しました。スクロールバー幅を補う `html.menu-open body { padding-right: var(--menu-sb, 0px); }` はそのままです。
- 確認（`127.0.0.1:4422` の `astro preview`、Chromium / Playwright、1440x900 と 390x844）:
  - スクロール位置 0 / 600 / 2000px のすべてで、メニューを開いている間も `header.site-header` の上端は `0px`（画面内に残る）。
  - 開いている間にホイールで 600px スクロールを試しても `scrollY` は開く前の位置から変わらず、後ろはスクロールしない。
  - Esc で閉じた後も `scrollY` は開く前と同じ（0 / 600 / 2000px）、ヘッダー上端も `0px`。
  - 開いている間の計算値は `html` が `overflow: hidden`、`body` が `overflow-x: clip` のまま。コンソールエラーなし。
- `npm run build` 成功（14ページ）。コミットは1回、push はしていません。作業に使ったサーバー（ポート 4422）は終了時に停止し、ポート 8950 は使っていません。`../repo` には触れていません。

---

## 追加修正: メニュー項目を要望どおりに直す（2026-12-16）

- `src/lib/menu.ts` を変更。
  - 「もっと見る」から「お知らせ」を外し、`動画 /works/`・`記事 /tech/`・`Scrapbox /scrapbox/` の3項目にした。Scrapbox はサイト内リンク（`external` なし、`›` 表示、`target` / `rel` なし）。
  - 「リンク」の先頭に外部の `Scrapbox https://scrapbox.io/namanamanamazun/` を追加し、X・GitHub とあわせて3項目とも `external: true`（`target="_blank" rel="noopener"`、「外部 ↗」表示）。
  - 見た目・操作、ほかの見出し、フッター、トップの各欄は未変更。
- 確認（`npm run build` 成功、14ページ。`127.0.0.1:4423` の `astro preview`、Chromium）:
  - ビルド後のトップでメニューを開き、見出しと項目が上記の並びであること、各リンクの `href`・「外部 ↗」/`›`・`target`/`rel` を確認。
  - 「もっと見る」の3項目はすべてサイト内（`/works/`・`/tech/`・`/scrapbox/`）で「外部 ↗」なし。scrapbox.io 本体は「リンク」の先頭のみ。
  - `/scrapbox/` を開き、ページタイトル「Scrapbox | みみっちファンクラブ」・見出し「Scrapbox」・一覧が表示されることを確認（HTTP 200）。
- コミットは1回（`src/lib/menu.ts` とこのレポート）。push はしていません。作業に使ったサーバー（ポート 4423）は停止済みで、ポート 8950 は使っていません。`../repo` には触れていません。作業ツリーはクリーンです。
