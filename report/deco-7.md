# 記事の装飾 その7（サービス別の埋め込み）実装レポート

ブランチ `z-prod`。**push していません。** 修正 1・2 を 1 件ずつ commit し、最後にこのレポートと確認用写真（`report/deco-7/`）を commit しました。`../repo` には触れていません。ポート 8950 も使っていません。テスト用の静的サーバーはすべてテスト終了時に停止しています。

| コミット | 内容 |
| --- | --- |
| `3f19abd` | 修正1: サイトの記事ページにサービス別の埋め込みを追加する |
| `5bdd238` | 修正2: 書く画面のプレビューと埋め込みメニュー・下書き表示を追加する |
| （このレポートの commit） | `report/deco-7.md`、`report/deco-7/` の確認用写真 |

変更したのは `src/lib/remark-deco.mjs`、`src/styles/deco.css`、`public/write/index.html`、`report/deco-7.md`、`report/deco-7/` です。`src/pages/posts/[slug].astro` は `deco.css` がすでに読み込まれているため変更していません。依存は増やしておらず、`package.json` / `package-lock.json` も変更していません。`npm run build` は最終状態で成功しています（9 ページ）。

## テストの決まりの遵守

- **本物の GitHub API にはつないでいません。** ビルド時取得のテストは、一時コピーの中で `fetch` を差し替えたフィクスチャ（Node の preload スクリプト）を使いました。`https://api.github.com/repos/octo/...` と `https://demo.bandcamp.com/...` など試験用の URL だけをモックし、モック外の `fetch` は例外にしました。実際の GitHub / Bandcamp へのリクエストは 0 件です。認証ヘッダーも付けておらず、トークンも使っていません。
- **書く画面のプレビューテストでも、本物の GitHub API にはつないでいません。** `https://api.github.com/**` はすべて Playwright の `page.route` で 404 を返し、実際の呼び出しは 0 件でした。埋め込み iframe 先（Adventar / Spotify / SoundCloud / Bandcamp）と `platform.twitter.com/widgets.js` はすべて `page.route` で遮断・空応答にし、外部へは接続していません（`esm.sh` のエディタ・プレビュー用ライブラリだけは読み込みました）。
- **リポジトリに記事・画像・ファイルを足していません。** 試験用の記事（`deco7-test` / `deco7-nox` / `deco7-showcase`）と `fetch` スタブはリポジトリ外の一時コピー（`Temp/opencode/deco7-build`、`node_modules` はリポジトリへのジャンクション）の中だけで作り、確認後に削除しました。`src/content/posts`、`public/images/posts`、`public/downloads` にテスト用のものは残していません。一時コピーのビルドで共有された `node_modules/.astro` のキャッシュも削除し、リポジトリで `npm run build` を実行し直しています。
- テスト用サーバーは `127.0.0.1` の空きポート（自動割り当て）だけで、終了時に停止しました。ポート 8950 は使っていません。`../repo` には触れていません。push はしていません。

---

## 修正1: サイトの記事ページ（サービス別の埋め込み）

### 直した内容

- **`src/lib/remark-deco.mjs`**:
  - 動画と同じ段落判定（1 段落が URL だけの 1 リンク、または空白を含まない URL の文字だけ）を `standaloneUrlFromParagraph` にまとめ、動画の判定のあとにサービス判定 `parseEmbedServiceUrl` を足しました。`remarkDeco` の変換関数を `async` にし、Bandcamp / GitHub の取得を `await` します。
  - **ホスト名は完全一致＋パス形式で判定**します（`fakegithub.com`、`x.com.evil.test`、`github.com.evil.test`、`foo.bandcamp.com.evil.test` などは対象外）。`https:` のみです。
  - **Adventar**: `https://adventar.org/calendars/{数字}` → `iframe src="https://adventar.org/calendars/{ID}/embed"`、高さ 362。
  - **Spotify**: `https://open.spotify.com/(intl-xx/)?{track|album|playlist|episode|show|artist}/{ID}` → `iframe src="https://open.spotify.com/embed/{種類}/{ID}"`。`track` / `episode` は高さ 152、それ以外は 352。
  - **SoundCloud**: `https://soundcloud.com/{ユーザー}/{曲}` と `/{ユーザー}/sets/{セット}` → `iframe src="https://w.soundcloud.com/player/?url={URL を encodeURIComponent}&color=%230d4f8c&show_comments=false"`。曲は 166、`/sets/` は 300。
  - **X**: `https://(x|twitter).com/{ユーザー}/status/{数字}` → `<div class="d-embed d-embed-x"><blockquote class="twitter-tweet"><a href="URL">URL</a></blockquote></div>`。記事に X の埋め込みがあるときだけ、ツリーの最後に `<script src="https://platform.twitter.com/widgets.js" async charset="utf-8"></script>` を 1 回だけ足します（X の埋め込みが複数あっても 1 回、X のない記事には足しません）。
  - **Bandcamp**: `https://{名前}.bandcamp.com/(album|track)/{名前}`。ビルド時にそのページを取得し、`<meta name="bc-page-properties" content='{"item_type":"a|t","item_id":数字}'>` から ID を読みます（属性順・引用符・`&quot;` のエスケープにも対応）。`item_type` が `a` なら album（高さ 470）、`t` なら track（高さ 120）で、`iframe src="https://bandcamp.com/EmbeddedPlayer/{album|track}={ID}/size=large/bgcol=ffffff/linkcol=0d4f8c/tracklist=false/artwork=small/transparent=true/"`。
  - **GitHub**: `https://github.com/{ユーザー}/{リポジトリ}`（パスが 2 段だけ。それ以降のパスがあるものは対象外）→ ビルド時に `https://api.github.com/repos/{ユーザー}/{リポジトリ}` を認証なしで取得し、`full_name` / `description` / `language` / `stargazers_count` / `forks_count` を自作カード（カード全体が GitHub への `<a class="d-embed d-embed-github" target="_blank" rel="noopener">`）に出します。
  - **iframe の共通属性**: `width="100%"`、`height="{高さ}"`、`loading="lazy"`、`title`、`referrerpolicy="strict-origin-when-cross-origin"`。クラスは外側が `d-embed d-embed-{adventar|spotify|soundcloud|x|bandcamp|github}` です。
  - **取得の使い回し・タイムアウト・失敗時のフォールバック**: モジュール内の `Map`（`embedFetchCache`）で 1 ビルド中の同じ URL の取得を 1 回にまとめます（失敗も含めて使い回す）。タイムアウトは 8 秒（`AbortController` と `Promise.race`）。`fetch` の例外・HTTP 失敗（403 / 404 / 500 など）・JSON 不正・メタ情報なし・タイムアウトはすべて例外にせず `null` を返し、Bandcamp / GitHub は **通常のリンクカード（`a.d-card`、タイトルに URL、下にドメイン名）** に落とします。
- **`src/styles/deco.css`**:
  - `.d-embed` は幅 100%・`max-width: 100%`・下余白 1.4em（他の装飾と同じ間隔）。iframe は `display: block; width: 100%; max-width: 100%`、細い青系の枠 `#d0e0ee`・角丸 6px・白地で、はみ出しません。
  - X の `blockquote.twitter-tweet` は下余白の二重取りを避け、長い URL がはみ出さないよう `overflow-wrap: anywhere` で折り返します。
  - GitHub カードは白地、枠 `#b9d2ea`、角丸 6px、リポジトリ名 `#0d4f8c`、言語の丸と★・Fork は `#6f7d92`、説明文は `#102438` です。

### サービス別の結果（一時コピーでのビルド、fetch スタブ使用）

| サービス | 入れた URL | 出た HTML の埋め込み先・カード |
| --- | --- | --- |
| Adventar | `https://adventar.org/calendars/13770` | `<div class="d-embed d-embed-adventar"><iframe src="https://adventar.org/calendars/13770/embed" width="100%" height="362" loading="lazy" title="Adventar" referrerpolicy="strict-origin-when-cross-origin">` |
| Spotify（track） | `https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT` | `https://open.spotify.com/embed/track/4cOdK2wGLETKBW3PvgPWqT`、高さ 152 |
| Spotify（intl-ja の album） | `https://open.spotify.com/intl-ja/album/1ATL5GLyefJaxhQzSPVrLX` | `https://open.spotify.com/embed/album/1ATL5GLyefJaxhQzSPVrLX`、高さ 352 |
| SoundCloud（曲） | `https://soundcloud.com/forss/flickermood` | `https://w.soundcloud.com/player/?url=https%3A%2F%2Fsoundcloud.com%2Fforss%2Fflickermood&color=%230d4f8c&show_comments=false`、高さ 166 |
| SoundCloud（sets） | `https://soundcloud.com/forss/sets/soulhack` | `https://w.soundcloud.com/player/?url=https%3A%2F%2Fsoundcloud.com%2Fforss%2Fsets%2Fsoulhack&color=%230d4f8c&show_comments=false`、高さ 300 |
| X | `https://x.com/namazun_2525/status/1234567890123456789`、`https://twitter.com/namazun_2525/status/9876543210` | `blockquote.twitter-tweet` 内に同じ URL への `<a href>`。`widgets.js` は `async` で 1 回だけ。X のない記事には 0 個 |
| Bandcamp（album） | `https://demo.bandcamp.com/album/test-album`（メタ `item_type:"a", item_id:111`） | `https://bandcamp.com/EmbeddedPlayer/album=111/size=large/bgcol=ffffff/linkcol=0d4f8c/tracklist=false/artwork=small/transparent=true/`、高さ 470 |
| Bandcamp（track） | `https://demo.bandcamp.com/track/test-song`（メタ `item_type:"t", item_id:222`） | `https://bandcamp.com/EmbeddedPlayer/track=222/size=large/bgcol=ffffff/linkcol=0d4f8c/tracklist=false/artwork=small/transparent=true/`、高さ 120 |
| GitHub | `https://github.com/octo/demo` | `<a class="d-embed d-embed-github" href="https://github.com/octo/demo" target="_blank" rel="noopener">` に `octo/demo` / 説明 / `TypeScript` / `★ 1234` / `Fork 56` |

### 取得失敗・対象外・本文中の URL の確認

| 入れたもの | 結果 |
| --- | --- |
| `https://github.com/octo/missing`（API 404） | 通常の `a.d-card`（`href` は元の URL、下に `github.com`）。ビルドは通った |
| `https://github.com/octo/forbidden`（API 403） | 同じく `a.d-card`（`github.com`） |
| `https://github.com/octo/neterr`（通信エラー） | 同じく `a.d-card`（`github.com`） |
| `https://github.com/octo/slow`（応答しない） | 8 秒のタイムアウト後に `a.d-card`（`github.com`）。ビルドは止まらない |
| Bandcamp の HTTP 500、メタ情報なし（`nometa`）、不正なメタ（`badmeta`） | 通常の `a.d-card`（それぞれのドメイン名）。ビルドは通った |
| 同じ URL を同じ記事に 2 回、別の記事にもう 1 回 | `fetch` ログで取得は 1 URL につき 1 回だけ（`demo.bandcamp.com/album/test-album` 1 回、`api.github.com/repos/octo/demo` 1 回） |
| `fakegithub.com/octo/demo`、`github.com.evil.test/...`、`github.com/octo/demo/tree/main`、`github.com/octo`、`x.com.evil.test/user/status/12345`、`twitter.com/.../status/abc`、`fake-adventar.org/...`、`open.spotify.com.evil/track/x`、`soundcloud.com.evil/a/b`、`foo.bandcamp.com.evil.test/album/x`、余分なパス付き SoundCloud / Spotify | 変換されず、通常の段落・リンクのまま |
| 文章中に混ざった URL（`これは https://youtu.be/... の動画です。`、`文章中に https://adventar.org/... があります。` など） | 通常のリンクのまま。動画にも埋め込みにもならない |
| `[リンク](https://open.spotify.com/track/...)`、`[Adventar](https://adventar.org/calendars/13770)` | 通常の `<a href>` のまま |

---

## 修正2: 書く画面（プレビュー・挿入メニュー・本文エディタ）

### 直した内容

- **プレビュー（`public/write/index.html` の `marked` 拡張）**:
  - `parseEmbedServiceUrl` を追加し、`renderDecoPreviewMarkdown` の行単位の前処理で、動画と同じく「前後が空行の URL だけの行」をサービス別に表示するようにしました。
  - Adventar / Spotify / SoundCloud は、記事ページと同じ `src`・高さ・属性（`width="100%"`、`loading="lazy"`、`title`、`referrerpolicy="strict-origin-when-cross-origin"`）の iframe を、動画と同じ「一時的な div を置いてサニタイズ後に許可リストと照合して iframe に戻す」仕組みで出します（本文に直接書いた `<iframe>` は従来どおりすべて取り除きます）。
  - X / Bandcamp / GitHub は通常のリンクカード（`a.d-card`、タイトルは URL、下にドメイン名）にしました。`::card` などの既存の記法は変えていません。
  - `#preview .preview-body` に `.d-embed` と iframe のスタイル（幅 100%・下余白 1.4em・枠・角丸）を写しました。
- **「＋入れる」→「埋め込み」**:
  - メニューのボタン名を「動画」から「**埋め込み**」に変えました（メニュー項目は 埋め込み / ダウンロード / リンクカード / 表 / 画像の横並び）。
  - 入力欄の上に案内文「**動画・音楽・SNS などの URL**」を出し、対応サービスを 1 行ずつの小さな説明で一覧表示しました（YouTube / ニコニコ動画 / Adventar / Spotify / SoundCloud / X / Bandcamp / GitHub）。
  - 入力された URL は動画（ニコニコ・YouTube）に加えて 6 サービスも受け付け、これまでどおり URL だけの 1 行（前後に空行）を挿入します。対応していない URL（`https://example.com/foo`）は「対応している動画・音楽・SNS などの URL を入れてください」と出して断ります。
- **本文エディタ（CodeMirror 6）の装飾**:
  - 動画と同じ判定で、埋め込み行（前後が空行・先頭/末尾・コンテナ境界）の横に動画と同じ見た目の札（`.cm-md-video-tag`）を付けました。動画は「動画」、6 サービスの URL は「埋め込み」と表示します。

### プレビュー・メニュー・エディタの確認結果（自動テスト 32 項目すべて成功）

| 確認項目 | 結果 |
| --- | --- |
| プレビューで Adventar / Spotify（track 152・album 352）/ SoundCloud（曲 166・sets 300）が iframe になる | 通った。`src`・高さ・属性とも記事ページと同じ |
| プレビューで X（x.com / twitter.com）/ Bandcamp / GitHub が通常のリンクカードになる | 通った。`a.d-card` に URL とドメイン名（`x.com` / `twitter.com` / `demo.bandcamp.com` / `github.com`） |
| プレビューで似たドメイン・余分なパス・本文中の URL・`[文字](URL)` が変わらない | 通った。通常のリンクのまま |
| プレビューに直接書いた `<iframe>` と `<script>` が残らない | 通った。iframe は生成された 5 個（Adventar 1・Spotify 2・SoundCloud 2）だけ、script 0 個、`window.__xss` は undefined |
| プレビューの横はみ出しがない（1440px） | 通った。`scrollWidth = innerWidth = 1440`、本文 712px |
| エディタで埋め込み行に「埋め込み」の札、動画行に「動画」の札が出る | 通った。埋め込み 9 行に `.cm-md-video-tag`（「埋め込み」）、動画追加後に「動画」も表示 |
| 「＋入れる」のボタン名が「埋め込み」になる | 通った。項目は 埋め込み / ダウンロード / リンクカード / 表 / 画像の横並び |
| 案内文「動画・音楽・SNS などの URL」と対応サービスの一覧が出る | 通った。8 サービスが 1 行ずつ表示された |
| 関係のない URL を断る | 通った。`https://example.com/foo` でメッセージが出て、メニューは開いたまま・本文は変わらない |
| 対応 URL を入れると URL 1 行だけが前後の空行付きで入る | 通った。Bandcamp の URL で `カーソル行\n\nhttps://demo.bandcamp.com/album/test-album\n\n下の行` |
| 書く画面のテスト中のページ例外 | 0 件 |
| 書く画面のテスト中の API 呼び出し | 0 件（`api.github.com` はすべて 404 モック） |

---

## 写真（報告用）

サイトの記事ページ（6 サービスを並べた試験用の記事。iframe の中身は外部通信を止めて空です）:

PC 1440:

![サイトの記事ページ 1440](deco-7/site-embeds-1440.png)

スマホ 390:

![サイトの記事ページ 390](deco-7/site-embeds-390.png)

書く画面のプレビュー（PC 1440）:

![書く画面のプレビュー 1440](deco-7/write-preview-1440.png)

### 写真の確認値

| 確認項目 | 結果 |
| --- | --- |
| 1440px の記事ページで 6 サービスのクラスがそれぞれ 1 つずつ出る | 通った（`d-embed-adventar` / `d-embed-spotify` / `d-embed-soundcloud` / `d-embed-x` / `d-embed-bandcamp` / `d-embed-github`） |
| 1440px で横スクロールがない・埋め込みが本文からはみ出さない | 通った。`scrollWidth = innerWidth = 1440`、埋め込みのはみ出し 0 |
| iframe の高さと余白が表どおり | 通った。Adventar 362 / Spotify 152 / SoundCloud 166 / Bandcamp 470、下余白はすべて 23.1px（1.4em）。iframe の幅は本文と同じ 712px |
| GitHub カードの色・リンク | 通った。背景 `rgb(255, 255, 255)`、枠 `rgb(185, 210, 234)`、リポジトリ名 `rgb(13, 79, 140)`、言語の丸・★ `rgb(111, 125, 146)`、カード全体が `https://github.com/octo/demo` へのリンク |
| X の埋め込みとウィジェット | 通った。`blockquote.twitter-tweet` 内のリンクが表示され、`widgets.js` は `async` で 1 回 |
| 390px で横スクロールがない・埋め込みがはみ出さない | 通った。`scrollWidth = innerWidth = 390`、本文幅 342px、iframe 幅 342px、カード幅 342px、はみ出し 0 |
| 390px で X の長い URL が折り返される | 通った（`overflow-wrap: anywhere`。写真でも 2 行に折り返し） |

## 気づいた点・補足

- サイトの SoundCloud iframe は HTML の属性値として `&` が `&#x26;` にシリアライズされますが、DOM の `src` 属性値・実際の遷移先は `&color=%230d4f8c&show_comments=false` です。
- ビルド時の取得テストで、`fetch` が返さない場合でも 8 秒で打ち切られ、ビルド全体は成功してリンクカードに落ちることを確認しました（タイムアウトを含む一時ビルドは約 12 秒、通常は約 1 秒）。
- 一時コピーでのビルドは、Astro の content キャッシュ（`node_modules/.astro`）がリポジトリの `node_modules` 経由で共有されるため、テスト後にキャッシュを消してリポジトリで `npm run build` をやり直しています。最終状態の `dist/posts` は通常の 3 記事だけです。
