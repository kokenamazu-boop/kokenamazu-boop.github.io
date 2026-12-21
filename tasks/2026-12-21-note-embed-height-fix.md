# note の埋め込み: 高さを枠の分だけ足す(修正1件)

元のシート: `tasks/2026-12-21-note-embed.md`(実装済み。0374744 / 04899b0)

## 目的
本物の note のカードを入れると、iframe の中に小さな縦スクロールバーが出る。これを消す。

## 完了の条件
- 記事ページと書く画面のプレビューで、note の iframe の高さが、広い時 226px、狭い時 202px になる。
- `npm run build` が通る。作業ツリーがクリーン。

## 修正
- **対象**:
  - `src/styles/deco.css` の `.body .d-embed-note iframe`(既定と `@media (max-width: 537px)`)
  - `public/write/index.html` の `#preview .preview-body .d-embed-note iframe`(既定と `@media (max-width: 577px)`)
  - `src/lib/remark-deco.mjs` と `public/write/index.html` の `parseEmbedServiceUrl` の note の `height`
- **現状→直し方**: 高さ 224px / 200px → 226px / 202px。`height: 224` → `226` に変える。
  - **理由**: iframe は `box-sizing: border-box` で 1px の枠がある。そのため中身の高さが 222px / 198px になり、note のカード(224px / 200px)が 2px はみ出していた。Claude が本物のカードで確かめたところ、226px にするとスクロールバーが消えた。
- **変えない所**:
  - 切り替えの画面幅(537px / 577px)
  - 枠・余白・角丸
  - note の判定
  - 他のサービスの埋め込み
  - 書く画面の一覧
- **再確認の条件**:
  - 1440px と 390px で、記事ページの note の iframe の `getBoundingClientRect().height` が 226 / 202 になること。
  - プレビューの値も 226 / 202 になること。
  - 横スクロールが出ないこと。
  - 前回の判定テスト(38項目)がそのまま通ること(高さの期待値は新しい値に直す)。

## やらないこと
- push はしない。
- 本物の note・GitHub API・トークンにはつながない。外部通信は `page.route` で差し替える。
- 記事・画像・タグを実リポジトリに残さない。
- ポート 8950 は使わない。`../repo` に触らない。
- 結果は `report/note-embed/report.md` の末尾に「高さの修正」として追記する。commit して、作業ツリーをクリーンにして終える。
