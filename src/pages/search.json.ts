import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import { cleanPostTags } from '../lib/postTags';
import { postThumb } from '../lib/postThumb';
import { getNicoVideos, nicoUrl, type NicoVideo } from '../lib/nico';
import { getAllSbPages, sbUrl, type SbPage } from '../lib/scrapbox';
import { markdownToPlain } from '../lib/searchText';
import type { SearchItem } from '../lib/searchCore';

const BODY_LIMIT = 2000;

const iso = (date: Date): string =>
  Number.isNaN(date.getTime()) ? '' : date.toISOString();

export const GET: APIRoute = async () => {
  const items: SearchItem[] = [];

  const posts = await getCollection('posts');
  for (const post of posts) {
    const tags = cleanPostTags(post.data.tags);
    const body = markdownToPlain(post.body ?? '').slice(0, BODY_LIMIT);
    const item: SearchItem = {
      k: 'p',
      t: post.data.title,
      d: iso(post.data.date),
      u: `/posts/${post.id}/`,
      g: tags,
      b: body,
    };
    const description =
      typeof post.data.description === 'string' ? post.data.description.trim() : '';
    if (description) item.e = description;
    const thumb = postThumb(post);
    if (thumb) item.i = thumb;
    items.push(item);
  }

  let videos: NicoVideo[] = [];
  try {
    videos = await getNicoVideos();
  } catch {
    videos = [];
  }
  videos
    .slice()
    .sort((a, b) => b.date.getTime() - a.date.getTime())
    .forEach((video) => {
      items.push({
        k: 'v',
        t: video.title,
        d: iso(video.date),
        u: nicoUrl(video.id),
      });
    });

  let pages: SbPage[] = [];
  try {
    pages = await getAllSbPages();
  } catch {
    pages = [];
  }
  pages
    .slice()
    .sort((a, b) => b.updated - a.updated)
    .forEach((page) => {
      items.push({
        k: 's',
        t: page.title,
        d: iso(new Date(page.updated * 1000)),
        u: sbUrl(page.title),
      });
    });

  return new Response(JSON.stringify({ items }), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
};
