// 記事の Markdown から、検索用のプレーンテキストを作る。
// 見出し・箇条書き・装飾（::audio / :::memo / ==強調== など）の書き方を外し、読める文字だけを残す。
export function markdownToPlain(markdown: string): string {
  let text = String(markdown ?? '').replace(/\r\n?/g, '\n');
  text = text.replace(/<!--[\s\S]*?-->/g, '');

  const out: string[] = [];
  let inFence = false;
  let fenceChar = '`';

  for (const raw of text.split('\n')) {
    const fence = raw.match(/^\s*(```+|~~~+)/);
    if (fence) {
      const ch = fence[1][0];
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
      } else if (ch === fenceChar) {
        inFence = false;
      }
      continue;
    }
    if (inFence) {
      out.push(raw);
      continue;
    }

    let line = raw;

    // :::memo[見出し] ... ::: の囲み（入れ子でコロンが4つ以上になる時も含む）
    if (/^\s*:{3,}\s*$/.test(line)) continue;
    const container = line.match(/^\s*:{3,}\s*([A-Za-z0-9_-]+)\s*(?:\[([\s\S]*?)\])?\s*$/);
    if (container) {
      if (container[2]) out.push(container[2].replace(/］/g, ']'));
      continue;
    }

    // ::audio[表示名](URL) / ::download[...](...) / ::card[...](...)
    const leaf = line.match(/^\s*::\s*([A-Za-z0-9_-]+)\s*(?:\[([\s\S]*?)\])?\s*(?:\([^)]*\))?\s*$/);
    if (leaf) {
      if (leaf[2]) out.push(leaf[2].replace(/］/g, ']'));
      continue;
    }

    // 動画や埋め込みの単独 URL 行
    if (/^\s*https?:\/\/\S+\s*$/i.test(line)) continue;
    // 参照リンクの定義
    if (/^\s*\[[^\]]+\]:\s*\S+/.test(line)) continue;
    // 区切り線・比較の区切り
    if (/^\s*(?:={3,}|-{3,}|\*{3,}|_{3,})\s*$/.test(line)) continue;
    // 表の区切り行
    if (/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line)) continue;

    // 引用
    line = line.replace(/^\s*(?:>\s?)+/, '');
    // 見出し
    line = line.replace(/^\s*#{1,6}\s+/, '');
    // 箇条書き・番号付きリスト・チェックリスト
    line = line.replace(/^(\s*)(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, '$1');

    // 表の行
    if (/^\s*\|.*\|\s*$/.test(line)) {
      line = line
        .replace(/^\s*\|/, '')
        .replace(/\|\s*$/, '')
        .replace(/\s*\|\s*/g, ' ');
    }

    out.push(line);
  }

  let plain = out.join('\n');

  // 行の途中に書かれた装飾の書き方も外す
  plain = plain.replace(/:{3,}[A-Za-z0-9_-]+\s*(?:\[([^\]\n]*)\])?/g, '$1');
  plain = plain.replace(/::[A-Za-z0-9_-]+\s*\[([^\]\n]*)\]\s*\([^)]*\)/g, '$1');
  plain = plain.replace(/::[A-Za-z0-9_-]+\s*\[([^\]\n]*)\]/g, '$1');

  // 画像とリンクは表示される文字だけ残す
  plain = plain.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  plain = plain.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  plain = plain.replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1');
  // インラインコード
  plain = plain.replace(/`+([^`]*)`+/g, '$1');

  // 独自の装飾
  plain = plain.replace(/\{([^{}|\n]+)\|([^{}|\n]+)\}/g, '$1 $2');
  plain = plain.replace(/\[\[([^\[\]\n]+)\]\]/g, '$1');
  plain = plain.replace(/:(?:pink|blue|gray|tiny|small|big|bigger|huge)\[([^\]\n]*)\]/g, '$1');
  plain = plain.replace(/:[A-Za-z0-9_-]+\[([^\]\n]*)\]/g, '$1');
  plain = plain.replace(/==([^=\n]+)==/g, '$1');

  // 強調・打消し線
  plain = plain.replace(/(\*\*|__|~~)(.+?)\1/g, '$2');
  plain = plain.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '$1');
  plain = plain.replace(/(?<!_)_([^_\n]+)_(?!_)/g, '$1');

  // 自動リンクと HTML タグ
  plain = plain.replace(/<https?:\/\/[^>\s]+>/gi, '');
  plain = plain.replace(/<mailto:[^>\s]+>/gi, '');
  plain = plain.replace(/<[^>]+>/g, '');

  // バックスラッシュのエスケープ
  plain = plain.replace(/\\([\\`*_{}\[\]()#+\-.!>])/g, '$1');

  // 実体参照
  plain = plain
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');

  return plain.replace(/\s+/g, ' ').trim();
}
