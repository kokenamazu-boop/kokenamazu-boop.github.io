import { markdownToPlain } from './searchText';

const MAX_LENGTH = 80;

type PostDescriptionSource = {
  data?: { description?: string };
  body?: string;
};

// 記事の説明文を作る。
// front matter の description があればそれを、なければ本文のプレーンテキストの先頭 80 字ほどを使う。
export function makePostDescription(post: PostDescriptionSource): string {
  const explicit =
    typeof post.data?.description === 'string' ? post.data.description.trim() : '';
  if (explicit) return explicit;

  let markdown = String(post.body ?? '').replace(/\r\n?/g, '\n');

  // 音声・ダウンロード・カードの埋め込みは説明文に含めない
  markdown = markdown.replace(/^[ \t]*::(?:audio|download|card)\b[^\n]*$/gim, '');
  markdown = markdown.replace(/::(?:audio|download|card)\s*\[[^\]\n]*\]\s*\([^)\n]*\)/gi, '');
  // 画像は alt の文字も含めて外す
  markdown = markdown.replace(/!\[[^\]]*\]\((?:[^()\n]*|\([^()\n]*\))*\)/g, '');
  markdown = markdown.replace(/!\[[^\]]*\]\[[^\]]*\]/g, '');

  let text = markdownToPlain(markdown);
  // 文中に残った URL も外す
  text = text.replace(/https?:\/\/[^\s<>()]+/gi, ' ');
  text = text.replace(/\s+/g, ' ').trim();

  const chars = Array.from(text);
  if (chars.length > MAX_LENGTH) return chars.slice(0, MAX_LENGTH).join('') + '…';
  return text;
}
