import { visit, SKIP } from 'unist-util-visit';

// Shiki に渡す前に、ファイル名のない（言語だけの）コードブロックにも目印を付ける。
// これで「言語なし」と「言語あり・ファイル名なし」を見分けられる。
export const DECO_NO_NAME_META = '\u0000deco-no-name';

const COLOR_NAMES = new Set(['pink', 'blue', 'gray']);

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function restoreDirectiveSource(node, source) {
  if (source && node.position && node.position.start && node.position.end &&
      typeof node.position.start.offset === 'number' &&
      typeof node.position.end.offset === 'number') {
    return source.slice(node.position.start.offset, node.position.end.offset);
  }
  const name = node.name || '';
  const inner = node.children && node.children.length
    ? collectText(node.children)
    : (node.value || '');
  if (node.type === 'textDirective') return `:${name}[${inner}]`;
  if (node.type === 'leafDirective') return `::${name}[${inner}]`;
  return `:::${name}${inner ? `\n${inner}\n` : ''}:::`;
}

function collectText(nodes) {
  let out = '';
  for (const node of nodes || []) {
    if (node.type === 'text' || node.type === 'inlineCode' || node.type === 'code') {
      out += node.value || '';
    } else if (node.children) {
      out += collectText(node.children);
    }
  }
  return out;
}

const INLINE_DECO_SOURCE = '\\=\\=(?!\\=)(?!\\s)([^\\n]*?\\S)\\=\\=(?!\\=)|\\{([^{}|\\n]*[\\u3400-\\u4dbf\\u4e00-\\u9fff々][^{}|\\n]*)\\|([^{}|\\n]+)\\}|\\[\\[([^\\[\\]\\n]+)\\]\\]';

function transformInlineText(value) {
  const nodes = [];
  let last = 0;
  const re = new RegExp(INLINE_DECO_SOURCE, 'g');
  let m;
  while ((m = re.exec(value))) {
    if (m.index > last) {
      nodes.push({ type: 'text', value: value.slice(last, m.index) });
    }
    if (m[1] !== undefined) {
      // ==文字==
      nodes.push({ type: 'html', value: '<mark class="d-mark">' });
      nodes.push(...transformInlineText(m[1]));
      nodes.push({ type: 'html', value: '</mark>' });
    } else if (m[2] !== undefined) {
      // {漢字|かんじ}
      const base = escapeHtml(m[2]);
      const reading = escapeHtml(m[3]);
      nodes.push({
        type: 'html',
        value: `<ruby class="d-ruby">${base}<rp>(</rp><rt>${reading}</rt><rp>)</rp></ruby>`,
      });
    } else if (m[4] !== undefined) {
      // [[Ctrl+C]]
      const parts = m[4].split('+').map((s) => s.trim()).filter(Boolean);
      if (!parts.length) {
        nodes.push({ type: 'text', value: m[0] });
      } else {
        const inner = parts.map((k) => `<kbd>${escapeHtml(k)}</kbd>`).join('<i>+</i>');
        nodes.push({ type: 'html', value: `<span class="d-keys">${inner}</span>` });
      }
    }
    last = m.index + m[0].length;
  }
  if (last < value.length) {
    nodes.push({ type: 'text', value: value.slice(last) });
  }
  return nodes.length ? nodes : [{ type: 'text', value }];
}

/**
 * サイトの記事ページ用の remark プラグイン。
 * - remark-directive が作った :pink / :blue / :gray / :small を HTML に変える
 * - 知らないディレクティブは元の文字のまま残す
 * - == == / {|} / [[ ]] をテキストノードから変換する（コードの中は触らない）
 * - コードブロックの言語・ファイル名を後の Shiki でも扱えるよう印を付ける
 */
export function remarkDeco() {
  return (tree, file) => {
    const source = file && typeof file.value === 'string' ? file.value : null;

    // 1) ディレクティブとコードブロックの下ごしらえ
    (function walkDirectives(node) {
      if (!node || !Array.isArray(node.children)) return;
      for (let i = 0; i < node.children.length; i++) {
        const child = node.children[i];
        if (!child) continue;
        if (child.type === 'code') {
          if (child.lang) {
            if (!child.meta) child.meta = DECO_NO_NAME_META;
          } else {
            delete child.meta;
          }
          continue;
        }
        if (child.type === 'textDirective') {
          const name = String(child.name || '').toLowerCase();
          if (COLOR_NAMES.has(name)) {
            child.data = {
              ...(child.data || {}),
              hName: 'span',
              hProperties: { className: [`d-${name}`] },
            };
            walkDirectives(child);
            continue;
          }
          if (name === 'small') {
            child.data = {
              ...(child.data || {}),
              hName: 'small',
              hProperties: { className: ['d-small'] },
            };
            walkDirectives(child);
            continue;
          }
          // 知らないインラインディレクティブは元の文字に戻す
          node.children.splice(i, 1, {
            type: 'text',
            value: restoreDirectiveSource(child, source),
            _decoRaw: true,
          });
          i--;
          continue;
        }
        if (child.type === 'leafDirective' || child.type === 'containerDirective') {
          // 知らないブロック／リーフディレクティブも消さずに文字として残す
          const raw = restoreDirectiveSource(child, source);
          node.children.splice(i, 1, {
            type: 'paragraph',
            data: {},
            children: [{ type: 'text', value: raw, _decoRaw: true }],
          });
          continue;
        }
        walkDirectives(child);
      }
    })(tree);

    // 2) テキストノードの独自記法（code / inlineCode には children がないので触らない）
    (function walkText(node) {
      if (!node || !Array.isArray(node.children)) return;
      for (let i = 0; i < node.children.length; i++) {
        const child = node.children[i];
        if (!child) continue;
        if (child.type === 'text') {
          if (child._decoRaw) continue;
          const next = transformInlineText(child.value || '');
          if (next.length === 1 && next[0].type === 'text') continue;
          node.children.splice(i, 1, ...next);
          i += next.length - 1;
          continue;
        }
        if (child.type === 'html' || child.type === 'code' || child.type === 'inlineCode') continue;
        walkText(child);
      }
    })(tree);
  };
}

function toText(node) {
  if (!node) return '';
  if (node.type === 'text') return node.value || '';
  if (Array.isArray(node.children)) return node.children.map(toText).join('');
  return '';
}

function propString(props, key) {
  if (!props) return '';
  const direct = props[key];
  const kebab = key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
  const value = direct !== undefined ? direct : props[kebab];
  if (Array.isArray(value)) return value.join(' ');
  return value == null ? '' : String(value);
}

/**
 * Shiki の後で、コードブロックを figure.d-code で包む rehype プラグイン。
 * Shiki の <pre><code>（色づけ結果）はそのまま中に残す。
 */
export function rehypeDecoCode() {
  return (tree) => {
    visit(tree, 'element', (node, index, parent) => {
      if (node.tagName !== 'pre' || !parent || index == null) return;
      if (parent.type === 'element' && parent.tagName === 'figure' &&
          propString(parent.properties, 'className').split(/\s+/).includes('d-code')) {
        return SKIP;
      }
      const code = (node.children || []).find((c) => c.type === 'element' && c.tagName === 'code');
      if (!code) return;
      const props = node.properties || {};
      const noLang = propString(props, 'dataNoLang') === '1' ||
        propString(props, 'data-no-lang') === '1';
      let lang = '';
      if (!noLang) {
        lang = propString(props, 'dataLanguage') || propString(props, 'data-language');
        if (!lang) {
          const cls = propString(code.properties, 'className');
          const m = cls.match(/\blanguage-(\S+)/);
          if (m) lang = m[1];
        }
      }
      const filename = propString(props, 'dataCodeName');
      delete props.dataCodeName;
      delete props['data-code-name'];
      delete props.dataNoLang;
      delete props['data-no-lang'];
      if (lang) {
        const codeProps = code.properties || (code.properties = {});
        const classes = propString(codeProps, 'className').split(/\s+/).filter(Boolean);
        const langClass = `language-${lang}`;
        if (!classes.includes(langClass)) classes.push(langClass);
        codeProps.className = classes;
      }

      const captionChildren = [];
      if (filename) {
        captionChildren.push({
          type: 'element',
          tagName: 'span',
          properties: { className: ['d-code-name'] },
          children: [{ type: 'text', value: filename }],
        });
      }
      if (lang) {
        captionChildren.push({
          type: 'element',
          tagName: 'span',
          properties: { className: ['d-code-lang'] },
          children: [{ type: 'text', value: lang }],
        });
      }
      captionChildren.push({
        type: 'element',
        tagName: 'button',
        properties: { type: 'button', className: ['d-copy'] },
        children: [{ type: 'text', value: 'コピー' }],
      });

      const figcaption = {
        type: 'element',
        tagName: 'figcaption',
        properties: {},
        children: captionChildren,
      };
      const figure = {
        type: 'element',
        tagName: 'figure',
        properties: { className: ['d-code'] },
        children: [figcaption, node],
      };
      parent.children[index] = figure;
      return [SKIP, index + 1];
    });
  };
}
