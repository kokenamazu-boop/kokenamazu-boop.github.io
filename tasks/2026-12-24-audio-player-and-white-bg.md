# 音声プレイヤーの見た目の変更と、ページの背景を真っ白にする

## 目的
- 記事の音声プレイヤーから影と枠をなくし、すっきりさせる。
- サイト全体の薄いベージュの背景を真っ白にして、青と白の色をそろえる。

見本: `tasks/ref/audio-white/`(各写真の上半分「見本」が目標、下半分「いま」が変更前。`player-on-white.png` が背景も白にした完成形)

## 完了の条件
- プレイヤーが見本と同じ見た目になり、再生・一時停止・位置の移動が前と同じに動く。
- 公開ページと書く画面(`/write/`)に、ベージュの面が残っていない。
- 書く画面のプレビューと、公開した記事のプレイヤーが同じ見た目になる。
- `npm run build` が成功する。

## やること

### 1. 音声プレイヤー
- 対象: `src/styles/deco.css` の「音声プレーヤー」の部分と、`public/write/index.html` の `#preview .preview-body .d-audio` 以下(同じ指定の写し)。両方を同じ見た目にする。
- 現状→直し方(理由: 線と影を減らし、曲名とバーを目立たせる):
  ```css
  .d-audio    { border: 0; background: #e6f0f9; padding: 14px 18px 14px 14px; }
  .d-au-play  { box-shadow: none; transition: background-color .15s; }
  .d-au-play:hover  { background: #0b4377; }
  .d-au-play:active { transform: none; box-shadow: none; background: #08335c; }
  .d-au-main  { display: grid; grid-template-columns: minmax(0,1fr) auto; column-gap: 12px; row-gap: 8px; align-items: baseline; }
  .d-au-bar   { display: contents; }
  .d-au-name  { grid-column: 1; grid-row: 1; }
  .d-au-time  { grid-column: 2; grid-row: 1; }
  .d-au-seek  { grid-column: 1 / -1; grid-row: 2; width: 100%; min-width: 0; }  /* 残りのバーの色 #d0e0ee → #b9d2ea */
  ```
  上は要点。元の指定に重ねて足すのではなく、元の行を書き換えて、使わなくなった指定は消す。
- 変えない所: HTML の作り(`remark-deco.mjs`)、JavaScript、角丸 6px、ボタンの大きさと色、つまみ、バーの太さ、560px 以下で曲名を2行まで出す動き、JavaScript が動く前に標準のプレイヤーを出す動き(`:not(.d-au-ready)`)、中央寄せ(`.d-center`)。
- 再確認の条件: 短い名前と長い名前の両方で、幅 320・390・1440px ではみ出しや重なりがない。

### 2. 背景を真っ白に
- 対象と直し方(理由: 青と白にそろえる):
  - `src/layouts/BaseLayout.astro`: `--cream` と `--card` を `#ffffff` に。`.corner-load` の `rgba(255, 254, 248, 0.94)` を `rgba(255, 255, 255, 0.94)` に。
  - `src/pages/index.astro`: `.hero` の `#fffbf3` を `#ffffff` に。
  - `public/write/index.html`: `--cream` と `--card` を `#ffffff` に。
  - `src/` と `public/write/` を `fffbf3`、`fffef8`、`255, 251, 243`、`255, 254, 248`(空白なしの書き方も)で検索し、残りがあれば同じく白に。
- 変数の名前は変えない。
- 変えない所: 水色の面(`--pale`、`--soft`、`--paper`)、注意書きの色(`.vt-error`、`.vt-one`)、帯・フッター・メニューの色、枠線の色。
- 再確認の条件: 白いカードや入力欄が、白い背景の上でも枠で見分けられる。見分けられない所があれば、**勝手に直さず**、場所と写真をレポートに書く。

## やらないこと
- ダウンロードボタン(`.d-dl-btn`)の影は、そのまま残す。
- 上に書いた以外の見た目、文、動きは変えない。`lab/`、過去の `report/`・`tasks/` は触らない。
- 音声ファイルを commit しない。push しない。ポート 8950 を使わない。`../repo` に触らない。本物のトークンや GitHub の API を使わない。

## 見てほしい点
- トップ、記事、動画、記事一覧、Scrapbox、検索、404、便利ツールの一覧と2つのツール、書く画面を、幅 390px と 1440px で開き、ベージュが残っていないか、崩れがないかを見る。
- プレイヤーは、公開用のページと書く画面のプレビューの両方で見る。試す音は、その場で作ってリポジトリの外に置く。
- プレイヤーと背景は、別の commit に分ける。
- 結果と画面写真を `report/audio-white/` に置いて commit し、作業ツリーをクリーンにして終える。
