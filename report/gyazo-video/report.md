# Gyazo の動画を、再生ボタン付きの動画として出す 実装レポート

ブランチ `z-prod`。**push していません。** 修正を 2 回に分けて commit し（下の表）、最後にこのレポートと確認用写真（`report/gyazo-video/`）を commit しました。`../repo` には触れていません。ポート 8950 も使っていません（テスト用の静的サーバーは `127.0.0.1` の空きポートのみ）。

| コミット | 内容 |
| --- | --- |
| `83c51bd` | 記事ページに Gyazo の動画を再生ボタン付きで表示する（`src/lib/remark-deco.mjs`、`src/styles/deco.css`、`src/pages/posts/[slug].astro`） |
| `8db69e3` | 書く画面で Gyazo の動画を貼り付け・プレビュー・埋め込みに対応する（`public/write/index.html`） |
| （このレポートの commit） | `report/gyazo-video/report.md`、確認用写真 5 枚、`verify.json` |

変更したのは上の 4 ファイルと `report/gyazo-video/` だけです。`package.json` / `package-lock.json` は変更しておらず、新しい依存の追加はありません。記事・画像・音声・タグ・動画ファイルを実リポジトリに追加・変更していません。最終状態の `npm run build` は成功しました（10 ページ）。最後に作業ツリーをクリーンにしています。

## テストの決まりの遵守

- **本物の GitHub API・トークン・Gyazo にはつないでいません。** テストでは Playwright の `page.route` で外部リクエストを差し替えました。`https://api.github.com/**` はすべてモック（404）で、テスト中に観測された呼び出しは `public/write/tags.json?ref=main` の GET 2 回だけです。`localStorage` のトークンはダミーの `test-token` です。`esm.sh` はリポジトリ外のキャッシュから返し（ヒット 108・ミス 0）、`https://fonts.googleapis.com/` は空 CSS にしました。
- **Gyazo の動画はすべてモックです。** `https://i.gyazo.com/{id}.mp4` は `page.route` でテスト用の小さな mp4（横長 640×360、縦長 720×1280。ffmpeg でテスト中だけ生成）を返し、動画でない id には 404 を返しました。返事を返さない確認は 6 秒以上応答を止めて試しました。Gyazo の画像 raw は既存の画像ファイルをモックで返しました。
- **テスト用の記事・動画はリポジトリに残していません。** 確認用の記事 `2026-12-22-gyazo-video-test.md` とテスト用 mp4 は、リポジトリ外の一時コピー（`Temp/opencode/gyazo-verify`）にだけ置き、確認後に削除しました。実リポジトリの `src/content/posts`・`public` は追加も変更もしていません。
- **既存の埋め込み（YouTube・ニコニコ）への iframe と、書く画面で画像の行を表示する時の Gyazo 画像 raw へのアクセスは、テストでは `page.route` で遮断しました。** 本物の外部通信は 0 件です（`verify.json` の `blocked` は遮断したものの記録です）。
- 写真は Playwright（`playwright-core` + Microsoft Edge headless、リポジトリ外）で撮りました。

---

## 実装した内容

### 1. 記事ページ（`src/lib/remark-deco.mjs` / `src/styles/deco.css` / `src/pages/posts/[slug].astro`）

- `parseVideoUrl` に Gyazo を追加しました。受け付けるのは `https:`、ホストが `i.gyazo.com`、パスが `/{英数字の id}.mp4` だけです。クエリ・フラグメント付き、`png`、`gyazo.com/{id}` のページ URL は動画にしません。
- 動画の行（URL だけの段落で、前後に空行があるもの）は、今の YouTube・ニコニコと同じ条件で `buildVideoNode` に渡ります。
- Gyazo の時は `.d-video`（16:9 の iframe 枠）ではなく、`div.d-gvideo` の中に `<video src="https://i.gyazo.com/{id}.mp4" controls playsinline preload="metadata">` を出します。`autoplay`・`loop`・`muted` は付けず、音を出せ、ブラウザ標準のコントロールで全画面にもできます。JavaScript がなくても `<video controls>` のまま再生できます。
- CSS は `.d-gvideo` を flex の中央寄せにし、`video` を `display:block; width:100%; height:auto; max-width:100%; max-height:80vh; margin:0 auto; object-fit:contain` にしました。横長は本文幅いっぱい、縦長は高さを 80vh までに抑えて比率を保ち、左右の真ん中に置きます。
- 縦長の動画できちんと要素の幅も縮むよう、メタデータを読めた時に縦長なら `.d-gvideo-portrait` を付ける小さな処理を `src/pages/posts/[slug].astro` のスクリプトに足しました（`.d-gvideo-portrait video { width:auto; height:auto; }`）。JavaScript が動かない時も `object-fit: contain` で比率を保ち、そのまま再生できます（後述の no-JS 確認）。
- YouTube・ニコニコの `.d-video` 16:9 の枠と見た目は変更していません。

### 2. 書く画面の貼り付け（`public/write/index.html`）

- `parseVideoUrl` に記事側と同じ Gyazo の判定を追加しました。これで Gyazo の mp4 URL だけの行（前後に空行）に、YouTube と同じ「動画」の札が付きます。
- `https://i.gyazo.com/{id}.mp4` の貼り付け: 確かめずに、すぐ `insertBlockLines` で動画の行（URL だけの行。前後に空行）を入れます。Gyazo への通信はしません。
- `https://gyazo.com/{id}` の貼り付け:
  - まず今までと同じ `![画像](https://gyazo.com/{id}/raw)` を、同じ位置・同じカーソル位置で即座に入れます（画像の Gyazo の動きは変えていません）。
  - 裏で `document.createElement("video")` に `preload="metadata"` と `https://i.gyazo.com/{id}.mp4` を入れて `load()` し、`loadedmetadata` を 5 秒待ちます。DOM には表示しません。
  - `loadedmetadata` が来たら、その画像の行だけを `https://i.gyazo.com/{id}.mp4` の行に置き換えます。前後に空行が無ければ空行を足します（ほかの行の文字は変えません）。
  - `error` の時と 5 秒たっても分からない時は、画像の行のままにします（確認用の video は片付けます）。
  - 待っている間の編集は CodeMirror の変更を `mapPos` で追い、画像の行がそのまま（行頭から行末まで貼った画像の行と完全に一致）でなくなったら確かめるのをやめ、置き換えません。同じ行に続きを打った時・行の中を直した時・行を消した時は置き換えません。次の行に続きを打った時や、別の行にカーソルを移した時は、元の行だけを置き換え、カーソル位置とほかの行を動かしません。
  - 置き換えは `isolateHistory.of("full")` の別の変更として記録するので、置き換えの後に Ctrl+Z を押すと画像の行に戻り、本文は壊れません。
- `https://i.gyazo.com/{id}.png` などの画像 URL の貼り付けは今のままです（mp4 の確認もしません）。

### 3. 「＋入れる」の「埋め込み」

- `i.gyazo.com/{id}.mp4` はそのまま動画の行として入ります（すぐ入れます・確かめません）。
- `gyazo.com/{id}` は裏で `<video preload="metadata">` で確かめ、動画なら `https://i.gyazo.com/{id}.mp4` の行を入れます。動画でなかった時（`error`・5 秒の時間切れ）は欄を閉じず、入力欄の下の `#insert-video-msg` に「Gyazo の画像は、本文にそのまま貼ってください」と出します。
- 対応サービスの一覧に Gyazo（動画を再生）を足しました。既存の YouTube・ニコニコ・埋め込み各サービスの処理はそのままです。

### 4. 書く画面のプレビュー

- 前処理 `renderDecoPreviewMarkdown` で、Gyazo の動画の行は `<div class="d-gvideo"><video src="…" controls playsinline preload="metadata"></video></div>` を直接出します（iframe の hydration は通しません）。YouTube・ニコニコは今までどおり `.d-video` の placeholder と iframe です。
- プレビュー用 CSS に記事ページと同じ `.d-gvideo` の規則を足し、プレビューを作った後に縦長判定の `setupGyazoVideos` を呼びます。
- プレビューのサニタイズは `video` タグ・`controls`・`playsinline`・`preload`・`src` をそのまま通します。

---

## 確認結果

自動テストは **記事 22/22・書く画面 43/43・写真用の確認 23/23 すべて成功**、ページ例外は全テストで **0 件**です。詳細は `report/gyazo-video/verify.json` にあります。

### 記事ページ

| 確認項目 | 結果 |
| --- | --- |
| 記法の判定 | `https://i.gyazo.com/{英数字}.mp4` だけが動画。`https://gyazo.com/abc123`・`https://i.gyazo.com/abc123.png`・クエリ付き `…mp4?x=1` は動画にならない（`d-gvideo` は 2 つだけ） |
| HTML | `div.d-gvideo` が 2 つ。中身は `<video src="https://i.gyazo.com/…mp4" controls playsinline preload="metadata">`。`autoplay`・`loop` なし |
| メタデータ | 横長（640×360）・縦長（720×1280）とも `readyState 4`・`videoWidth/videoHeight` を取得でき、再生可能 |
| 横長 1440px | 幅 712px（本文幅と同じ）・高さ 400.5px・比率 16:9 のまま |
| 縦長 1440px | 405×720px（高さは 900px の 80% = 720px に抑えられる）・比率 9:16 のまま・本文の左右の中心（517.5〜922.5、中心 720）に配置 |
| 横長 390px | 幅 342px（本文幅）・高さ 192.375px・比率のまま |
| 縦長 390px | 342×608px（高さは 844px の 80% = 675.2px 以下）・比率のまま・本文幅に収まる |
| はみ出し | 1440px・390px とも `scrollWidth = innerWidth`（1440 / 390） |
| YouTube・ニコニコ | 2 つとも `.d-video` の 16:9 枠のまま（1440px で 712×400.5px、390px で 342×192.375px）。中身の iframe の src も今までどおり |
| JavaScript なし | 記事ページで `<video>` 2 つとも `controls`・`playsinline`・`preload="metadata"`・`readyState 4`。ページ例外 0 件 |

### 貼り付けの 5 通り

| 貼り付け | 結果 |
| --- | --- |
| ページの URL が動画（`https://gyazo.com/delayvideo`） | 直後は `![画像](https://gyazo.com/delayvideo/raw)`。`i.gyazo.com/delayvideo.mp4` を 1 回確認し、メタデータが読めたら `https://i.gyazo.com/delayvideo.mp4\n\n` に置き換え。カーソルは URL の直後。「動画」の札が付く |
| ページの URL が画像（`https://gyazo.com/img123`） | mp4 は 404。`error` の後も `![画像](https://gyazo.com/img123/raw)` のまま。確認リクエストは 1 回 |
| mp4 の URL（`https://i.gyazo.com/vidland.mp4`） | すぐ `https://i.gyazo.com/vidland.mp4\n\n` を挿入。Gyazo への確認リクエスト 0 回。「動画」の札が付く。既存の段落の後ろに貼った時も空行を挟んで動画の行になる |
| png の URL（`https://i.gyazo.com/pic123.png`） | 今までどおり `![画像](https://i.gyazo.com/pic123.png)`。確認リクエスト 0 回 |
| 返事が来ない（5 秒） | `https://gyazo.com/slow123` は 4.6 秒後・5.4 秒後とも `![画像](https://gyazo.com/slow123/raw)` のまま。確認リクエストは 1 回 |

### 確かめている間の編集（返事を 600ms 遅らせて確認）

| 操作 | 結果 |
| --- | --- |
| 同じ行に続きを打つ（`続き` を追記） | `![画像](https://gyazo.com/delayvideo/raw)続き` のまま。置き換えない |
| 行の中を直す（`画像` → `写真`） | `![写真](https://gyazo.com/delayvideo/raw)` のまま。置き換えない |
| 画像の行を消す | 消した後（`前の行\n`）のまま。置き換えない |
| 次の行に続きを打つ（改行して `続き`） | 元の画像の行だけ `https://i.gyazo.com/delayvideo.mp4\n\n続き` に置換。続きの文字は残り、カーソルは `続き` の後ろのまま |
| 別の行へカーソルを移す（位置 2 へ） | `前の行\n\nhttps://i.gyazo.com/delayvideo.mp4\n\n` に置換。前の行はそのまま、カーソルは位置 2 のまま |
| 置き換えの後で Ctrl+Z | `![画像](https://gyazo.com/vidland/raw)` に戻り、本文が壊れない |

### 「＋入れる」の「埋め込み」

| 入力 | 結果 |
| --- | --- |
| `https://i.gyazo.com/vidland.mp4` | 確認リクエスト 0 回で `https://i.gyazo.com/vidland.mp4\n\n` を挿入 |
| `https://gyazo.com/vidport` | メタデータを確認して `https://i.gyazo.com/vidport.mp4\n\n` を挿入（確認リクエスト 1 回） |
| `https://gyazo.com/img123`（画像） | 欄は閉じず、入力欄の下に「Gyazo の画像は、本文にそのまま貼ってください」を表示。本文は変わらない |

### 書く画面のプレビュー

| 確認項目 | 結果 |
| --- | --- |
| 1440px | Gyazo 動画 2 本が再生可能（`readyState 4`・`controls`・`playsinline`・`preload="metadata"`・`autoplay`/`loop` なし）。横長は 712×400.5px（本文幅）、縦長は 405×720px（80vh 以下・9:16 のまま・中央）。YouTube・ニコニコは 16:9 の `.d-video`（712×400.5px） |
| 1440px はみ出し | プレビュー内 `scrollWidth = clientWidth = 760` |
| 390px | Gyazo 動画 2 本が再生可能。横長は 302×169.875px（本文幅）、縦長は 302×536.875px（80vh 以下・9:16 のまま・中央）。YouTube・ニコニコは 16:9（302×169.875px） |
| 390px はみ出し | プレビュー内 `scrollWidth = clientWidth = 350`。プレビュー本文（302px）にもはみ出しなし |
| エディタの札 | Gyazo の mp4 2 行と YouTube の行に「動画」の札が付く（3 つとも `動画`） |
| ページ例外・外部通信 | 0 件（モック外への通信なし） |

## 写真（`report/gyazo-video/`）

写真はすべてリポジトリ外の一時コピーで、テスト用の記事とテスト用 mp4 を使って撮りました。YouTube・ニコニコの iframe は外部に接続しないテストのため、16:9 の枠だけが見えています。

### 記事ページ 1440px

横長は本文幅いっぱい、縦長は高さ 80vh 以下で左右の真ん中。下に YouTube・ニコニコの 16:9 の枠。

![記事ページ 1440](article-1440.png)

### 記事ページ 390px

本文幅 342px に収まり、縦長も比率のまま中央。横スクロールなし。

![記事ページ 390](article-390.png)

### 書く画面のプレビュー 1440px

記事ページと同じ見た目。Gyazo の横長・縦長の動画と、YouTube・ニコニコの 16:9 の枠。

![プレビュー 1440](preview-1440.png)

### 書く画面のプレビュー 390px

プレビュー本文幅 302px に収まり、縦長も比率のまま中央。横スクロールなし。（390px では書く画面の既存の上部ツールバーが横にはみ出すため、写真はプレビュー部分 `#preview` だけを撮っています。）

![プレビュー 390](preview-390.png)

### 書く画面のエディタ 1440px

Gyazo の mp4 の行と YouTube の行に、今までと同じ「動画」の札が付いています。

![エディタ 1440](write-editor-1440.png)

## 補足

- 記事ページの縦長動画の要素幅は、メタデータを読めた時に `.d-gvideo-portrait` を付けて縮めています。JavaScript が動かない時は `width:100%` の箱のままですが、`object-fit: contain` で比率を保って中央に表示され、ネイティブの `controls` で再生できます。
- テスト用の mp4 は横長 640×360・縦長 720×1280 の 2 秒のものです。音声付きで生成し、音を出せること（`muted` がないこと）も確認しました。
- テスト用の一時コピー（記事・mp4・Playwright スクリプト）は確認後に削除しました。実リポジトリには残していません。
- `../repo` には触れておらず、push もしていません。最終状態の `npm run build` は 10 ページで成功し、作業ツリーはクリーンです。
