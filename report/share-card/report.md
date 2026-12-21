# 貼った時のカード（OGP）実装レポート

ブランチ `z-prod`。**push していません。** 修正を 3 回に分けて commit し、最後にこのレポートと確認用写真（`report/share-card/`）を commit しました。`../repo` には触れていません。ポート 8950 も使っていません。テスト用のサーバーは `127.0.0.1` の空きポートだけで、確認後に停止しています。

| コミット | 内容 |
| --- | --- |
| `381abcc` | カード用の説明文と画像の判定を追加する（`src/lib/site.ts`、`src/lib/postDescription.ts`、`src/lib/ogImage.ts`、`public/images/og/README.md`） |
| `bda5453` | 全ページに貼り付けカード用のメタタグを追加する（`src/layouts/BaseLayout.astro`、各ページの説明文の受け渡し） |
| `646d1ef` | 記事ページのカード画像・説明文とカード用 JPG の生成を追加する（`src/pages/posts/[slug].astro`、`src/pages/og/posts/[slug].jpg.ts`） |
| （このレポートの commit） | `report/share-card/report.md` と確認用写真 |

`package.json` / `package-lock.json` は変更しておらず、新しい依存も増やしていません。`npm run build` は最終状態で成功しました（通常ビルドは 10 ページ）。`public/images/og/` には `README.md` だけがあり、`top.png` / `default.png` などは置いていません。

## テストの決まりの遵守

- **本物の GitHub API・トークンにはつないでいません。** テストでは GitHub API の呼び出しもトークンも使っていません。ブラウザ確認（Playwright の `page.route`）では、ローカルサーバー以外のリクエストをすべて `route.abort()` で止め、外部通信は 0 件でした。
- **テスト用の記事・画像は実リポジトリに残していません。** テスト用の記事 4 本（`2026-12-21-selected.md` / `2026-12-21-external.md` / `2026-12-21-deco.md` / `2026-12-21-broken.md`）と、読めない画像の確認用 `public/images/posts/broken-test.png`、仮の `public/images/og/top.png` / `top.jpg` / `default.png` / `default.jpg` は、リポジトリ外の一時コピー（`Temp/opencode/share-card-work/site-test`）にだけ置き、確認後に削除しました。実リポジトリの `src/content` や `public/images` にはテスト用のファイルを置いていません。
- 写真は Playwright（`playwright-core` + Microsoft Edge headless、リポジトリ外の一時利用）で撮りました。外部リクエスト（フォント・ニコニコのサムネイル・Gyazo・three.js など）はすべて `page.route` で遮断し、変更前と変更後で同じ条件にしています。

## 実装した内容

### 1. 全ページ共通（`src/layouts/BaseLayout.astro`）

- props に `image`（絶対 URL かサイト内のパス。`undefined` の時だけ共通の `default` 画像を探し、`null` の時は画像なし）、`imageAlt`、`type`（`website` / `article`）を足しました。
- `<head>` に `meta name="description"`、`og:title`、`og:site_name`（「みみっちファンクラブ」）、`og:description`、`og:type`、`og:url`、`<link rel="canonical">`、`twitter:card` を出します。`og:url` と canonical は `astro.config.mjs` の `site` を使った絶対 URL です。
- 画像がある時だけ `og:image`、`twitter:image`、`og:image:width`（1200）、`og:image:height`（630）、`og:image:alt`（記事タイトルなど）を出し、`twitter:card` は `summary_large_image` にします。画像がない時は `twitter:card` は `summary` です。
- 今の `<title>` の形（「○○ | みみっちファンクラブ」）は変えていません。

### 2. 説明文（`src/lib/site.ts` / `src/lib/postDescription.ts`）

- トップの説明文「みみっちのファンサイトです。」と、記事一覧・動画・Scrapbox・検索ページの短い説明文を `src/lib/site.ts` の 1 か所にまとめました。
- 記事は front matter の `description` があればそれを優先します。なければ本文から `markdownToPlain` でプレーンテキストを作り、`::audio[…]` / `::download` / `::card` の行、`:::memo` などの囲みの記号、画像（alt も含む）、リンクの URL、文中に残った `http(s)://...` を外して、80 字を超える時は先頭 80 字に「…」を付けて切ります。
- 本文が画像だけの記事（既存の `2026-12-20-test`）は本文から文字が取れないため、タイトル（`test`）を説明文にしました。

### 3. 共通画像（`public/images/og/README.md`）

- `public/images/og/README.md` に、置く名前（`top.png` / `default.png`）、大きさ 1200×630、`.jpg` でも使えること、同じ名前で両方ある時は `.png` を優先すること、左下は X のタイトルの札で隠れることを短く書きました。
- ビルド時に `public/images/og/` のファイルを確認し、あれば 1200×630 として扱います。トップは `top.png` → `top.jpg`、そのほかのページとサムネイルのない記事は `default.png` → `default.jpg` を探し、なければ画像なしにします。

### 4. 記事のカード画像（`src/lib/ogImage.ts` / `src/pages/og/posts/[slug].jpg.ts`）

- 記事のサムネイルは `postThumb` で決めます。`MIMI_THUMB` はカードには使いません。
- `/images/...` で `public` にある画像は、Astro と一緒に入っている `sharp` で 1200×630・`fit: cover`・品質 85 の JPG を作り、`/og/posts/{記事のid}.jpg` として使います。
- `sharp` を読み込めない時や画像が読めない時は、元の画像の URL をそのまま使ってビルドを止めません（読めない画像ファイルを置いた一時テストでも、JPG を作らず元 URL になり、ビルドは成功しました）。
- 外部の URL（`https://...`）はそのまま使います。サムネイルがない記事は共通の `default` 画像にまかせます。

## 確認結果

### 書き出した HTML のタグ

一時コピーでビルドした HTML から `<head>` の該当タグを抜き出したものです。

#### トップ（`/`）

```html
<title>トップ | みみっちファンクラブ</title>
<meta name="description" content="みみっちのファンサイトです。">
<meta property="og:title" content="トップ">
<meta property="og:site_name" content="みみっちファンクラブ">
<meta property="og:description" content="みみっちのファンサイトです。">
<meta property="og:type" content="website">
<meta property="og:url" content="https://kokenamazu-boop.github.io/">
<link rel="canonical" href="https://kokenamazu-boop.github.io/">
<meta name="twitter:card" content="summary">
```

#### 記事一覧（`/posts/`）

```html
<title>記事 | みみっちファンクラブ</title>
<meta name="description" content="みみっちファンクラブの記事の一覧です。">
<meta property="og:title" content="記事">
<meta property="og:site_name" content="みみっちファンクラブ">
<meta property="og:description" content="みみっちファンクラブの記事の一覧です。">
<meta property="og:type" content="website">
<meta property="og:url" content="https://kokenamazu-boop.github.io/posts/">
<link rel="canonical" href="https://kokenamazu-boop.github.io/posts/">
<meta name="twitter:card" content="summary">
```

#### 記事（選んだ画像あり・一時テストの `2026-12-21-selected`）

```html
<title>選んだ画像の記事 | みみっちファンクラブ</title>
<meta name="description" content="front matter の説明文です。">
<meta property="og:title" content="選んだ画像の記事">
<meta property="og:site_name" content="みみっちファンクラブ">
<meta property="og:description" content="front matter の説明文です。">
<meta property="og:type" content="article">
<meta property="og:url" content="https://kokenamazu-boop.github.io/posts/2026-12-21-selected/">
<link rel="canonical" href="https://kokenamazu-boop.github.io/posts/2026-12-21-selected/">
<meta name="twitter:card" content="summary_large_image">
<meta property="og:image" content="https://kokenamazu-boop.github.io/og/posts/2026-12-21-selected.jpg">
<meta name="twitter:image" content="https://kokenamazu-boop.github.io/og/posts/2026-12-21-selected.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="選んだ画像の記事">
```

#### 記事（本文の画像だけ・既存の `2026-12-20-test`）

```html
<title>test | みみっちファンクラブ</title>
<meta name="description" content="test">
<meta property="og:title" content="test">
<meta property="og:site_name" content="みみっちファンクラブ">
<meta property="og:description" content="test">
<meta property="og:type" content="article">
<meta property="og:url" content="https://kokenamazu-boop.github.io/posts/2026-12-20-test/">
<link rel="canonical" href="https://kokenamazu-boop.github.io/posts/2026-12-20-test/">
<meta name="twitter:card" content="summary_large_image">
<meta property="og:image" content="https://kokenamazu-boop.github.io/og/posts/2026-12-20-test.jpg">
<meta name="twitter:image" content="https://kokenamazu-boop.github.io/og/posts/2026-12-20-test.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="test">
```

#### 記事（画像なし・既存の `2026-12-09-aaaaaaaaaa`、共通画像なしの状態）

```html
<title>aaaaaaaaaa | みみっちファンクラブ</title>
<meta name="description" content="aa">
<meta property="og:title" content="aaaaaaaaaa">
<meta property="og:site_name" content="みみっちファンクラブ">
<meta property="og:description" content="aa">
<meta property="og:type" content="article">
<meta property="og:url" content="https://kokenamazu-boop.github.io/posts/2026-12-09-aaaaaaaaaa/">
<link rel="canonical" href="https://kokenamazu-boop.github.io/posts/2026-12-09-aaaaaaaaaa/">
<meta name="twitter:card" content="summary">
```

#### 記事（外部 URL の画像・一時テストの `2026-12-21-external`）

```html
<title>外部画像の記事 | みみっちファンクラブ</title>
<meta name="description" content="外部の画像を使う記事です。">
<meta property="og:title" content="外部画像の記事">
<meta property="og:site_name" content="みみっちファンクラブ">
<meta property="og:description" content="外部の画像を使う記事です。">
<meta property="og:type" content="article">
<meta property="og:url" content="https://kokenamazu-boop.github.io/posts/2026-12-21-external/">
<link rel="canonical" href="https://kokenamazu-boop.github.io/posts/2026-12-21-external/">
<meta name="twitter:card" content="summary_large_image">
<meta property="og:image" content="https://example.com/card/photo.jpg?v=1">
<meta name="twitter:image" content="https://example.com/card/photo.jpg?v=1">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="外部画像の記事">
```

#### 動画（`/works/`）

```html
<title>動画 | みみっちファンクラブ</title>
<meta name="description" content="みみっちファンクラブの動画の一覧です。">
<meta property="og:title" content="動画">
<meta property="og:site_name" content="みみっちファンクラブ">
<meta property="og:description" content="みみっちファンクラブの動画の一覧です。">
<meta property="og:type" content="website">
<meta property="og:url" content="https://kokenamazu-boop.github.io/works/">
<link rel="canonical" href="https://kokenamazu-boop.github.io/works/">
<meta name="twitter:card" content="summary">
```

#### Scrapbox（`/scrapbox/`）

```html
<title>Scrapbox | みみっちファンクラブ</title>
<meta name="description" content="みみっちファンクラブのScrapboxの一覧です。">
<meta property="og:title" content="Scrapbox">
<meta property="og:site_name" content="みみっちファンクラブ">
<meta property="og:description" content="みみっちファンクラブのScrapboxの一覧です。">
<meta property="og:type" content="website">
<meta property="og:url" content="https://kokenamazu-boop.github.io/scrapbox/">
<link rel="canonical" href="https://kokenamazu-boop.github.io/scrapbox/">
<meta name="twitter:card" content="summary">
```

`/tech/` と `/search/` にも同じ形で説明文・OGP タグが付くことを確認しました。`/write/` は今までどおり（OGP タグなし）、404 は `noindex` を付けていません。

### `og:image` などの絶対 URL

画像ありの記事では `og:image` と `twitter:image` が `https://kokenamazu-boop.github.io/og/posts/....jpg`（外部画像はその外部の絶対 URL）、`canonical` と `og:url` は全ページ `https://kokenamazu-boop.github.io/...` になりました。相対 URL のまま残っているものはありません。

### 説明文に装飾の書き方や URL が残らないこと

一時テストの装飾つき記事（本文の先頭に `::audio[テスト音声](/downloads/test.ogg)`、`:::memo[メモの見出し]`、`**太字**`、`[公式リンク](https://example.com/very/long/path?x=1)`、`![代替画像](/images/posts/2026-12-20-2.webp)`、80 字を超える文章）で確認しました。

- 書き出された説明文: `メモの見出し ここに 太字 と 公式リンク と があります。本文はここから続きます。あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよ…`
- 長さは 81 文字（先頭 80 字＋「…」）。`::`、`:::`、`![`、`](`、`http`、`**` などは含まれていません。
- front matter に `description` がある記事は、その説明文がそのまま使われました。

### カード用 JPG（1200×630・真ん中の切り取り）

- 生成された JPG: `2026-12-20-test.jpg`、`2026-12-21-selected.jpg`、`2026-12-21-deco.jpg`。すべて `sharp` で確認した大きさは **1200×630**、形式は **jpeg** でした。
- 読めない画像 `broken-test.png` の記事は JPG を作らず、`og:image` は元の画像の絶対 URL `https://kokenamazu-boop.github.io/images/posts/broken-test.png` になり、ビルドは止まりませんでした。
- 左が元の画像（赤枠が 1200×630 に切り取られる中央の範囲）、右が生成されたカード用 JPG です。中央が残っていることを確認できます（元画像は既存の `public/images/posts/2026-12-22-1.webp` 1600×903）。

![切り取り前後の比較](crop-compare.png)

![生成されたカード用 JPG（選んだ画像）](og-post-selected.jpg)

![生成されたカード用 JPG（本文の画像）](og-post-2026-12-20-test.jpg)

### `public/images/og/default.png` を仮に置いた時と消した時

一時コピーで画像を置いてビルドし直して確認しました。

| 状態 | トップ | 記事一覧・動画・Scrapbox・検索・サムネイルなし記事 | 画像あり記事 |
| --- | --- | --- | --- |
| 何も置かない | `summary` / `og:image` なし | `summary` / `og:image` なし | `summary_large_image`（記事の JPG など） |
| `default.png` だけ置く | `summary` / なし | `summary_large_image` / `https://kokenamazu-boop.github.io/images/og/default.png` | 記事の JPG |
| `top.png`・`top.jpg`・`default.png`・`default.jpg` を置く | `summary_large_image` / `.../images/og/top.png` | `summary_large_image` / `.../images/og/default.png` | 記事の JPG |
| `top.jpg` だけ置く | `summary_large_image` / `.../images/og/top.jpg` | `summary` / なし | 記事の JPG |
| `default.jpg` だけ置く | `summary` / なし | `summary_large_image` / `.../images/og/default.jpg` | 記事の JPG |
| すべて消す | `summary` / `og:image` なし | `summary` / `og:image` なし | `summary_large_image`（記事の JPG など） |

同じ名前で `.png` と `.jpg` の両方がある時は `.png` が選ばれ、消すと画像なしに戻ることを確認しました。

### ページの見た目が変わっていないこと

トップと記事（`/posts/2026-12-08-test-page/`）を、1440px と 390px で変更前後に撮り比べました。4 組とも PNG の SHA-256 が完全に一致しています。

- `top-1440` before / after: `90c3e644efe8986a9144d3f85b7a7bcf956c52d29c1e3e29ea2ff2fb1b03ec7b`
- `top-390` before / after: `6e7cfafd9a82fab55e93465505fd70cd2b7514df4f10ee854d76512825e49be1`
- `article-1440` before / after: `fdeb17c1a9d6fd952a8e501fb3ad75b1d36c73eac38c7c2d99f4aaabbf647892`
- `article-390` before / after: `60070960bb4a59b18ff12684a337bd1025827ca87ef3f3c69ef5454003ff6760`

![トップ 1440px 変更前](top-1440-before.png)

![トップ 1440px 変更後](top-1440-after.png)

![トップ 390px 変更前](top-390-before.png)

![トップ 390px 変更後](top-390-after.png)

![記事 1440px 変更前](article-1440-before.png)

![記事 1440px 変更後](article-1440-after.png)

![記事 390px 変更前](article-390-before.png)

![記事 390px 変更後](article-390-after.png)

### ページ例外

ブラウザ確認（一時コピーの HTML 14 ページと `/write/`、生成 JPG 3 つの計 18 経路。404 を含む）で、**ページ例外（`pageerror`）は 0 件**でした。変更前後の撮影 4 回でもページ例外は 0 件でした。（一時テストの装飾記事が参照した未配置のテスト音声 `/downloads/test.ogg` だけは 404 になりましたが、ページ例外ではありません。）
