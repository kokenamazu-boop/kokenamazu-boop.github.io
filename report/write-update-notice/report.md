ブランチ `z-prod`。**push していません。** 修正を 2 件の commit に分け、最後にこのレポートと確認用写真（`report/write-update-notice/`）を commit しました。`../repo` には触れていません。ポート 8950 も使っていません。

| コミット | 内容 |
| --- | --- |
| `f8e3e2b` | `astro.config.mjs` にビルド ID を書き出す integration を追加 |
| `029f6dd` | `public/write/index.html` に版の確認・帯・読み直しを追加 |
| （このレポートの commit） | `report/write-update-notice/report.md`、確認用写真 2 枚、`verify.json` |

変更したのは `astro.config.mjs` と `public/write/index.html`、このレポート用の `report/write-update-notice/` だけです。新しい依存は追加しておらず、`package.json` / `package-lock.json` も変えていません。Service Worker は使っていません。記事・画像・タグをリポジトリに追加・変更していません。

## 実装した内容

### 1. ビルド ID（`astro.config.mjs`）

- `node:fs` と `node:path` だけを import し、小さな integration `write-version` を `integrations` に足しました。
- `astro:build:done` で次を行います。
  - `process.env.GITHUB_SHA` の先頭 12 文字があればそれを ID にし、なければ `Date.now().toString(36)` を ID にします。
  - `dist/write/index.html` の `const WRITE_BUILD_ID = "__WRITE_BUILD_ID__";` の目印を、その ID に置き換えます。
  - `dist/write/version.json` に `{"v":"<ID>"}` を書き出します。
- 置き換えは目印の最初の 1 か所（`const WRITE_BUILD_ID` の宣言）だけです。開発中・未置換の判定に使う `WRITE_BUILD_ID === "__WRITE_BUILD_ID__"` の比較用の目印は残します。全部置換すると、ビルド後の比較が常に一致してしまい確認が動かなくなるためです。

確認結果:

- 通常の `npm run build`: `dist/write/version.json` は `{"v":"mxwxpr6w"}`、`dist/write/index.html` の宣言は `const WRITE_BUILD_ID = "mxwxpr6w";` で一致しました（最終確認時。ビルドのたびに新しい ID になります）。
- `GITHUB_SHA=abcdef1234567890 npm run build`: `version.json` は `{"v":"abcdef123456"}`、宣言は `const WRITE_BUILD_ID = "abcdef123456";` で一致し、比較用の目印も残りました。
- そのあと通常の `npm run build` をやり直し、下のテストはその最終ビルドに対して実行しました。

### 2. 書く画面（`public/write/index.html`）

- `const WRITE_BUILD_ID = "__WRITE_BUILD_ID__";` を追加しました。
- 開いた時に `fetch('/write/version.json?t=' + Date.now(), { cache: 'no-store' })` で取り直して、`v` が文字列として正しく読めた時だけ自分の ID と比べます。
- タブに戻った時（`visibilitychange` で `document.hidden` が false）は、前回の確認から 60 秒以上たっている時だけ確認します。`hidden` の時や 60 秒未満では取りに行きません。
- ID が違う時は、ヘッダーの行のすぐ下に青い帯を 1 行で出します。
  - 文: `新しい書く画面があります。`
  - ボタン: `読み直す`、`×`（`aria-label="閉じる"`）
  - 背景 `#0d4f8c`、文字は白、ボタンは白地に `#0d4f8c` の文字。`white-space: nowrap` で 1 行、高さ約 30.8px です。
  - 帯はヘッダー（sticky）の中の行の下に置いたので、本文や入力欄の上に重ならず、`main` は帯の分だけ下がります。
- `×` を押したら、その ID を `sessionStorage` に覚えて帯を隠します。同じタブでは同じ ID の帯は再確認しても再表示せず、同じタブでの再読込後も出しません。別の新しい ID なら改めて出します。
- `読み直す` を押した時:
  - 本文にアップロード中の仮の行（`](pending:...)`）がある時は読み直さず、状態表示に `アップロードが終わってから読み直してください` と出します。
  - 仮の行がない時は `flushDraft()` で今の下書きを保存してから `location.replace('/write/?v=' + 新しい ID)` で開き直します。
- `version.json` が 404・通信エラー・壊れた JSON・形が違う（配列、null、`v` が文字列でない・空文字など）時は、帯もエラーも出さず何もしません。
- `WRITE_BUILD_ID === "__WRITE_BUILD_ID__"` のままの時（`astro dev`）は確認の fetch をしません。

## 確認したこと（自動テスト 46 項目すべて成功、ページ例外 0 件）

テストはリポジトリ外（`Temp/opencode/update-notice/`）に置きました。ローカル配信は `127.0.0.1` の空きポート（最終実行は `65484`）で、終了時に停止しています。

### 通信の決まり

- `https://api.github.com/**` はすべて Playwright の `page.route` でモックしました。本物の GitHub API にはつないでおらず、トークンはダミーの `test-token` だけです。
- `version.json` も `page.route` で差し替え、リクエスト URL と `cache: 'no-store'` を記録して確認しました。
- `https://esm.sh/**` はリポジトリ外のキャッシュから返し、Google Fonts は abort しました。モック外への外部通信は 0 件です。

### 結果

| 確認 | 結果 |
| --- | --- |
| ビルド: `version.json` と埋め込み ID が一致、宣言の目印が置換済み | 成功 |
| 同じ ID: 帯が出ない。開いた時に 1 回だけ `/write/version.json?t=<数値>` を `cache: 'no-store'` で取得 | 成功 |
| 違う ID: 帯が出る。文・ボタン・色・1 行（高さ 30.8px）・× が指定どおり | 成功 |
| 1440px / 390px: 帯はヘッダー行の直下、`main`・タイトル・本文エディタの上に重ならない | 成功 |
| 1440px / 390px: 帯自身と中身が画面幅に収まり、帯の有無でページ幅が増えない | 成功 |
| `読み直す`: 下書きを保存して `/write/?v=<新しい ID>` に移動し、移動後もタイトルと書きかけの本文が残る | 成功 |
| `×`: 閉じた後、同じ ID では再確認しても再読込後も出ない | 成功 |
| `visibilitychange`: 59 秒では再確認せず、60 秒で再確認して新しい ID なら帯を出す。`hidden=true` では確認しない | 成功 |
| 404・通信エラー・壊れた JSON・形違い（数値・配列・null・空文字）: 帯もエラー表示も出ず、ページ例外 0 件 | 成功 |
| アップロード中: 画像入力から実際に仮の行が出て PUT を保留した状態で `読み直す` を押すと、移動せず状態表示に `アップロードが終わってから読み直してください` と出る | 成功 |

### 開発中（`astro dev`）

空きポート `65443`（8950 以外）で `astro dev` を起動し、`/write/index.html` を開いて確認しました。

- ページ例外 0 件、`version.json` へのリクエスト 0 件、帯は非表示、エディタは CodeMirror で動作しました。
- 配信されたスクリプトには `const WRITE_BUILD_ID = "__WRITE_BUILD_ID__";` の目印がそのまま残っていました。
- `visibilitychange` を発生させても `version.json` は取りに行きませんでした。

### 写真（`report/write-update-notice/`）

タイトルと書きかけの本文を入れた状態で、ヘッダー直下の帯と、隠れていない本文・入力欄を写しました。

1440px（`banner-1440.png`）:

![1440px の帯](banner-1440.png)

390px（`banner-390.png`）:

![390px の帯](banner-390.png)

補足: 390px では既存のヘッダー（上部のボタン列）が元々横幅より広く、帯を出さない状態でも `document.documentElement.scrollWidth` は 887 でした。帯を出しても 887 のままで、帯自身は幅 390 に収まり、はみ出しはありません（`verify.json` の `layout` に記録）。帯の写真では画面幅 390 の左端から表示しています。

`verify.json` に自動テスト 46 項目、レイアウトの実測値、開発中の確認結果をまとめています。
