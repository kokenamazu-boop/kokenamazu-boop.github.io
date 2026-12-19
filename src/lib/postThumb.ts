// 記事のサムネイル画像を決める。
// 1. front matter の image（専用の欄で選んだ画像）
// 2. 本文の最初の ![…](URL)
// 3. どちらもなければ null（呼び出す側でみみっちの絵を出す）
export const MIMI_THUMB = '/images/29.webp';

type PostLike = {
  data: { image?: string };
  body?: string;
};

export function postThumb(post: PostLike): string | null {
  const explicit = typeof post.data?.image === 'string' ? post.data.image.trim() : '';
  if (explicit) return explicit;
  const match = /!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+[^)]*)?\)/.exec(post.body || '');
  if (!match) return null;
  const url = match[1].trim();
  return url || null;
}
