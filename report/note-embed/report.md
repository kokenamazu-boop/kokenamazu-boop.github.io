# 埋め込みに note を足す実装レポート

ブランチ `z-prod`。**push していません。** 修正を 1 件ずつ commit し、最後にこのレポートと確認用写真（`report/note-embed/`）を commit しました。`../repo` には触れていません。ポート 8950 も使っていません。

| コミット | 内容 |
| --- | --- |
| `0374744` | 記事ページに note の埋め込みを追加する（`src/lib/remark-deco.mjs`、`src/styles/deco.css`） |
| `04899b0` | 書く画面のプレビューと埋め込み一覧に note を追加する（`public/write/index.html`） |
| （このレポートの commit） | `report/note-embed/report.md`、`report/note-embed/` の確認用写真 4 枚 |

変更したのは上の 2 ファイル + `public/write/index.html` と `report/note-embed/` だけです。`package.json` / `package-lock.json` は変更しておらず、依存の追加はありません。`npm run build` は最終状態で成功しました（9 ページ）。

## テストの決まりの遵守

- **本物の note・GitHub API・トークンにはつないでいません。** テストでは Playwright の `page.route` ですべての外部リクエストを差し替えました。`https://note.com/**` と `https://adventar.org/**` の iframe は空の HTML を返すモック、`https://api.github.com/**` は 404 のモックです。`localStorage` のトークンはダミーの `test-token` だけです。
- 書く画面が読み込む `esm.sh` のライブラリは、事前にローカルへキャッシュし、テスト実行時は `page.route` でそのキャッシュから返しました。テスト実行中の実ネットワークへの接続は 0 件です。
- **リポジトリに実際の記事・画像・タグを残していません。** 確認用の記事 `note-test` とビルドはリポジトリ外の一時コピー（`Temp/opencode/note-embed/site-copy`、`node_modules` はジャンクション）で行い、確認後に削除しました。`src/content/posts`・`public/images`・`public/write/tags.json` は変更していません。共有された `node_modules/.astro` のキャッシュも削除し、リポジトリで `npm run build` をやり直しています。
- テスト用サーバーは `127.0.0.1` の空きポート（OS の自動割り当て）だけで、終了時に停止しました。テストスクリプトとキャッシュはリポジトリ外（`Temp/opencode/note-embed/`）にあり、commit していません。

## 直した内容

### 1. 記事ページ（`src/lib/remark-deco.mjs`）

`parseEmbedServiceUrl` に note の判定を足しました。

- ホスト名は `note.com` の完全一致だけ（`www.note.com`・`note.com.evil.test`・`fakenote.com` は対象外）。
- パスは `^/([A-Za-z0-9_]+)/n/(n[A-Za-z0-9]+)/?$`。クエリ（`?...`）が付いていてもパスだけで判定します。
- 返す値は他の iframe と同じ形: `{ service: 'note', kind: 'iframe', src: 'https://note.com/embed/notes/{記事キー}', height: 224, title: 'note', url }`。
- ほかのサービス（動画・Adventar・Spotify・SoundCloud・X・Bandcamp・GitHub）と `::card` / `::download` の処理は変更していません。

### 2. 高さの切り替え（`src/styles/deco.css`）

`.body .d-embed-note iframe` の高さを、既定 224px、`@media (max-width: 537px)` で 200px にしました。枠・余白・角丸・背景は既存の `.d-embed iframe` の指定をそのまま使っています（1px の `#d0e0ee` 枠、角丸 6px、白地、下余白 1.4em）。

**切り替え幅の実測値:** 一時コピーで実際の記事ページの `.body` の幅を測りました。

| 画面幅 | 記事本文の幅 |
| --- | --- |
| 1440px | 712px |
| 760px | 712px |
| 600px | 552px |
| 538px | 490px |
| 537px | 489px |
| 390px | 342px |

記事本文の幅は「画面幅 − 48px（左右の余白 24px ずつ）、最大 712px」でした。**本文の幅が 490px 未満になるのは画面幅 537px 以下**なので、メディアクエリの境目を `max-width: 537px` にしています。

### 3. 書く画面（`public/write/index.html`）

- プレビュー用の `parseEmbedServiceUrl` に、記事ページと同じ note の判定を足しました。
- iframe の許可リスト（`allowed = ...`）に `note` を足しました。プレビューでも記事ページと同じ `src`・幅 100%・`loading="lazy"`・`title`・`referrerpolicy` の iframe になります。
- プレビューの高さも既定 224px、`#preview .preview-body` の幅が 490px 未満になる画面幅（`@media (max-width: 577px)`）で 200px にしました。
  - プレビュー本文の実測幅: 1440px で 712px、578px で 490px、577px で 489px、390px で 302px。記事ページとは本文の左右余白の作りが違うため、同じ「本文幅 490px 未満」になる画面幅は 577px 以下になります。
  - 記事ページの 537px とプレビューの 577px は、どちらも「iframe の幅が 490px 未満なら 200px、それ以外は 224px」という同じ見た目の基準です。
- 「＋入れる」→「埋め込み」の対応サービス一覧に `note` / `記事のカード` を GitHub の前に足しました。
- 本文エディタの埋め込み行の札と URL 挿入の判定は既存の `parseEmbedServiceUrl` を共有しているため、note も自動で「埋め込み」の札になり、挿入メニューから入れられます。

## 確認結果（自動テスト 38 項目すべて成功）

### 判定（記事ページのビルド結果と書く画面のプレビューの両方）

| 入れたもの | 結果 |
| --- | --- |
| `https://note.com/info/n/ncca22dc43efb` | `d-embed d-embed-note` の iframe。src は `https://note.com/embed/notes/ncca22dc43efb`、高さ属性 224、`title="note"`、`loading="lazy"`、`referrerpolicy="strict-origin-when-cross-origin"` |
| 末尾 `/` 付き `https://note.com/info/n/ncca22dc43efb/` | 同じカードになる |
| クエリ付き `https://note.com/info/n/ncca22dc43efb?magazine_key=abcdef` | 同じカードになる |
| 文の途中 `この記事 https://note.com/info/n/ncca22dc43efb を読んだ` | 通常の段落・リンクのまま |
| `[note](https://note.com/info/n/ncca22dc43efb)` | 文字が `note` の通常のリンクのまま |
| `https://note.com/info`（ユーザーページ） | 通常のリンクのまま |
| `https://note.com/info/m/m123abc`（マガジン） | 通常のリンクのまま |
| `https://www.note.com/info/n/n123` | 通常のリンクのまま |
| `https://note.com.evil.test/info/n/n123` | 通常のリンクのまま |
| `http://note.com/info/n/n123`（https 以外） | 通常のリンクのまま |
| `https://fakenote.com/info/n/n123` | 通常のリンクのまま |
| Adventar・Spotify の埋め込み | 今までどおり（高さ 362 / 152） |

### レイアウト（記事ページとプレビュー）

| 確認項目 | 結果 |
| --- | --- |
| 記事ページ 1440px | 本文幅・iframe 幅とも 712px、iframe の高さ 224px、下余白 23.1px（1.4em）、枠は 1px の `rgb(208, 224, 238)`・角丸 6px・白地、横スクロールなし（`scrollWidth = innerWidth = 1440`） |
| 記事ページ 390px | 本文幅・iframe 幅とも 342px、iframe の高さ 200px、横スクロールなし（`scrollWidth = innerWidth = 390`） |
| 記事ページの切り替え境目 | 画面幅 538px で本文 490px・高さ 224px、537px で本文 489px・高さ 200px |
| 書く画面のプレビュー 1440px | プレビュー本文幅・iframe 幅とも 712px、高さ 224px、枠・角丸・下余白は記事ページと同じ、横スクロールなし |
| プレビューの切り替え境目 | 画面幅 578px で本文 490px・高さ 224px、577px で本文 489px・高さ 200px |
| プレビュー 390px | iframe 幅 302px（プレビュー本文幅と同じ）、高さ 200px |
| 書く画面の対応サービス一覧 | 9 サービスが 1 行ずつ表示され、`note` / `記事のカード` が `GitHub` の直前にある |
| 書く画面から note の URL を挿入 | `https://note.com/info/n/ncca22dc43efb?magazine_key=abcdef` が URL だけの 1 行として本文に入った |
| ページ例外 | 記事ページ・書く画面とも 0 件 |

## 写真（`report/note-embed/`）

iframe の中身はテスト用の空応答で、枠・余白・高さ・横スクロールの確認用です。

### 記事ページ 1440px

![記事ページ 1440](site-note-1440.png)

### 記事ページ 390px

![記事ページ 390](site-note-390.png)

### 書く画面のプレビュー 1440px

![書く画面のプレビュー 1440](write-preview-1440.png)

### 書く画面の対応サービス一覧

![書く画面の対応サービス一覧](write-services-1440.png)

## 補足

- note の `embed.js` は読み込んでおらず、postMessage の受け取りも足していません。高さは CSS の固定値（224px / 200px）で決めています。
- note のマガジン・ユーザーページ・独自ドメイン・http の URL は対象外のままです。
- 最終状態の `dist` は通常の 3 記事でビルドし直してあり、テスト用の記事は残っていません。作業ツリーはクリーンです。

## 高さの修正

commit 1件で、note の埋め込みの高さだけを直しました。push はしていません。`../repo` には触れておらず、ポート 8950 も使っていません。

### 変更内容

iframe は `box-sizing: border-box` で 1px の枠を含むため、高さ 224px / 200px では中身が 222px / 198px になり、note のカード（224px / 200px）が 2px はみ出していました。枠の分を足して 226px / 202px にしました。

- `src/styles/deco.css`: `.body .d-embed-note iframe` の高さを 224px → 226px、`@media (max-width: 537px)` を 200px → 202px に変更（コメントも更新）。
- `public/write/index.html`: `#preview .preview-body .d-embed-note iframe` の高さを 224px → 226px、`@media (max-width: 577px)` を 200px → 202px に変更。プレビュー用 `parseEmbedServiceUrl` の note の `height` を 224 → 226 に変更。
- `src/lib/remark-deco.mjs`: `parseEmbedServiceUrl` の note の `height` を 224 → 226 に変更。
- 切り替え幅（537px / 577px）、枠・余白・角丸、note の判定、他のサービスの埋め込み、書く画面の一覧は変えていません。

### 再確認の結果（自動テスト 38 項目すべて成功）

確認はリポジトリ外の一時コピー（`Temp/opencode/note-embed/site-copy`、`node_modules` はコピー）で行いました。テスト用の記事 `note-test` は一時コピー側にだけ置き、実リポジトリの `src/content/posts`・`public/images`・`public/write/tags.json` は変更していません。確認後に一時コピーを削除しています。

- 外部通信はすべて Playwright の `page.route` で差し替えました。`https://note.com/**` は空の HTML、`https://api.github.com/**` は 404、`esm.sh` はリポジトリ外のキャッシュから返しています。本物の note・GitHub API・トークンにはつないでいません（`localStorage` のトークンはダミーの `test-token`）。
- 記事ページ: 1440px で iframe の高さ属性 226・`getBoundingClientRect().height` 226、幅 712、横スクロールなし（`scrollWidth = innerWidth = 1440`）。390px で高さ 202、幅 342、横スクロールなし（`scrollWidth = innerWidth = 390`）。
- 記事ページの境目: 画面幅 538px（本文 490px）で 226px、537px（本文 489px）で 202px。
- 書く画面のプレビュー: 1440px で高さ属性 226・`getBoundingClientRect().height` 226、幅 712、横スクロールなし。390px で高さ 202、幅 302（プレビュー本文幅と同じ、プレビュー本文内の横スクロールなし）。境目は 578px（本文 490px）で 226px、577px（本文 489px）で 202px。
- 判定（前回の 38 項目）: カードになる 3 例、普通のリンクのまま 7 例、他のサービス（Adventar 362px / Spotify 152px）は従来どおり。iframe の属性・枠・角丸・余白も従来どおりで、ページ例外は 0 件。
- `npm run build` はリポジトリの最終状態で成功しました（9 ページ）。`dist` は通常の 3 記事でビルドし直してあり、テスト用の記事は残っていません。確認用の写真は前回のまま変更していません。
