# 装飾その7: サービス別の埋め込み（URLだけの行 → 専用表示）

## 目的
記事に、URL だけの行を書くと、サービスに合わせた表示になるようにする（動画の埋め込みと同じ仕組みを広げる）。
対象: Adventar / X / SoundCloud / Spotify / Bandcamp / GitHub。Gyazo は今のまま（貼ると画像に変わる）で変えない。
どれにも当てはまらない URL は、今のまま（普通のリンク。`::card` は手書きのまま）。

## 完了の条件
- 下の「サービス表」どおりに、URL だけの行が埋め込み（または自作カード）になる。
- 本文の途中に混ざった URL（文章中のリンク、`[文字](URL)`）は、変わらない。
- 書く画面のプレビュー（`marked` 拡張）でも、同じ種類の表示になる（細部の見た目はサイト側と同じでなくてよい。X はプレビューではリンクカード表示でよい）。
- 取得に失敗するもの（GitHub / Bandcamp）は、ビルドを止めず、普通のリンクカード（URL のドメイン名つき）に落ちる。
- `npm run build` が通る。作業ツリーがクリーン。

## サービス表（調査済み。変えない）
| サービス | URL の例 | 埋め込み | 高さ |
|---|---|---|---|
| Adventar | `https://adventar.org/calendars/13770` | iframe `https://adventar.org/calendars/{ID}/embed`（公式 oEmbed が返す形。`width=100%`） | 362 |
| Spotify | `https://open.spotify.com/(intl-xx/)?{track|album|playlist|episode|show|artist}/{ID}` | iframe `https://open.spotify.com/embed/{種類}/{ID}` | track / episode は 152、それ以外 352 |
| SoundCloud | `https://soundcloud.com/{ユーザー}/{曲}`（`/sets/` も） | iframe `https://w.soundcloud.com/player/?url={URL を encodeURIComponent}&color=%230d4f8c&show_comments=false` | 曲 166、`/sets/` は 300 |
| X | `https://(x|twitter).com/{ユーザー}/status/{数字}` | 公式の `<blockquote class="twitter-tweet">` ＋ `https://platform.twitter.com/widgets.js`（記事ページに X の埋め込みがある時だけ、`async` で1回だけ読む）。読めない時は、中のリンクがそのまま見える | 自動 |
| Bandcamp | `https://{名前}.bandcamp.com/(album|track)/{名前}` | ビルド時にそのページを取得し、`<meta name="bc-page-properties" content='{"item_type":"a|t","item_id":数字}'>` から ID を読む。iframe `https://bandcamp.com/EmbeddedPlayer/{album|track}={ID}/size=large/bgcol=ffffff/linkcol=0d4f8c/tracklist=false/artwork=small/transparent=true/` | album 470、track 120 |
| GitHub | `https://github.com/{ユーザー}/{リポジトリ}`（それ以降のパスがあるものは対象外） | iframe ではなく自作カード。ビルド時に `https://api.github.com/repos/{ユーザー}/{リポジトリ}`（認証なし）を取得し、`full_name` / `description` / `language` / `stargazers_count` / `forks_count` を出す。カード全体が GitHub へのリンク | 自動 |

- 動画（ニコニコ・YouTube）の実装（`src/lib/remark-deco.mjs` の動画の所）と同じ場所・同じ作りに足す。クラス名は `d-embed d-embed-{adventar|spotify|soundcloud|x|bandcamp|github}`。
- iframe には `loading="lazy"`、`title`、`referrerpolicy="strict-origin-when-cross-origin"` を付ける。幅は 100%（最大 100% で、はみ出さない）。
- 配色は選択肢B（青・紺・クリーム・ほおピンクのみ）。GitHub の自作カードは、白地・細い枠 `#b9d2ea`・角丸、リポジトリ名は `#0d4f8c`、言語の丸と★は `#6f7d92`。
- ビルド時の取得は、1ビルド中に同じ URL を2回取りに行かない（Map で使い回す）。タイムアウト 8 秒。失敗しても例外を出さない。GitHub API の失敗（403 / 404 / 通信エラー）も同じ。

## やること
1. `remark-deco.mjs` に、上の表の判定（URL だけの段落かどうか → サービス判定）と HTML 生成を足す。判定は、ホスト名の完全一致＋パス形式で行い、似たドメイン（`fakegithub.com`、`x.com.evil.test` など）は対象外にする。
2. 非同期の取得（Bandcamp / GitHub）は、remark プラグインを非同期にして行う。ビルドの失敗にならないこと。
3. `src/styles/deco.css` に `d-embed` 系のスタイルを足す（余白は他の装飾と同じ間隔）。
4. 書く画面のプレビュー用 `marked` 拡張に、同じ判定を足す。Adventar / Spotify / SoundCloud / Bandcamp は iframe（Bandcamp は ID が取れないので、プレビューでは普通のリンクカードでよい）、X と GitHub は普通のリンクカード表示。
5. 書く画面の「＋入れる」→「動画」の案内文を、「動画・音楽・SNS などの URL」に直し、対応サービスを一覧で見せる（1行ずつの小さな説明。入れた後は URL 1行を挿入するだけ）。メニューのボタン名は「動画」→「埋め込み」。
6. 書く画面の下書きの見た目（エディタ内の装飾表示）に、埋め込み行の印がある場合は、動画と同じ扱いにする。
7. 1〜2 commit。push はしない。

## やらないこと・変えない所
- Gyazo（貼ると画像になる動き）、動画（ニコニコ・YouTube）、`::card` / `::download`、他の装飾の見た目と書き方。
- 新しい依存の追加（`npm install`）はしない。
- 実際の GitHub への書き込み・本物のトークンの使用はしない。テストの外部通信は `page.route` / スタブで差し替える。ビルド時取得のテストは、`fetch` を差し替えたフィクスチャで行う（本物の Bandcamp / GitHub にはつながない）。ただし、テスト用の記事は `dist` 側か一時ファイルで作り、`src/content/posts` に残さない。
- 記事・画像・ファイル・タグを実リポジトリに書かない。ポート 8950 は使わない。`../repo` に触らない。

## 見てほしい点
- 表の6サービスと、似たドメイン・文章中のURL・`[文字](URL)` が、それぞれ期待どおり（変換される / されない）かを、テストで確認する。
- 取得失敗（タイムアウト・404・メタ情報なし）で、ビルドが通り、リンクカードに落ちること。
- 1440px と 390px の記事ページの写真（6種類を並べた記事。iframe の中身は外部通信を止めているので空でよい。枠・余白・はみ出しだけを見る）と、書く画面のプレビューの写真。
- 横スクロールが出ないこと（390px）。
