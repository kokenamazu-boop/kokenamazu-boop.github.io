# フォントを IBM Plex Sans JP にするレポート

ブランチ `z-prod`。**push していません。** 修正を 2 件の commit に分け、最後にこのレポートと確認用写真（`report/font-plex/`）を commit しました。`../repo` には触れていません。ポート 8950 も使っていません。

| コミット | 内容 |
| --- | --- |
| `3299220` | BaseLayout で IBM Plex Sans JP を読み込む（`src/layouts/BaseLayout.astro`） |
| `e9c00b9` | 書く画面で IBM Plex Sans JP を読み込む（`public/write/index.html`） |
| （このレポートの commit） | `report/font-plex/report.md`、確認用写真 10 枚、`verify.json` |

変更したのは上の 2 ファイルと `report/font-plex/` だけです。`package.json` / `package-lock.json` は変更しておらず、フォントファイルも追加していません。`public/admin/index.html` は触っていません。`npm run build` は最終状態で成功しました（9 ページ）。

## 実装した内容

### 1. `src/layouts/BaseLayout.astro`

- `<head>` に Google Fonts の読み込みを足しました。
  - `<link rel="preconnect" href="https://fonts.googleapis.com" />`
  - `<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />`
  - `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+JP:wght@400;500;700&display=swap" />`
- `body` の `font-family` を `'IBM Plex Sans JP', 'Hiragino Kaku Gothic ProN', 'Hiragino Sans', 'Noto Sans JP', sans-serif` に変えました。
- BaseLayout を使う全ページ（トップ、記事一覧、記事ページ、動画、tech、scrapbox、404）に効きます。

### 2. `public/write/index.html`

- `<head>` に同じ 3 つの `<link>` を足しました。
- `body` の `font-family` を同じ並び（`"IBM Plex Sans JP", "Hiragino Kaku Gothic ProN", "Hiragino Sans", "Noto Sans JP", sans-serif`）に変えました。

### 3. ほかの指定

- リポジトリ全体を `font-family` で検索し、日本語の本文用フォント（ヒラギノなど）を直接指定しているのは上の 2 か所だけでした。`font-family: inherit` はそのままです。
- 等幅の指定（`ui-monospace` 系）と `ZSection.astro` の `bandFont` は変更していません。文字の大きさ・行間・太さ・色・余白・配置も変えていません。

## テストの決まりの遵守

- **本物の GitHub API・トークンにはつないでいません。** 書く画面のテストでは Playwright の `page.route` ですべての `https://api.github.com/**` をモックし、`localStorage` のトークンはダミーの `test-token` です。実際に発生した API リクエストは `GET .../contents/public/write/tags.json?ref=main` の 1 回だけで、モックが返しました（PUT は 0 回）。`esm.sh` はリポジトリ外のキャッシュ（`Temp/opencode/note-embed/esm-cache`）から返し、それ以外の外部リクエストは abort しました。
- **Google Fonts への通信は許可しました。** フォント読み込みありのテストでは `fonts.googleapis.com` / `fonts.gstatic.com` に実際につないでいます。
- **テスト用の記事・画像・タグを実リポジトリに残していません。** 確認には既存の 3 記事を使いました。書く画面の本文とタイトルはブラウザ内の下書き（`localStorage`）にだけ入れ、公開・保存の操作はしていません。テストスクリプトとログはリポジトリ外（`Temp/opencode/font-plex/`）にあり、commit していません。
- テスト用サーバーは `127.0.0.1` の OS 自動割り当てポート（最終実行では `56413`）だけで、終了時に停止しました。

## 確認結果（自動テスト 119 項目すべて成功、ページ例外 0 件）

### 1. 各画面で実際に使われているフォント

確認方法は `document.fonts.check('16px "IBM Plex Sans JP"')`、`document.fonts.load(...)` と `document.fonts` の状態、および DevTools 相当の CDP `CSS.getPlatformFontsForNode`（Rendered Fonts）です。

全ページで `document.fonts.check('16px "IBM Plex Sans JP"')` は `true`、`document.fonts.load` は 3 件の FontFace を返し、`document.fonts` に IBM Plex Sans JP の読み込み済みフェイスがありました。Rendered Fonts はすべての確認対象で `IBM Plex Sans JP`（`isCustomFont: true`）です。

| 画面 | 確認した要素（すべて IBM Plex Sans JP） | ページ例外 |
| --- | --- | --- |
| トップ `/` | `.z-card-title`、`.z-card-title-text`、`.z-tag`、`.z-col-head`、`.z-ftitle`、`.z-row-title`、メニュー `.menu-list a span` | 0 |
| 記事一覧 `/posts/` | `.page-head h2`、`.tag-chip`、`.card h3 a`、`.card .lead`、`.card .date`、`.tag` | 0 |
| 記事ページ `/posts/2026-12-08-test-page/` | `article h1`、`.meta .chip`、`.meta .date`、`.body p`、`.body h2`、`.body li`、`.related h2`、`.rcard h3 a` | 0 |
| 動画 `/works/` | `.page-head h2`、`.card h3 a`、`.card .date`、`.tag` | 0 |
| tech `/tech/` | `.page-head h2` | 0 |
| scrapbox `/scrapbox/` | `.page-head h2` | 0 |
| 404 `/404.html` | `h1` | 0 |
| 書く画面 `/write/index.html`（編集） | `.bar-title`、`.bar-in button`、`.cm-line`、`.cm-line span` | 0 |
| 書く画面（プレビュー） | `#preview .preview-title`、`.preview-body h2`、`h3`、`p`、`strong`、`li` | 0 |

`body` の計算値は全ページで `"IBM Plex Sans JP", "Hiragino Kaku Gothic ProN", "Hiragino Sans", "Noto Sans JP", sans-serif` です。

**等幅の所は変わっていません。**

- トップの `.z-date` と `.z-more` は Rendered Fonts が `MS Gothic` / `Consolas`（`IBM Plex Sans JP` ではない）のままで、`ui-monospace` 指定が効いています。
- トップの帯キャンバス（`canvas.zband-canvas`）の `data-band-font-family` は `ui-monospace, 'SFMono-Regular', Menlo, Consolas, 'Courier New', monospace`、`data-band-font-size` は PC 30 / SP 12.5 のままです。
- 書く画面プレビューのコード `#preview .preview-body pre code` は `MS Gothic`（`isCustomFont: false`）のままです。
- ソースの `ui-monospace` 指定と `ZSection.astro` の `bandFont` は diff に含まれていません。

### 2. はみ出し・折り返し・横スクロール

対象要素の内部はみ出し（`scrollWidth > clientWidth`）と画面外へのはみ出し（`getBoundingClientRect` がビューポート外）を調べました。全幅で違反 0 件です。横スクロールは `documentElement.scrollWidth = innerWidth` かつ、`window.scrollTo(9999, …)` の後の `scrollX` が 0 のままで確認しました。

| 画面・幅 | 横スクロール | 対象のはみ出し | ページ例外 |
| --- | --- | --- | --- |
| トップ 390px（メニュー開閉とも） | なし（`scrollWidth 390 = innerWidth 390`、`scrollX 0`） | カードのタイトル、ヘッダー、ボタン、メニュー、帯とも 0 | 0 |
| トップ 1280px | なし（`1280 = 1280`、`scrollX 0`） | 0 | 0 |
| トップ 1440px | なし（`1440 = 1440`、`scrollX 0`） | 0 | 0 |
| トップ 1920px | なし（`1920 = 1920`、`scrollX 0`） | 0 | 0 |
| トップ 2560px | なし（`2560 = 2560`、`scrollX 0`） | 0 | 0 |
| 記事一覧 1440px / 390px | なし（`1440 = 1440` / `390 = 390`、`scrollX 0`） | 0 | 0 |
| 記事ページ 1440px / 390px | なし（`1440 = 1440` / `390 = 390`、`scrollX 0`） | 0 | 0 |
| 動画 1440px | なし（`1440 = 1440`、`scrollX 0`） | 0 | 0 |
| 書く画面（プレビュー）1440px | なし（`1440 = 1440`、`scrollX 0`） | 0 | 0 |

- トップの帯は流れる文字を描くキャンバスが帯の幅より大きく、帯の外にはみ出した分は既存の `overflow-x: clip` で切られます。ドキュメントの横スクロールは出ず、文字のフォント（等幅）も変わっていません。
- メニューは 390 / 1280 / 1440 / 1920 / 2560px で開いて、パネル・見出し・項目・「外部 ↗」・矢印・閉じるボタンのいずれにもはみ出しはありませんでした（文字も IBM Plex Sans JP）。
- 折り返しの崩れ、はみ出しは見つかりませんでした。

### 3. Google Fonts を止めた時

`page.route` で `https://fonts.googleapis.com/**`（と `fonts.gstatic.com/**`）を abort して確認しました。

**この Windows 環境の注意点:** 現在のユーザーのフォントフォルダ（`%LOCALAPPDATA%\Microsoft\Windows\Fonts`）に `IBMPlexSansJP-*.ttf` が入っているため、Google Fonts を止めてもローカルにインストールされた IBM Plex Sans JP が表示されます（Rendered Fonts は `IBM Plex Sans JP` だが `isCustomFont: false`）。そのため、この環境では「Google Fonts を止めた時に IBM Plex Sans JP が消えて旧フォントになる」ところまでは実際には観察できません。また、ローカルフォントがあるため `document.fonts.check('16px "IBM Plex Sans JP"')` は止めた時も `true` になります。

代わりに、次の 2 つを確認しました。

1. **Google Fonts を止めた実際の状態**
   - トップ（1440 / 390）、記事一覧、記事ページ、動画、書く画面（1440、プレビュー）のすべてで、Google Fonts へのリクエストは 1 件 abort され、`document.fonts` の IBM Plex Sans JP フェイスは 0 件、`document.fonts.load` の結果も 0 件でした（Web フォントは読み込まれていません）。
   - レイアウトは崩れず、横スクロールなし、対象のはみ出し 0 件、ページ例外 0 件でした。
2. **旧フォントの並び（ヒラギノ → Noto Sans JP → sans-serif）に戻した時**
   - テスト用に `font-family: "Hiragino Kaku Gothic ProN", "Hiragino Sans", "Noto Sans JP", sans-serif` を上書きして確認しました。
   - すべての画面で Rendered Fonts が `Noto Sans JP`（`isCustomFont: false`、IBM Plex Sans JP ではない）になりました。
   - トップ（1440 / 390）、記事一覧、記事ページ、動画、書く画面（プレビュー）のすべてで、横スクロールなし、対象のはみ出し 0 件、ページ例外 0 件でした。

CSS の `font-family` は `IBM Plex Sans JP` の後ろに従来の並び（`Hiragino Kaku Gothic ProN` → `Hiragino Sans` → `Noto Sans JP` → `sans-serif`）をそのまま残しているので、IBM Plex Sans JP が読み込めない端末では従来のフォントに戻ります。

### 4. 書く画面（`api.github.com` はモック）

- `page.route` ですべての `https://api.github.com/**` をモックし、`localStorage` のトークンは `test-token` にしました。実リクエストはモックへの `GET .../contents/public/write/tags.json?ref=main` の 1 回だけで、PUT はありません。モック外への外部リクエストは 0 件です（`esm.sh` はリポジトリ外キャッシュ、Google Fonts は許可）。
- 編集画面のヘッダー・ボタン・本文エディタ（`.cm-line`）は IBM Plex Sans JP で表示されました（インラインコードの等幅部分は Consolas のまま）。
- タイトルと本文を入れてプレビューを開いた状態（1440px）で、プレビューのタイトル・見出し・本文・太字・箇条書きは IBM Plex Sans JP、コードブロックは MS Gothic（等幅）のままです。横スクロールなし、はみ出しなし、ページ例外 0 件でした。

## 写真（`report/font-plex/`）

### トップ 1280px（最初の画面）

![トップ 1280](top-1280.png)

### トップ 1920px（最初の画面）

![トップ 1920](top-1920.png)

### トップ 2560px（最初の画面）

![トップ 2560](top-2560.png)

### 記事ページ 1440px

![記事ページ 1440](article-1440.png)

### 記事ページ 390px

![記事ページ 390](article-390.png)

### 記事一覧 1440px

![記事一覧 1440](posts-1440.png)

### 記事一覧 390px

![記事一覧 390](posts-390.png)

### 書く画面 1440px（プレビューを開いた状態）

![書く画面プレビュー 1440](write-preview-1440.png)

### トップのメニュー 1440px / 390px

![トップメニュー 1440](top-menu-1440.png)

![トップメニュー 390](top-menu-390.png)

## 補足

- テストの詳細な生データは `report/font-plex/verify.json` にあります（119 項目すべて `pass: true`）。
- 外部のサムネイル画像（ニコニコ動画・Scrapbox の画像）はテスト中に abort したため、写真によっては既存のプレースホルダー表示になっています。フォント・レイアウトの確認には影響ありません。
- `dist` は変更後のソースで `npm run build` し直した状態です（`dist` は gitignore 対象で commit していません）。
