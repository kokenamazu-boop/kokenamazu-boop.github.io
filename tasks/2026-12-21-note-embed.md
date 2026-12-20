# 埋め込みに note を足す(URLだけの行 → note のカード)

## 目的
記事に note の記事の URL を1行だけで書いた時に、note の公式の埋め込みカードが出るようにする。
今の埋め込み(装飾その7。`tasks/2026-12-21-deco-7-embeds.md`)の Adventar / Spotify / SoundCloud と同じ作り(iframe)に1種類足すだけ。

## 完了の条件
- `https://note.com/{ユーザー名}/n/{記事キー}` だけの行が、記事ページでも書く画面のプレビューでも note のカード(iframe)になる。
- 文の途中の URL、`[文字](URL)`、note の記事以外の URL(マガジン `/m/`、ユーザーページ、独自ドメイン)は、今のまま普通のリンク。
- カードの下に大きな空きが出ず、カードが切れない(高さは下の「調査済みの事実」どおり)。
- 書く画面の「埋め込み」の対応サービス一覧に note が出る。
- 他のサービスの埋め込みの見た目と動きは変わらない。
- `npm run build` が通る。作業ツリーがクリーン。

## 調査済みの事実(Claude が本物の note で確認済み。変えない)
- 埋め込み先: `https://note.com/embed/notes/{記事キー}`。応答ヘッダーは `X-Frame-Options: ALLOWALL`(他サイトの iframe に入れてよい)。
  - 例: `https://note.com/info/n/ncca22dc43efb` → `https://note.com/embed/notes/ncca22dc43efb`
- 記事キーの形は `n` + 英数字(例 `ncca22dc43efb`)。
- カード(iframe の中身)の高さ: iframe の幅が 480px 以下で 200px、500px 以上で 224px(その間で note 側の表示が切り替わる)。タイトルは2行までで、高さは変わらなかった。
- note の `scripts/embed.js` は高さを postMessage で知らせる作りだが、試した範囲では知らせが来なかった。なので、**高さは固定で決める**(postMessage には頼らない)。

## やること
1. `src/lib/remark-deco.mjs` の `parseEmbedServiceUrl` に note を足す。
   - ホスト名は `note.com` の完全一致だけ(`www.note.com`、`note.com.evil.test`、`fakenote.com` は対象外)。
   - パスは `^/([A-Za-z0-9_]+)/n/(n[A-Za-z0-9]+)/?$`。クエリ(`?...`)が付いていても判定はパスで行う。
   - 返す形は他の iframe と同じ: `{ service: 'note', kind: 'iframe', src: 'https://note.com/embed/notes/{記事キー}', height: 224, title: 'note', url }`。
2. 高さの切り替え: `src/styles/deco.css` に `.d-embed-note iframe` 用の指定を足す。記事本文の幅が 490px 未満になる画面幅では高さ 200px、それ以外は 224px。
   - 切り替える画面幅は、実際の記事ページの本文の幅を測って決める。測った数字をレポートに書く。
   - 枠・余白・角丸は、他の `d-embed` と同じにする。
3. 書く画面 `public/write/index.html`:
   - プレビュー用の判定(3640 行あたり)に同じ判定を足す。
   - iframe の許可リスト(3981 行あたり、`allowed = service === "adventar" || ...`)に `note` を足す。
   - プレビューの高さの切り替えも、記事ページと同じ見た目にする。
   - 対応サービス一覧(1793 行あたり)に `note` / `記事のカード` を足す。並びは GitHub の前。
4. 1〜2 commit。push はしない。

## やらないこと・変えない所
- サイトの記事を note に送る共有ボタンは作らない。
- note のマガジン・ユーザーページ・独自ドメインの note は対象にしない(普通のリンクのまま)。
- 他のサービス(動画・Adventar・Spotify・SoundCloud・X・Bandcamp・GitHub・Gyazo)、`::card` / `::download`、他の装飾の見た目と書き方は変えない。
- note の `embed.js` は読み込まない。postMessage の受け取りも足さない。
- 新しい依存の追加(`npm install`)はしない。
- テストでは本物の note・GitHub API につながない(`page.route` で差し替える。iframe の中身は空でよい)。本物のトークンは使わない。
- 記事・画像・タグを実リポジトリに書かない。テスト用の記事は一時ファイルか `dist` 側で作り、`src/content/posts` に残さない。ポート 8950 は使わない。`../repo` に触らない。

## 見てほしい点
- 判定のテスト: 次がそれぞれ期待どおりになること。
  - カードになる: `https://note.com/info/n/ncca22dc43efb`、末尾 `/` 付き、`?magazine_key=...` 付き。
  - 普通のリンクのまま: 文の途中の note URL、`[文字](note の URL)`、`https://note.com/info`、`https://note.com/info/m/m123abc`、`https://www.note.com/info/n/n123`、`https://note.com.evil.test/info/n/n123`、`http://note.com/info/n/n123`(https 以外)。
- 1440px と 390px の記事ページの写真。iframe の枠・余白・高さ(224 / 200)・横スクロールが出ないこと。iframe の中身は空でよい。
- 書く画面のプレビューの写真と、対応サービス一覧の写真。
- レポートと写真は `report/note-embed/` に置く。最後に作業ツリーをクリーンにする。
