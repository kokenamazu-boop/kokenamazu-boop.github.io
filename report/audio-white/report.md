# 音声プレイヤー・真っ白な背景・外部画像の後読み レポート

ブランチ `z-prod`。**push はしていません。** プレイヤー・背景・外部画像を別々の commit にして、最後にこのレポートと画面写真を commit しました。`../repo` には触れておらず、ポート 8950 も使っていません。音声ファイル・ビルド出力・テスト用のファイルはリポジトリに残していません（確認用の記事・音声・外部画像はリポジトリ外の一時コピーだけで使い、削除しました）。

| コミット | 内容 |
| --- | --- |
| `5614a86` | 音声プレイヤーの影と枠をなくし、曲名とバーを並べ直す（`src/styles/deco.css`、`public/write/index.html`） |
| `1d4cfd8` | サイトと書く画面の地の色を真っ白にそろえる（`src/layouts/BaseLayout.astro`、`src/pages/index.astro`、`src/styles/tools-shared.css`、`public/write/index.html`） |
| `f607043` | 記事の外部画像は遅れて読み込むようにする（`src/lib/remark-deco.mjs`） |
| （このレポートの commit） | `report/audio-white/` のレポート・`verify.json`・画面写真 |

最終状態の実リポジトリで `npm run build` は成功しました（11 ページ）。

## 1. 音声プレイヤー

### 変えたこと

- `src/styles/deco.css` の「音声プレーヤー」と、`public/write/index.html` のプレビュー用 `#preview .preview-body .d-audio` 以下の同じ指定を、両方とも同じ内容にしました。
- プレーヤーの枠線をなくし、地を薄い青 `#e6f0f9`、余白を `14px 18px 14px 14px` にしました。角丸 6px はそのままです。
- 再生ボタンの影をなくし、`transition: background-color .15s`、`:hover` は `#0b4377`、`:active` は `transform: none; box-shadow: none; background: #08335c` にしました。ボタンの 44px の丸と通常色 `#0d4f8c`、つまみ、バーの太さ 6px は変えていません。
- 中身をグリッドにし、曲名を 1 行目左、時間を 1 行目右、バーを 2 行目いっぱい (`grid-column: 1 / -1`) に置きました。バーの残り部分の色は `#b9d2ea` です。HTML の作り・JavaScript・`560px` 以下の 2 行クランプ・`:not(.d-au-ready)` の標準プレイヤー・`.d-center` は変えていません。

### 確認結果

| 確認項目 | 結果 |
| --- | --- |
| 320・390・1440px、短い名前と長い名前 | 3 プレーヤーとも重なり・はみ出しなし。ページの横スクロールなし（文書幅 = 画面幅 = 320 / 390 / 1440） |
| 枠・余白・角丸・色 | 地 `rgb(230, 240, 249)`、枠 `0px none`、余白 `14px 18px 14px 14px`、角丸 6px。1440px で幅 712px、390px で 342px、320px で 272px |
| 再生ボタン | 影 `none`、`transition: background-color 0.15s`、44×44px、通常色 `rgb(13, 79, 140)`、角丸 50%、白い 18px のアイコン |
| グリッド | `display: grid`、列 `minmax(0,1fr) auto`、列間 12px、行間 8px、`align-items: baseline`。バーは `display: contents`、バーは `1 / -1`・2 行目、時間は 2 列目・1 行目 |
| 再生・一時停止 | 押すと再生・時間とバーが進み、`aria-label="一時停止"`・一時停止アイコンに変わる。もう一度押すと止まり `aria-label="再生"`・三角に戻る |
| 位置の移動 | バーを 750（75%）にすると `0:15 / 0:20`、`--p: 75%` になる |
| 別のプレーヤー | 2 つ目を再生すると 1 つ目が止まる |
| 書く画面のプレビュー | 390px は幅 302px、1440px は幅 712px。背景・枠なし・余白・グリッド・ボタンの影なしが記事ページと同じ。再生も動く |
| 収まり | 390px は長い名前が 2 行（高さ 49.5px、`scrollHeight 99 > clientHeight 50`）で切れ、1440px は 1 行 (`nowrap`) |

### 写真

記事ページ 1440px（白い地に変わった最終状態。1 つ目は 0:07 の途中状態）:

![音声プレーヤー 1440](player-1440.png)

記事ページ 390px（短い名前・長い名前の 2 行クランプ）:

![音声プレーヤー 390](player-390.png)

記事ページ 320px:

![音声プレーヤー 320](player-320.png)

書く画面のプレビュー 1440px:

![書く画面のプレビュー 1440](preview-1440.png)

書く画面のプレビュー 390px:

![書く画面のプレビュー 390](preview-390.png)

## 2. 真っ白な背景

### 変えたこと

- `src/layouts/BaseLayout.astro`: `--cream` と `--card` を `#ffffff`、`.corner-load` の背景を `rgba(255, 255, 255, 0.94)` にしました（変数名はそのまま）。
- `src/pages/index.astro`: `.hero` の `#fffbf3` を `#ffffff` にしました。
- `public/write/index.html`: `--cream` と `--card` を `#ffffff` にしました。
- `src/` と `public/write/` を `fffbf3` / `fffef8` / `255, 251, 243` / `255, 254, 248`（空白なしの書き方も）で検索し、残っていた `src/styles/tools-shared.css` の `.vt-busy` の `rgba(255,254,248,.95)` を `rgba(255,255,255,.95)` にしました。
- 水色の面（`--pale`、`--soft`、`--paper`）、注意書きの色（`.vt-error`、`.vt-one`）、帯・フッター・メニューの色、枠線の色は変えていません。

### 確認結果

- トップ、記事、動画 (`/works/`)、記事一覧 (`/posts/`)、Scrapbox、検索（空の画面と `?q=音声` の結果）、404、便利ツール一覧、bpm ツール、シンセ化ツール、書く画面を、390px と 1440px で開きました。
- 全ページで地は `rgb(255, 255, 255)`、`--cream` と `--card` は `#ffffff`、古いベージュの背景色は **0 件**でした。ページ例外は 0 件です。ソースとビルド後の `dist/` を古い色で検索しても 0 件でした。
- 白いカードや入力欄（トークン欄、日付、タグ、サムネイル欄、本文エディタ、ボタン、ダイアログ、検索ボタン、404 のボタン、`.vt-busy` など）は、枠線が見えることを確認しました。ただし次の 1 か所だけは白い地で枠が見分けられません。**指示どおり勝手に直さず、ここに書きます。**

### 白い地で枠が見分けられない場所（未修正）

- **場所: トップページ `/` のヒーロー記事カルーセルのカード `.fcard`**（13 枚）。
- `src/pages/index.astro` の `.fcard` は `background: var(--card)`（`#ffffff`）と `border: 2px solid #fff` です。地がベージュだった時は白い枠が見えていましたが、地が白くなった今は背景も枠も同じ白になり、カードの外周の枠では見分けられません（中の画像や青いタイトル帯は見えます）。1440px ではトップの 0.8 倍表示のため実測の枠幅は 1.25px ですが、色は白です。
- 写真: [トップ 1440px](site-top-1440.png) / [トップ 390px](site-top-390.png)

### 補足（既存の崩れ・変えていないもの）

- `/write/` を 390px で開くと、既存の上部ツールバー（「記事を書く」〜「公開する」のボタン列）が横にはみ出し、右側が見切れます（`docScrollWidth 887`、`documentElement.clientWidth 390`）。以前のレポートにもある既存の動きで、今回の背景・プレイヤーの変更前から変わっておらず、指示どおり触っていません。書く画面の本文・プレビュー・プレーヤーには崩れはありません。
- 記事ページの長い「！」や URL の右へのはみ出しも、指示どおりそのままです。

## 3. 外部の画像の読み込みを後回しにする

### 変えたこと

- `src/lib/remark-deco.mjs` で、`http://` か `https://` で始まる画像の `img` に `loading="lazy"` と `decoding="async"` を付けるようにしました。対象は普通の画像、`|小` `|中` `|大` の大きさ指定付き画像、`:::row` の横並び画像の全部です。サイト内の画像（`/images/...` など）と書く画面のプレビューは変えていません。URL・大きさ・並び・代替文字・Gyazo の mp4 動画・本文はそのままです。

### 確認結果

| 確認項目 | 結果 |
| --- | --- |
| 普通の外部画像 | ビルド後の `img` に `loading="lazy" decoding="async"` が付いた |
| `\|中` 付きの外部画像 | `class="d-img-m"` に加えて `loading="lazy" decoding="async"` が付いた |
| `:::row` の外部画像 | 横並びの両方に `loading="lazy" decoding="async"` が付いた |
| 内部画像（通常・`:::row`） | `loading` / `decoding` は付かない（今のまま） |
| UVR の記事のビルド結果 | Gyazo の GIF 3 枚 (`gyazo.com/…/raw`) に `loading="lazy" decoding="async"`。本文の内部画像 9 枚（とアイキャッチ 1 枚）には付かない |
| 開いた直後の通信 | 1440px・390px とも、開いてから 4 秒待っても Gyazo の 3 枚への通信は **0 件** |
| スクロールした時 | 各 GIF の近くまでスクロールするとそれぞれ読み込まれ、3 枚とも表示された（表示サイズ 1440px: 712×712px、390px: 342×342px、元画像 1080×1080px） |
| 上から下までのスクロール | 80px ずつ 100ms で連続スクロール。1440px は約 34.2 秒、390px は約 24.9 秒で最後まで到達し、3 枚とも表示された |
| 読んでいる所の飛び | 連続スクロール中は、読んでいる画面内の内容が大きく飛ぶ場面はなかった（下の表） |
| GIF の再読み込み | 1440px で 3 枚を 1 回だけ実通信（40,555,174 / 31,748,031 / 35,752,369 バイト）。390px は同じブラウザのディスクキャッシュから読み込み、再ダウンロード 0 バイト。繰り返しの読み込みなし |
| テスト用の記事 | 通常・大きさ指定・横並び用の一時記事はリポジトリ外の一時コピーにだけ置き、削除済み。ビルドと確認はリポジトリ外のコピーで行った |

### スクロール中の寸法確定と下の内容のずれ

GIF は寸法指定がないため、読み込まれると下の内容が画像の高さ分だけ下へずれます。ただ、今回の連続スクロールでは、どの GIF も**まだ画面の下にある間に**寸法が確定しており、その時点で読んでいる画面内の内容は動きませんでした（大きな飛びは観測されず）。

| 幅 | GIF | 寸法確定時の scrollY | 画像の上端が画面下端より下 | 高さ |
| --- | --- | --- | --- | --- |
| 1440px | 1 枚目 | 6880 | 742px | +712px |
| 1440px | 2 枚目 | 8880 | 815px | +712px |
| 1440px | 3 枚目 | 11040 | 661px | +712px |
| 390px | 1 枚目 | 6560 | 1028px | +342px |
| 390px | 2 枚目 | 8080 | 1065px | +342px |
| 390px | 3 枚目 | 9600 | 1042px | +342px |

ページ全体の高さは、1440px で 17,247px → 19,383px（+2,136px = 3 × 712px）、390px で 17,957px → 18,983px（+1,026px = 3 × 342px）になりました。GIF より下の内容はそれぞれ 712px / 342px 下へずれますが、読んでいる所が飛ぶ場面は上記の確認では起きていません。

### 写真

読み込み後、GIF の位置までスクロールして撮ったもの（1440px の 1 枚目・390px の 1 枚目）:

![Gyazo GIF 1枚目 1440](lazy-gif1-1440.png)

![Gyazo GIF 1枚目 390](lazy-gif1-390.png)

ほかの GIF の写真: [2枚目 1440](lazy-gif2-1440.png) / [3枚目 1440](lazy-gif3-1440.png) / [2枚目 390](lazy-gif2-390.png) / [3枚目 390](lazy-gif3-390.png)

## 背景チェックの画面写真（`report/audio-white/`）

すべて地が真っ白になった最終状態です。テスト用の記事・音声は含めず、実際のサイトの内容だけで撮りました。

| ページ | 390px | 1440px |
| --- | --- | --- |
| トップ | [site-top-390.png](site-top-390.png) | [site-top-1440.png](site-top-1440.png) |
| 記事 | [site-article-390.png](site-article-390.png) | [site-article-1440.png](site-article-1440.png) |
| 動画 (`/works/`) | [site-works-390.png](site-works-390.png) | [site-works-1440.png](site-works-1440.png) |
| 記事一覧 (`/posts/`) | [site-posts-390.png](site-posts-390.png) | [site-posts-1440.png](site-posts-1440.png) |
| Scrapbox | [site-scrapbox-390.png](site-scrapbox-390.png) | [site-scrapbox-1440.png](site-scrapbox-1440.png) |
| 検索 | [site-search-390.png](site-search-390.png) | [site-search-1440.png](site-search-1440.png) |
| 検索結果 (`?q=音声`) | [site-search-results-390.png](site-search-results-390.png) | [site-search-results-1440.png](site-search-results-1440.png) |
| 404 | [site-404-390.png](site-404-390.png) | [site-404-1440.png](site-404-1440.png) |
| 便利ツール一覧 | [site-tools-390.png](site-tools-390.png) | [site-tools-1440.png](site-tools-1440.png) |
| bpm ツール | [site-bpm-390.png](site-bpm-390.png) | [site-bpm-1440.png](site-bpm-1440.png) |
| シンセ化ツール | [site-voice-390.png](site-voice-390.png) | [site-voice-1440.png](site-voice-1440.png) |
| 書く画面 | [site-write-390.png](site-write-390.png) | [site-write-1440.png](site-write-1440.png) |

## 確認の決まりごと

- 確認はリポジトリ外の一時コピーと、OS の空きポートに立てたローカルサーバーだけで行いました。ポート 8950 は使っていません。
- 本物のトークンや GitHub の API は使っていません。書く画面の確認も外部通信を止めた状態で、ページ内のプレビュー部品だけを使いました。
- 外部画像の確認では、Gyazo の GIF 以外の外部通信（フォント・動画・埋め込み）は止めました。GIF は 1440px で 1 回だけ実際に読み込み、390px はキャッシュを使ったため、同じ GIF を何度も読み込み直していません。
- `src/content/`、`public/images/posts/`、`public/downloads/`、`lab/`、過去の `report/`・`tasks/` は変更していません。音声ファイル・ビルド出力・テスト用ファイルは commit していません。
- 作業ツリーはこのレポートの commit 後にクリーンです。
