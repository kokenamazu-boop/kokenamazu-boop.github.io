import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';

// 記事（後記・お知らせ・作品とプラグインの紹介）の置き場。
// src/content/posts/ に Markdown を1ファイル置くと1記事になる。
const posts = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/posts' }),
  schema: z.object({
    title: z.string(),
    date: z.coerce.date(),
    description: z.string().optional(),
    image: z.string().optional(),
    tags: z.array(z.string()).default([]),
  }),
});

export const collections = { posts };
