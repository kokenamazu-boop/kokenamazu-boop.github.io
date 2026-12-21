import fs from 'node:fs';

const BLANK_LINE = /^[ \t]*$/;

// 記事ファイルの本文（front matter の後）の先頭にある空行の数を返す。
// 空行は半角の空白とタブだけの行も含む。本文が空行だけの時は 0 とする。
export function countLeadingBlankLines(source: string): number {
  const text = String(source ?? '').replace(/\r\n?/g, '\n');
  const match = text.match(/^---[ \t]*\n[\s\S]*?\n---[ \t]*(?:\n|$)/);
  if (!match) return 0;
  const lines = text.slice(match[0].length).split('\n');
  let count = 0;
  while (count < lines.length && BLANK_LINE.test(lines[count])) count++;
  if (count >= lines.length) return 0;
  return count;
}

// ファイルが読めない時は 0 として、ビルドを止めない。
export function countLeadingBlankLinesInFile(filePath: string | null | undefined): number {
  if (!filePath) return 0;
  try {
    return countLeadingBlankLines(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return 0;
  }
}
