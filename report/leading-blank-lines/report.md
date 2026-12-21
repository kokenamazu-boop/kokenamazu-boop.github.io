# 本文の先頭の改行を残す 実装レポート

ブランチ `z-prod`。**push していません。** 修正を 2 回に分けて commit し（下の表）、最後にこのレポートと確認用写真（`report/leading-blank-lines/`）を commit しました。`../repo` には触れておらず、ポート 8950 も使っていません。テスト用の静的サーバーは `127.0.0.1` の OS 自動割り当てポートだけで、確認後に停止しています。

| コミット | 内容 |
| --- | --- |
| `b2e791c` | 記事ページで本文の先頭の空行を1行分の空きにする（`src/lib/leadingBlankLines.ts`、`src/pages/posts/[slug].astro`、`src/lib/remark-deco.mjs`、`src/content/posts/2026-12-08-test-page.md`） |
| `881cf64` | 書く画面で本文の先頭の空行を残す（`public/write/index.html`） |
| （このレポートの commit） | `report/leading-blank-lines/report.md`、確認用写真、`verify.json` |

変更したのは上の 4 ファイルと新しい `src/lib/leadingBlankLines.ts`、`report/leading-blank-lines/` だけです。`package.json` / `package-lock.json` は変更しておらず、依存は増やしていません。`node_modules` も変更していません。`src/content/posts/` の既存の記事は `2026-12-08-test-page.md` の空行 1 行を消しただけで、記事・画像・音声・動画・タグの追加はしていません。最終状態の `npm run build` は成功しています（10 ページ）。

## テストの決まりの遵守

- **本物の GitHub API・本物のトークンにはつないでいません。** テストでは `localStorage` の `mcw-token` にダミーの `test-token` を入れ、Playwright の `page.route` で `https://api.github.com/**` をすべてモックに差し替えました。テスト中の API 呼び出しは 19 回（GET 15・PUT 4）で、すべてモックが返しています。実リクエストは 0 件です。
- **外部通信は `page.route` で差し替えました。** 書く画面が読み込む `esm.sh` のモジュールはリポジトリ外の保存済みキャッシュから返し、Google Fonts は空の CSS で返しました。その他の外部リクエストは 0 件です。
- **テスト用の記事はテストの間だけ作り、消しました。** 先頭の空行の確認用の記事（`lb-0-text` 〜 `lb-3-code` の 15 件、`lb-blank-only`、`lb-trailing`、`lb-spaces-2`、`lb-crlf-2`）は、リポジトリ外の一時コピー（`Temp/opencode/leading-blank-lines/site`）の `src/content/posts` にだけ置き、そこでビルドして確認しました。確認後に一時コピーとスクリプト類は削除しています。実リポジトリの `src/content` や `public` にテスト用の記事・画像・音声・動画・タグは残していません。テストで使った画像は既存の `public/images/posts/2026-12-20-1.webp` です。
- 写真は Playwright（`playwright-core` + Microsoft Edge headless、リポジトリ外の一時利用）で撮りました。ページ例外はすべての確認で **0 件**です。

---

## 実装した内容

### 1. 記事ページ（`src/lib/leadingBlankLines.ts` / `src/pages/posts/[slug].astro` / `src/lib/remark-deco.mjs`）

- `src/lib/leadingBlankLines.ts` を追加しました。
  - `countLeadingBlankLines(source)`: ファイルの中身から front matter の後を取り出し、先頭にある空行の数を数えます。空行は半角の空白とタブだけの行も含みます（`/^[ \t]*$/`）。改行コードは CRLF でも数えます。本文が空行だけの時は 0 を返します（空の本文として扱う）。
  - `countLeadingBlankLinesInFile(filePath)`: ファイルを読んで数えます。`filePath` がない時や読めない時は 0 を返し、ビルドは止めません。
- `src/pages/posts/[slug].astro` で `post.filePath` の元のファイルから先頭の空行の数 `leadingBlankLines` を数え、`<Content />` の前に `<p class="d-gap" aria-hidden="true"></p>` を N 個置くようにしました。Astro が本文を `trim()` してから remark に渡すため、元のファイルから数えています。
- `src/lib/remark-deco.mjs` の `remarkBlankLines` の決まりを変えました。
  - 本文の先頭の空行は、前の段落がないので 1 行目から N 行すべてを数えます（以前は先頭の空行を数えていませんでした）。
  - 文章の途中の空行は今までどおり続けた空行の 2 行目以降だけ数え、最後の空行も今までどおり数えません。コードブロックの中と囲みの中の扱いも変えていません。
  - 先頭の空きは `root` の最初の子の前に差し込みます。

### 2. 書く画面（`public/write/index.html`）

- **公開 (`buildFile`)**: `getEditorText().trim()` を `getEditorText().trimEnd()` に変え、最後の空きだけを切り落とすようにしました。先頭の空行はそのまま残ります。空行だけの本文は今までどおり空の本文になります。
- **開き直し (`parsePost`)**:
  - 先頭の改行を外していた `.replace(/^\n+/, "")` をやめました。
  - front matter の区切りを CRLF にも対応させました（`\r?\n`）。`tags` のブロック形式も CRLF に対応させています。
  - 本文が空行だけの時は空文字列を返します（LF・CRLF とも確認）。
- **CRLF 記事を開く時の修正 (`setEditorText`)**: CRLF の本文をそのまま CodeMirror に渡すと、行数を数える時に `\r` が減るぶん選択位置が本文の長さを超えて例外になっていました。`setEditorText` で改行コードを `\n` にそろえてから渡すようにしました。これで CRLF の記事も開き直せます。
- **プレビュー (`renderLines`)**:
  - 本文の先頭（トップレベル）の空行は、1 行目から N 行すべてを `<p class="d-gap" aria-hidden="true"></p>` にします。0 行の時は何も足しません。本文が空行だけの時は空のままです。
  - 文章の途中の空行（2 行目以降）と、囲みの中の扱いは今までどおりです（先頭の空きを数えるのはトップレベルだけにしました）。
  - プレビューの `.d-gap` の高さ（`1.95em`）はそのままで、記事ページと同じ高さです。

### 3. 既存の記事の先頭の空行

作業の時に `src/content/posts/` の 3 件の先頭の空行を数え直しました。先頭に空行があったのは `2026-12-08-test-page.md` の 1 行だけで、ほかの 2 件は 0 行でした。`2026-12-08-test-page.md` の空行を 1 行だけ消しました（CRLF のまま、ほかの文字は変えていません）。

| 記事 | 変更前の先頭の空行 | 変更後 | 見た目 |
| --- | --- | --- | --- |
| `2026-12-08-test-page.md` | 1 行（CRLF） | 0 行（空行を 1 行だけ削除） | 変わらない |
| `2026-12-09-aaaaaaaaaa.md` | 0 行 | 0 行 | 変わらない |
| `2026-12-20-test.md` | 0 行 | 0 行 | 変わらない |

ほかの記事に先頭の空行はありませんでした。

---

## 確認結果（93 項目、失敗 0 件・ページ例外 0 件）

詳細な生データは `report/leading-blank-lines/verify.json` にあります。

### 先頭の空行 0・1・3 行 × 最初の中身 5 種類（記事ページとプレビュー）

先頭の空行が 0・1・3 行の時、最初の中身が「文字・見出し・画像・`:::` の囲み（メモ）・コードブロック」の 15 通りを確認しました。

| 確認項目 | 記事ページ | プレビュー |
| --- | --- | --- |
| `.d-gap` の数 | 0 行 → 0 個、1 行 → 1 個、3 行 → 3 個（15 通りすべて） | 同じ（15 通りすべて） |
| `.d-gap` の高さ | 32.171875px（1 行分） | 32.171875px（記事と同じ） |
| 最初の中身 | 文字 `P`、見出し `H2`、画像 `P`、囲み `ASIDE.d-box.d-memo`、コード `FIGURE.d-code` の順で、空きの後ろに出る | 同じ |
| 横スクロール | 1440px で出ない | — |
| 空行だけの本文 | 0 個で本文は空 | 0 個で本文は空 |
| 最後の空行 | 詰める（`.d-gap` 0 個、本文は最後の段落だけ） | 詰める |
| 空白・タブだけの先頭行 2 行 | 2 個 | 2 個 |
| CRLF の記事の先頭 2 行 | 2 個 | — |

先頭の空行 3 行・最初が文字の記事ページ（左）とプレビュー（右）の比較写真です。

![先頭の空行3行・記事ページとプレビューの比較](compare-lb-3-text-1440.png)

- 記事ページ: `article-lb-3-text-1440.png`
- プレビュー: `preview-lb-3-text-1440.png`

### 公開・開き直し・更新

| 確認項目 | 結果 |
| --- | --- |
| 新規公開で送る内容（モックの PUT が受け取った base64 を復号） | 本文の先頭に空行 3 行が残る（`---\n\n\n\n先頭に空行が3つあります。...`） |
| 新規公開の最後の空行 | 詰める（本文は `続きです。\n` で終わる） |
| 開き直した時の編集画面の本文 | 先頭の空行 3 行を含む（`\n\n\n先頭に...`） |
| 開き直して何も変えずに更新した時に送る内容 | 新規公開で送った内容と完全に同じ |
| CRLF の記事（先頭の空行 2 行）を開いて更新 | 先頭の空行 2 行のまま。2 回目の更新内容も 1 回目と同じ |
| 空行だけの本文を公開 (`buildFile`) | 本文は空（`---\n\n`） |
| 空行だけの本文を読み直し (`parsePost`) | LF・CRLF とも本文は空 |

### 下書き

| 確認項目 | 結果 |
| --- | --- |
| 下書きの保存 | `localStorage` の下書きに先頭の空行 2 行を含む本文が保存される |
| ページを読み直した時 | 編集画面の本文に先頭の空行 2 行が残る |

### 公開中の 3 件の記事の変更前後の写真（1440px / 390px）

変更前（`HEAD` の内容をリポジトリ外の一時コピーでビルド）と変更後の記事ページを、同じ条件（`reducedMotion: reduce`、画像とフォントの読み込み完了後に撮影）で撮りました。**6 枚すべて、SHA-256 が変更前と変更後で一致し、画素の差分もありませんでした**（`ImageChops.difference` の差分範囲が `None`）。

| 記事 | 幅 | 変更前 SHA-256 | 変更後 SHA-256 | 一致 |
| --- | --- | --- | --- | --- |
| `2026-12-08-test-page` | 1440px | `fdeb17c1a9d6fd952a8e501fb3ad75b1d36c73eac38c7c2d99f4aaabbf647892` | 同じ | 一致 |
| `2026-12-08-test-page` | 390px | `60070960bb4a59b18ff12684a337bd1025827ca87ef3f3c69ef5454003ff6760` | 同じ | 一致 |
| `2026-12-09-aaaaaaaaaa` | 1440px | `d97d045a3576e856c8260372e97b28b054ec299a14b5c8baa323f323c7f83db9` | 同じ | 一致 |
| `2026-12-09-aaaaaaaaaa` | 390px | `bf7fc853d7127391f281b345f0c8dee85b6200acd020b727fba0f998179b20c1` | 同じ | 一致 |
| `2026-12-20-test` | 1440px | `e020b7b2d075cf314440c19f187e4a6f58567a099ea64e82217b1f61c890894f` | 同じ | 一致 |
| `2026-12-20-test` | 390px | `4f2b6102676a809299b5d231cc0688ebc9d02d838baeb8062ab5ed2ddb09f765` | 同じ | 一致 |

写真は `report/leading-blank-lines/` に `before-<記事名>-<幅>.png` と `after-<記事名>-<幅>.png` の名前で置いています。

- `before-2026-12-08-test-page-1440.png` / `after-2026-12-08-test-page-1440.png`
- `before-2026-12-08-test-page-390.png` / `after-2026-12-08-test-page-390.png`
- `before-2026-12-09-aaaaaaaaaa-1440.png` / `after-2026-12-09-aaaaaaaaaa-1440.png`
- `before-2026-12-09-aaaaaaaaaa-390.png` / `after-2026-12-09-aaaaaaaaaa-390.png`
- `before-2026-12-20-test-1440.png` / `after-2026-12-20-test-1440.png`
- `before-2026-12-20-test-390.png` / `after-2026-12-20-test-390.png`

### その他

- 1440px・390px の記事ページ・プレビューともページ例外は 0 件でした。
- `npm run build` は最終状態で成功しました（10 ページ）。
