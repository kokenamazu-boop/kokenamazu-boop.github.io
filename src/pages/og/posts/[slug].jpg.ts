import type { APIRoute, GetStaticPaths } from 'astro';
import { getCollection } from 'astro:content';
import { postThumb } from '../../../lib/postThumb';
import {
  OG_HEIGHT,
  OG_JPEG_QUALITY,
  OG_WIDTH,
  canMakePostOgJpg,
  loadSharp,
  localPublicImageFile,
} from '../../../lib/ogImage';

export const getStaticPaths: GetStaticPaths = async () => {
  const posts = await getCollection('posts');
  const paths = [];
  for (const post of posts) {
    const thumb = postThumb(post);
    if (!thumb || !thumb.startsWith('/images/')) continue;
    if (!(await canMakePostOgJpg(thumb))) continue;
    paths.push({ params: { slug: post.id }, props: { thumb } });
  }
  return paths;
};

export const GET: APIRoute = async ({ props }) => {
  const thumb = (props as { thumb?: string }).thumb ?? '';
  const file = localPublicImageFile(thumb);
  const sharp = await loadSharp();
  if (!file || !sharp) return new Response('Not Found', { status: 404 });
  try {
    const buffer = await sharp(file)
      .resize(OG_WIDTH, OG_HEIGHT, { fit: 'cover' })
      .jpeg({ quality: OG_JPEG_QUALITY })
      .toBuffer();
    return new Response(buffer, {
      headers: { 'Content-Type': 'image/jpeg' },
    });
  } catch {
    // 画像が読めない時はビルドを止めない
    return new Response('Not Found', { status: 404 });
  }
};
