# みみっちファンクラブ（kokenamazu-boop.github.io）

なまずの発信用サイト。制作後記・お知らせ・作品とプラグインの紹介を置く。
作品記録と日記は Scrapbox（秘密基地）で続ける二層運用。

- 生成: Astro 5
- 公開: GitHub Pages（main へ push すると Actions が自動でビルド＆公開）
- 住所: https://kokenamazu-boop.github.io/

## 記事の書き方

`src/content/posts/` に Markdown を1ファイル置くと1記事になる。
ファイル名は `YYYY-MM-DD-slug.md` の形。

```md
---
title: 記事のタイトル
date: 2026-12-07
description: 一覧に出る短い説明
tags: [お知らせ]
---

本文。
```

## 構成

- `src/pages/index.astro` — トップページ（最近の記事一覧）
- `src/pages/posts/[slug].astro` — 記事ページの型
- `src/layouts/BaseLayout.astro` — 全ページ共通の型（黒板＋方眼ノートの世界観）
- `src/content.config.ts` — 記事データの定義
