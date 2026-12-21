# 音声プレーヤー実装レポート

ブランチ `z-prod`。**push していません。** 修正を 1 件ずつ commit し（下の表）、最後にこのレポートと確認用写真（`report/audio-player/`）を commit しました。`../repo` には触れていません。ポート 8950 も使っていません。

| コミット | 内容 |
| --- | --- |
| `daf256e` | 記事ページに音声プレーヤーを追加する（`src/lib/remark-deco.mjs`、`src/styles/deco.css`、`src/pages/posts/[slug].astro`） |
| `bcbe689` | 書く画面で音声ファイルを `::audio` として入れ、プレビューで再生できるようにする（`public/write/index.html`） |
| （このレポートの commit） | `report/audio-player/report.md`、確認用写真 5 枚、`verify.json` |

変更したのは上の 4 ファイルと `report/audio-player/` だけです。`package.json` / `package-lock.json` は変更しておらず、新しい依存の追加はありません。`npm run build` は最終状態で成功しました（9 ページ）。

## テストの決まりの遵守

- **本物の GitHub API・トークンにはつないでいません。** テストでは Playwright の `page.route` ですべての外部リクエストを差し替えました。`https://api.github.com/**` はすべてモック（ディレクトリ一覧の GET、アップロードの PUT、上書き確認用の GET のみ応答）で、`localStorage` のトークンはダミーの `test-token` です。`esm.sh` はリポジトリ外のキャッシュから返し、それ以外の外部 URL は abort しました。テスト中のモック外への外部通信は 0 件です。
- **テスト用の記事・音声・画像・タグを実リポジトリに残していません。** 確認用の記事 `audio-test.md` と数秒のテスト用 wav（無音に近い単音。20 秒・20 秒・8 秒）は、リポジトリ外の一時コピー（`Temp/opencode/audio-player/site-copy`）にだけ置き、確認後に削除しました。実リポジトリの `src/content/posts`・`public/downloads`・`public/images`・`public/write/tags.json` は変更していません。
- テスト用サーバーは `127.0.0.1` の空きポート（OS の自動割り当て）だけで、終了時に停止しました。テストスクリプトとキャッシュはリポジトリ外にあり、commit していません。実リポジトリの `dist` は通常の 3 記事でビルドし直しました。

## 実装した内容

### 1. 記法（`src/lib/remark-deco.mjs`）

- `::audio[表示名](URL)` を `::download[...](...)` / `::card[...](...)` と同じ `tryLeafParagraph` で処理するようにしました。
- 対象は URL が `/downloads/` で始まり、拡張子が `mp3` / `ogg` / `m4a` / `wav` / `oga` / `opus`（大文字小文字は区別しない）のものだけです。外部 URL・`/downloads/` 以外・音声でない拡張子は `null` を返し、普通の段落（`::audio` の文字と通常のリンク）のままにします。
- 生成する HTML は `div.d-audio` の中に、再生ボタン（`button.d-au-play`、`aria-label="再生"`、白い三角の SVG）、表示名（`span.d-au-name`）、バー（`input.d-au-seek[type=range]`）、時間（`span.d-au-time` の `0:00 / 0:00`）、`<audio src preload="metadata" controls>` です。ダウンロードのリンクは付けません。
- `::download`・`::card` の処理と見た目は変えていません。

### 2. 記事ページの動き（`src/pages/posts/[slug].astro`）

- `<script>` にプレーヤーの初期化を足しました。`.d-audio` がないページでは何もせずに戻ります。
- 初期化したプレーヤーは `audio` の `controls` を外し、`.d-audio` に `d-au-ready` を付けて自作の部品を見せます。スクリプトが動かない時は `d-au-ready` が付かないので、自作の部品は CSS で隠れ、ブラウザ標準の `<audio controls>` が見えます。
- 再生・一時停止（白い三角と縦 2 本の一時停止アイコン、`aria-label` の「再生」「一時停止」の切り替え）、時間表示（`0:07 / 3:15` の形、`m:ss`、1 時間以上は `h:mm:ss`）、バーのクリック・ドラッグでの移動（`input` イベントで `currentTime` を更新し、`--p` で再生済みの色を描く）を実装しました。
- 再生ボタンやバーの操作は `audio` の `play` / `pause` / `ended` / `timeupdate` / `loadedmetadata` / `durationchange` / `seeked` と `input` に連動します。
- 1 つのプレーヤーで `play` が起きたら、同じページの他の `.d-audio audio` をすべて `pause()` します。
- 終了後に再生ボタンを押した時は先頭から再生し直します。

### 3. 見た目（`src/styles/deco.css`）

- モックの CSS をそのまま `.body .d-audio` / `.d-au-*` として足しました（白地 `#fff`、1px `#b9d2ea`、角丸 6px、余白 `12px 16px 12px 14px`、下余白 `1.4em`、文字色 `#14233f`、44px の丸ボタンと `#0d4f8c`・影 `3px 3px 0 #14233F`、押下時 `translate(2px,2px)` と `1px 1px 0`、バー高さ 6px・未再生 `#d0e0ee`・再生済み `#0d4f8c`・白いつまみと 2px の `#0d4f8c` 線、時間 12px `#526a82` `tabular-nums`、560px 以下で表示名 2 行クランプ）。
- スクリプトが動かない時のため `.d-audio:not(.d-au-ready)` の自作部品だけを隠す規則と、`audio { max-width: 100% }` を足しました。
- `::download` のカード（紫がかった色を含む）・`::card`・画像・埋め込み・他の装飾は変えていません。

### 4. 書く画面（`public/write/index.html`）

- 音声判定 `isAudioFile` を足しました。拡張子が `mp3` / `ogg` / `m4a` / `wav` / `oga` / `opus`、または `file.type` が `audio/` で始まるファイルが対象です。画像判定は今のまま先に働きます。
- 「ファイルを入れる」: `handleDownloadFiles` が音声を `::audio[アップロード中…](pending:...)` で入れ、保存後に `::audio[元のファイル名](/downloads/保存名)` に置き換えます。保存の処理（`public/downloads` への PUT、名前の付け方、25MB の上限、禁止の拡張子、上書き確認）は今の `processDownloadTask` をそのまま使っています。表示名は元のファイル名（日本語のまま）で、`]` は `::download` の表示名と同じく `］` にエスケープします。
- エディタへのドロップ（`drop`）と貼り付け（`paste`）: 画像が来た時の動きは変えず、画像がない時に音声ファイルが来たら `handleDownloadFiles` に渡して同じく `::audio` で入れます。zip などは今までどおり `::download` になります。
- エディタ内の行の印: `::audio[...](...)` を `::download[...](...)` と同じ `cm-block-download` の印で表示します。
- プレビュー: marked の前処理 `renderDecoPreviewMarkdown` に `::audio` を足しました。記事ページと同じ HTML（`div.d-audio`、再生ボタン、表示名、バー、時間、`audio[preload=metadata][controls]`）を出し、記事ページと同じ CSS を `#preview .preview-body` 用に足しています。プレビュー本文を作った後に同じ初期化処理を呼んで `controls` を外し、再生・一時停止・バー操作・時間表示・他のプレーヤーの停止が動きます。`/downloads/` 以外や音声でない拡張子の `::audio` は普通の段落のままです。プレビューを閉じる時は再生中の音声を止めます。

## 確認結果（自動テスト 50 項目すべて成功、ページ例外 0 件）

### 記法・見た目・動き（記事ページ）

| 確認項目 | 結果 |
| --- | --- |
| 有効な `::audio` 3 つ | `div.d-audio` が 3 つになり、デコード後の長さは 20 秒・20 秒・8 秒。`audio` の `controls` はスクリプトで外れ、`preload="metadata"`、`src` は `/downloads/short.wav`・`long.wav`・`third.wav` |
| 外部 URL `https://example.com/a.mp3` | プレーヤーにならず、`::audio` の文字と通常のリンクの段落のまま |
| 音声でない拡張子 `/downloads/a.zip` | プレーヤーにならず、普通の段落のまま |
| `/downloads/` 以外の `/other/a.mp3` | プレーヤーにならず、普通の段落のまま |
| `::download[資料のzip](/downloads/a.zip)` | 今までどおり `a.d-download`（紫がかった背景・「ダウンロード」ボタン・ZIP 表示）。`::card` も今までどおり |
| プレーヤー内のダウンロードリンク | なし（`a` 要素 0） |
| 枠 | 1440px で幅 712px、`padding: 12px 16px 12px 14px`、`1px solid rgb(185, 210, 234)`、角丸 6px、白地、文字色 `rgb(20, 35, 63)`、`display:flex`、`gap:12px`、`align-items:center`、下余白 23.1px（1.4em） |
| 再生ボタン | 44×44px、角丸 50%、背景 `rgb(13, 79, 140)`、影 `rgb(20, 35, 63) 3px 3px 0px 0px`、`display:grid`、SVG 18×18px・白、`aria-label="再生"` |
| 表示名（1440px） | 太字 700、`white-space: nowrap`、`overflow: hidden`、`text-overflow: ellipsis`。長い名前は実際にはみ出して省略（`clientWidth 624 < scrollWidth 713`） |
| バー | 高さ 6px、角丸 3px、未再生 `rgb(208, 224, 238)`、再生済み `rgb(13, 79, 140)` のグラデーション、`appearance: none`、`cursor: pointer`、`min=0` / `max=1000` |
| 時間表示 | 12px、色 `rgb(82, 106, 130)`、`font-variant-numeric: tabular-nums`、初期表示 `0:00 / 0:20`・`0:00 / 0:20`・`0:00 / 0:08` |
| 再生 | 1 つ目を押すと再生が始まり（`paused=false`、`currentTime` が進む）、縦 2 本の一時停止アイコン、`aria-label="一時停止"`、バーの `--p` と時間が進む |
| 一時停止 | もう一度押すと `paused=true`、三角アイコン、`aria-label="再生"` に戻る |
| 2 つ目を再生 | 1 つ目は止まり（`paused=true`、`aria-label="再生"`）、2 つ目（3 番目のプレーヤー）だけが再生・一時停止アイコンになる |
| バーのクリック | 1 つ目のバーの 75% をクリックで `currentTime 15.12 / 20`、`value 756`、`--p 75.6%`、表示 `0:15 / 0:20` |
| バーのドラッグ | 20% から 80% へドラッグで `currentTime 16.16 / 20`、`value 808`、`--p 80.8%`、表示 `0:16 / 0:20` |
| 途中まで再生した状態 | 2 つ目を `currentTime = 7` にすると `0:07 / 0:20`、バー 35%、`--p 35%`、再生アイコンのまま（写真用） |
| 画面幅 561px / 560px | 561px は `nowrap`、560px は折り返しの 2 行クランプ（`-webkit-line-clamp: 2`）。どちらも横スクロールなし |
| 390px | 本文・枠とも 342px、はみ出しなし（`scrollWidth = innerWidth = 390`）。短い名前は 2 行、長い名前は 2 行でクランプされ、3 行目が切れる（`scrollHeight 74 > clientHeight 50`）。再生ボタン 44px・影も同じ |
| スクリプトなし | 3 つとも `audio[controls]` が表示され（`display: block`、300×54px）、自作の再生ボタン・表示名・バーは非表示。横スクロールなし |
| ページ例外・外部通信 | 1440px・390px とも 0 件 |

### 書く画面（ボタン・ドロップ・貼り付け・プレビュー）

GitHub API はダミーのモックだけに接続し、実際の PUT 5 回（音声 4 回・zip 1 回）はすべてモックが受け取りました。

| 操作 | 結果 |
| --- | --- |
| 「ファイルを入れる」で `短い音声.wav`（`audio/wav`） | エディタに `::audio[短い音声.wav](/downloads/file-2026-12-21-1.wav)`。表示名は日本語の元ファイル名、URL は今の名前の付け方で生成された保存名。`public/downloads` への PUT は `ファイルを追加: file-2026-12-21-1.wav`、`branch: main`、テスト用 wav のサイズと同じ 320044 バイト |
| 行の印 | 入れた行に `::download` と同じ `cm-block-download` の印（背景）が付く。`::audio` の行と `::download` の行で同じ印になることを確認 |
| ドロップで `ドロップ音声.wav`（`audio/wav`） | `::audio[ドロップ音声.wav](/downloads/file-2026-12-21-2.wav)` が入り、モックへ PUT |
| 貼り付けで `貼り付け音声.wav`（`audio/wav`） | `::audio[貼り付け音声.wav](/downloads/file-2026-12-21-3.wav)` が入り、モックへ PUT |
| ファイル名に `]` を含む音声 `曲]名前.wav` | `::audio[曲］名前.wav](/downloads/file-2026-12-21-4.wav)`（`]` を `］` にエスケープ、`::download` の表示名と同じ扱い） |
| `archive.zip`（`application/zip`） | 今までどおり `::download[archive.zip](/downloads/archive.zip)`。`::audio` にはならない |
| プレビュー 1440px | `::audio` 3 行が `div.d-audio.d-au-ready` の 3 プレーヤーになり、`controls` は外れて自作の部品を表示。表示名は `短い音声.wav`・`ドロップ音声.wav`・`貼り付け音声.wav`。枠 712px・余白・線・角丸・色・44px ボタン・影・バー・12px の時間は記事ページと同じ実測値 |
| プレビューの無効な行 | 外部 URL・音声でない拡張子・`/downloads/` 以外の `::audio` は 3 つとも段落のまま。`archive.zip` は `a.d-download` のまま。プレーヤー内にリンクなし |
| プレビューの再生・一時停止 | 再生で `paused=false`・一時停止アイコン・`aria-label="一時停止"`、時間とバーが進む。もう一度押すと `paused=true`・三角アイコン・`aria-label="再生"` |
| プレビューで別のプレーヤーを再生 | 1 つ目が止まり（`paused=true`・`aria-label="再生"`）、2 つ目だけが再生 |
| プレビューのバー操作 | 2 つ目のバーの 50% をクリックで `currentTime 10.17 / 20`、`--p 50%`、表示 `0:10 / 0:20`、再生は続いたまま |
| プレビューを閉じる | 再生中の音声が止まる（`paused=true`）。再度開くと新しいプレーヤーとして初期化され、途中位置 `0:07 / 0:20`・35% も表示できる |
| プレビュー 390px | 2 プレーヤーとも幅 302px（プレビュー本文幅と同じ）、`white-space: normal` の 2 行クランプ、長い名前は 2 行で切れる。プレビュー内・本文内に横スクロールなし（`preview scrollWidth 350 = clientWidth 350`、`body scrollWidth 302 = clientWidth 302`） |
| ページ例外・外部通信 | 1440px・390px とも 0 件。モック外への外部リクエスト 0 件 |

## 写真（`report/audio-player/`）

写真はすべてリポジトリ外の一時コピーで、テスト用の記事とテスト用 wav を使って撮りました。実リポジトリにはテスト用の記事・音声を残していません。

### 記事ページ 1440px

プレーヤーは 3 つ（短い名前・長い名前・短い名前）。2 つ目は `0:07 / 0:20` の途中まで再生した状態です。

![記事ページ 1440](site-audio-1440.png)

### 記事ページ 390px

同じく 3 つ。2 つ目は `0:07 / 0:20`。表示名は 2 行クランプ、横スクロールなしです。

![記事ページ 390](site-audio-390.png)

### 書く画面のエディタ 1440px

`::audio` の行に `::download` と同じ印が付いています。

![書く画面のエディタ 1440](write-editor-1440.png)

### 書く画面のプレビュー 1440px

3 つの音声プレーヤー（`::audio`）と、`::download` のままの zip、段落のままの無効な `::audio` 行。2 つ目は `0:07 / 0:20` の途中状態です。

![書く画面のプレビュー 1440](write-preview-1440.png)

### 書く画面のプレビュー 390px

2 プレーヤーともプレビュー本文幅に収まり、長い名前は 2 行でクランプされています。

![書く画面のプレビュー 390](write-preview-390.png)

## 補足

- 書く画面全体を 390px で開くと、今回触っていない既存の上部ツールバー（ボタン類）が横にはみ出します。今回追加したプレビュー本文と音声プレーヤーは 390px で横にはみ出しません（記事ページはページ全体でも `scrollWidth = innerWidth = 390`）。
- テスト用の音声は `wav` だけです（mp3 / ogg / m4a / oga / opus は判定ロジックとビルド結果で確認し、実ファイルでの再生確認はしていません）。
- 25MB を超える音声ファイルの案内文は既存のものをそのまま使っています（今回のテストでは 25MB 超の実ファイルは作っていません）。
- `../repo` には触れておらず、push もしていません。最終状態の `npm run build` は 9 ページで成功し、作業ツリーはクリーンです。
