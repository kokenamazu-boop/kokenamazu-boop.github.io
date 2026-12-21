# 音声ファイルを記事の中で再生できるようにする(自作プレーヤー)

## 目的
書く画面で音声ファイル(mp3 / ogg / m4a / wav)を入れると、記事の中に再生ボタン付きのプレーヤーが出るようにする。
今は、音声もダウンロードのカードになっていて、聞くにはダウンロードするしかない。

## 完了の条件
- 書く画面で音声ファイルを入れると、本文に `::audio[元のファイル名](/downloads/保存名)` の1行が入る。
  - 入れ方は「ファイルを入れる」ボタン、ドロップ、貼り付けのどれでもよい。
- 記事ページと書く画面のプレビューの両方で、その行が下の「見た目」どおりのプレーヤーになり、再生できる。
- 画像以外の、音声でないファイル(zip など)は、今のままダウンロードのカードになる。
- `npm run build` が通る。作業ツリーがクリーン。

## 見た目(ユーザーが「案1」で承認済み。変えない)
参考: `tasks/ref/audio-player-mock-1440.png` と `tasks/ref/audio-player-mock-390.png` の「案1」。モックの CSS は下に書く。

- 枠: 白地 `#fff`、1px の線 `#b9d2ea`、角丸 6px。
  - 内側の余白は `12px 16px 12px 14px`。下の余白は他の装飾と同じ `1.4em`。文字色は `#14233f`。
- 左に再生ボタン。
  - 丸 44px、背景 `#0d4f8c`、影 `3px 3px 0 #14233F`(ダウンロードのボタンと同じ影)。
  - 押している間は `translate(2px,2px)` で、影を `1px 1px 0` にする。
  - 中の記号は白い三角。再生中は一時停止(縦2本)に変える。`aria-label` も「再生」と「一時停止」で切り替える。
- 右側の上: 表示名(太字)。
  - PC は1行で、はみ出す分は「…」にする。
  - 画面幅 560px 以下は2行まで出し、超える分は「…」にする。
- 右側の下: 再生位置のバー。
  - 高さ 6px、角丸。まだの部分は `#d0e0ee`、再生した部分は `#0d4f8c`。
  - つまみは白い丸で、線は `#0d4f8c` の 2px。
  - クリックやドラッグで、好きな位置から再生できる。
- バーの右: `今の時間 / 全体の長さ`(`0:07 / 3:15` の形)。12px、色 `#526a82`、数字の幅はそろえる(`tabular-nums`)。
- ダウンロードのリンクは付けない(ユーザーの指示)。
- 1つを再生したら、同じページの他のプレーヤーは止める。
- JavaScript が動かない時は、ブラウザ標準の `<audio controls>` が見えるようにする。

モックの CSS(参考。クラス名は `d-audio` / `d-au-*` で揃えてよい):
```css
.body .d-audio{display:flex;align-items:center;gap:12px;margin:0 0 1.4em;padding:12px 16px 12px 14px;border:1px solid #b9d2ea;border-radius:6px;background:#fff;color:#14233f;line-height:1.5}
.body .d-au-play{flex:none;width:44px;height:44px;border:0;border-radius:50%;background:#0d4f8c;box-shadow:3px 3px 0 #14233F;cursor:pointer;display:grid;place-items:center;padding:0}
.body .d-au-play:active{transform:translate(2px,2px);box-shadow:1px 1px 0 #14233F}
.body .d-au-play svg{width:18px;height:18px;fill:#fff}
.body .d-au-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:6px}
.body .d-au-name{font-weight:700;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.body .d-au-bar{display:flex;align-items:center;gap:10px}
.body .d-au-seek{flex:1;-webkit-appearance:none;appearance:none;height:6px;border-radius:3px;background:linear-gradient(#0d4f8c,#0d4f8c) 0/var(--p,0%) 100% no-repeat,#d0e0ee;cursor:pointer;margin:0}
.body .d-au-seek::-webkit-slider-thumb{-webkit-appearance:none;width:14px;height:14px;border-radius:50%;background:#fff;border:2px solid #0d4f8c}
.body .d-au-seek::-moz-range-thumb{width:12px;height:12px;border-radius:50%;background:#fff;border:2px solid #0d4f8c}
.body .d-au-time{flex:none;font-size:12px;color:#526a82;font-variant-numeric:tabular-nums}
@media (max-width:560px){.body .d-au-name{white-space:normal;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}}
```

## やること
1. **記法**: `src/lib/remark-deco.mjs` に `::audio[表示名](URL)` を足す。今ある `::download[...](...)` と同じ場所と作りにする。
   - URL は、サイト内の `/downloads/` で始まり、拡張子が mp3 / ogg / m4a / wav / oga / opus のものだけを対象にする。それ以外は普通の段落のままにする。
   - 出す HTML: `div.d-audio` の中に、再生ボタン、表示名、バー、時間、`<audio src preload="metadata" controls>` を入れる。
     - `controls` は、スクリプトが動いたら外して、自作の部品を見せる。
2. **記事ページの動き**: 記事ページ(`src/pages/posts/[slug].astro` の `<script>`)に、プレーヤーの動きを足す。
   - 再生と一時停止、バーの操作、時間の表示。
   - 1つを再生したら、他のプレーヤーは止める。
   - 記事に `.d-audio` がない時は何もしない。
3. **見た目**: `src/styles/deco.css` に、上の見た目を足す。
4. **書く画面** `public/write/index.html`:
   - 「ファイルを入れる」で入れたファイルが音声(上の拡張子、または `type` が `audio/`)なら、`::download` ではなく `::audio[元のファイル名](/downloads/保存名)` を入れる。
     - 保存の処理(`downloads` への置き方、名前の付け方、25MB の上限、禁止の拡張子)は今のまま使う。
     - 表示名は、元のファイル名(日本語のままでよい)。`[` `]` などの記号は、`::download` の表示名と同じ扱いでエスケープする。
   - エディタへのドロップと貼り付け(`drop` と `paste`)で音声ファイルが来た時も、同じく `::audio` で入れる。画像の動きは変えない。
   - プレビュー(marked の拡張)でも `::audio` を同じプレーヤーとして出し、再生できるようにする。
   - エディタ内の行の印は、`::download` の行と同じ扱いにする。
   - 25MB を超えた時の案内は、今の文のままでよい。
5. 1〜3 commit。push はしない。

## やらないこと・変えない所
- `::download` のカード(今の紫がかった色を含む)、`::card`、画像、埋め込み、他の装飾の見た目と書き方。
- 25MB の上限と、ファイルの保存場所(`public/downloads/`)。
- 外部の URL(他サイトの mp3 など)の再生には対応しない。
- 音声の変換や圧縮はしない。
- 新しい依存の追加(`npm install`)はしない。
- テストでは、本物の GitHub API とトークンを使わない。`api.github.com` は `page.route` で差し替える。
- 記事・音声・画像・タグを実リポジトリに書かない。テスト用の音声は一時フォルダで作り(数秒の無音か単音の wav など)、`public/downloads` や `src/content/posts` に残さない。
- ポート 8950 は使わない。`../repo` に触らない。

## 見てほしい点
- 1440px と 390px の記事ページの写真。プレーヤーが2つ以上あり、短い名前と長い名前の両方があり、1つは途中まで再生した状態のもの。モックの「案1」と比べて、色・余白・はみ出しが同じか。
- 再生・一時停止・バーの移動・時間の表示が動くこと。2つ目を再生したら、1つ目が止まること。
- 書く画面で、ボタン・ドロップ・貼り付けのそれぞれで音声を入れた時に、`::audio` の行が入り、プレビューで再生できること。zip などは今どおり `::download` になること。
- `::audio` の URL が `/downloads/` 以外の時や、音声でない拡張子の時に、プレーヤーにならないこと。
- 横スクロールが出ないこと(390px)。ページ例外が 0 件であること。
- レポートと写真は `report/audio-player/` に置く。最後に作業ツリーをクリーンにする。
