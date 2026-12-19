import fs from 'node:fs';
import path from 'node:path';
import { visit, SKIP } from 'unist-util-visit';

// Shiki に渡す前に、ファイル名のない（言語だけの）コードブロックにも目印を付ける。
// これで「言語なし」と「言語あり・ファイル名なし」を見分けられる。
export const DECO_NO_NAME_META = '\u0000deco-no-name';

const COLOR_NAMES = new Set(['pink', 'blue', 'gray']);
const BOX_TITLES = { memo: 'メモ', warn: '注意', danger: '警告' };
const CONTAINER_NAMES = new Set(['memo', 'warn', 'danger', 'steps', 'fold', 'compare', 'row']);
const LEAF_NAMES = new Set(['download', 'card']);
const SITE_ORIGIN = 'https://kokenamazu-boop.github.io';

function hEl(tagName, properties, children) {
  return {
    type: 'decoElement',
    data: { hName: tagName, hProperties: properties || {} },
    children: children || [],
  };
}

function rawSource(node, source) {
  if (source && node && node.position && node.position.start && node.position.end &&
      typeof node.position.start.offset === 'number' &&
      typeof node.position.end.offset === 'number') {
    return source.slice(node.position.start.offset, node.position.end.offset);
  }
  return '';
}

function makeRawParagraph(value) {
  return {
    type: 'paragraph',
    data: {},
    children: [{ type: 'text', value, _decoRaw: true }],
  };
}

function splitLabel(node) {
  const children = Array.isArray(node.children) ? node.children : [];
  const first = children[0];
  if (first && first.type === 'paragraph' && first.data && first.data.directiveLabel) {
    return {
      labelNodes: Array.isArray(first.children) ? first.children : [],
      labelText: toText(first).trim(),
      rest: children.slice(1),
    };
  }
  return { labelNodes: [], labelText: '', rest: children };
}

function formatDownloadBytes(bytes) {
  const n = Number(bytes);
  if (!isFinite(n) || n < 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) {
    const kb = (n / 1024).toFixed(1).replace(/\.0$/, '');
    return `${kb} KB`;
  }
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function downloadMetaText(url) {
  const raw = String(url || '').trim();
  let pathname = raw;
  try {
    if (/^https?:\/\//i.test(raw)) pathname = new URL(raw).pathname;
  } catch {}
  pathname = pathname.split(/[?#]/)[0];
  let filename = pathname.slice(pathname.lastIndexOf('/') + 1);
  try { filename = decodeURIComponent(filename); } catch {}
  const dot = filename.lastIndexOf('.');
  const ext = dot > 0 ? filename.slice(dot + 1).toUpperCase() : '';
  let bytes = null;
  const cleanPath = pathname.startsWith('/') ? pathname : `/${pathname}`;
  if (cleanPath.startsWith('/downloads/')) {
    const rel = cleanPath.slice('/downloads/'.length);
    if (rel && !rel.includes('/') && !rel.includes('..')) {
      try {
        const filePath = path.join(process.cwd(), 'public', 'downloads', rel);
        const st = fs.statSync(filePath);
        if (st.isFile()) bytes = st.size;
      } catch {}
    }
  }
  const parts = [];
  if (ext) parts.push(ext);
  if (bytes != null) {
    const sizeText = formatDownloadBytes(bytes);
    if (sizeText) parts.push(sizeText);
  }
  return parts.join(' · ');
}

function cardDomain(url) {
  const raw = String(url || '').trim();
  if (raw.startsWith('/')) {
    try { return new URL(raw, SITE_ORIGIN).hostname; } catch { return ''; }
  }
  try { return new URL(raw).hostname; } catch { return ''; }
}

function buildDownload(nameNodes, url) {
  const children = [
    hEl('span', { className: ['d-dl-name'] }, nameNodes),
  ];
  const meta = downloadMetaText(url);
  if (meta) {
    children.push(hEl('span', { className: ['d-dl-meta'] }, [{ type: 'text', value: meta }]));
  }
  children.push(hEl('span', { className: ['d-dl-btn'] }, [{ type: 'text', value: 'ダウンロード' }]));
  return hEl('a', {
    className: ['d-download'],
    href: url,
    download: true,
  }, children);
}

function buildCard(titleNodes, url) {
  const internal = String(url || '').trim().startsWith('/');
  const domain = cardDomain(url);
  const children = [
    hEl('span', { className: ['d-card-title'] }, titleNodes),
  ];
  if (domain) {
    children.push(hEl('span', { className: ['d-card-url'] }, [{ type: 'text', value: domain }]));
  }
  const props = { className: ['d-card'], href: url };
  if (!internal) {
    props.target = '_blank';
    props.rel = 'noopener';
  }
  return hEl('a', props, children);
}

function parseYouTubeStart(searchParams) {
  const raw = searchParams.get('start') || searchParams.get('t');
  if (!raw) return '';
  const value = String(raw).trim();
  if (/^\d+$/.test(value)) {
    const n = Number(value);
    return n > 0 ? String(n) : '';
  }
  const m = value.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/i);
  if (!m || (!m[1] && !m[2] && !m[3])) return '';
  const total = Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0);
  return total > 0 ? String(total) : '';
}

function parseVideoUrl(raw) {
  const text = String(raw || '').trim();
  if (!text || /\s/.test(text)) return null;
  let u;
  try { u = new URL(text); } catch { return null; }
  if (u.protocol !== 'https:') return null;
  const host = u.hostname.toLowerCase();
  if (host === 'youtu.be') {
    const m = u.pathname.match(/^\/([A-Za-z0-9_-]{11})$/);
    if (!m) return null;
    const start = parseYouTubeStart(u.searchParams);
    return {
      provider: 'youtube',
      src: `https://www.youtube-nocookie.com/embed/${m[1]}${start ? `?start=${start}` : ''}`,
    };
  }
  if (host === 'www.youtube.com' || host === 'youtube.com') {
    if (u.pathname === '/watch') {
      const id = u.searchParams.get('v') || '';
      if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return null;
      const start = parseYouTubeStart(u.searchParams);
      return {
        provider: 'youtube',
        src: `https://www.youtube-nocookie.com/embed/${id}${start ? `?start=${start}` : ''}`,
      };
    }
    const shorts = u.pathname.match(/^\/shorts\/([A-Za-z0-9_-]{11})$/);
    if (shorts) {
      const start = parseYouTubeStart(u.searchParams);
      return {
        provider: 'youtube',
        src: `https://www.youtube-nocookie.com/embed/${shorts[1]}${start ? `?start=${start}` : ''}`,
      };
    }
    return null;
  }
  if (host === 'www.nicovideo.jp') {
    const m = u.pathname.match(/^\/watch\/((?:sm|nm|so)\d+)$/);
    if (!m) return null;
    return { provider: 'nicovideo', src: `https://embed.nicovideo.jp/watch/${m[1]}` };
  }
  if (host === 'nico.ms') {
    const m = u.pathname.match(/^\/((?:sm|nm|so)\d+)$/);
    if (!m) return null;
    return { provider: 'nicovideo', src: `https://embed.nicovideo.jp/watch/${m[1]}` };
  }
  return null;
}

function buildVideoNode(src) {
  return hEl('div', { className: ['d-video'] }, [
    hEl('iframe', {
      src,
      loading: 'lazy',
      allowfullscreen: true,
      title: '動画',
    }, []),
  ]);
}

function transformContainer(node, name, source) {
  const { labelNodes, labelText, rest } = splitLabel(node);
  if (name === 'memo' || name === 'warn' || name === 'danger') {
    const titleChildren = labelNodes.length
      ? labelNodes
      : [{ type: 'text', value: BOX_TITLES[name] }];
    return hEl('aside', { className: ['d-box', `d-${name}`] }, [
      hEl('div', { className: ['d-box-title'] }, titleChildren),
      hEl('div', { className: ['d-box-body'] }, rest),
    ]);
  }
  if (name === 'steps') {
    if (rest.length !== 1 || rest[0].type !== 'list' || !rest[0].ordered) return null;
    return hEl('div', { className: ['d-steps'] }, rest);
  }
  if (name === 'fold') {
    if (!labelText) return null;
    return hEl('details', { className: ['d-fold'] }, [
      hEl('summary', {}, labelNodes),
      hEl('div', { className: ['d-fold-body'] }, rest),
    ]);
  }
  if (name === 'compare') {
    let before = null;
    let after = null;
    for (let i = 0; i < rest.length; i++) {
      const child = rest[i];
      if (child.type === 'paragraph' &&
          toText(child).trim() === '===' &&
          child.children && child.children.length === 1 &&
          child.children[0].type === 'text' && !child.children[0]._decoRaw) {
        before = rest.slice(0, i);
        after = rest.slice(i + 1);
        break;
      }
      if (child.type === 'heading' && child.depth === 1) {
        const raw = rawSource(child, source);
        if (/(?:^|\n)\s*={3,}\s*$/.test(raw)) {
          before = rest.slice(0, i).concat([{
            type: 'paragraph',
            children: child.children || [],
          }]);
          after = rest.slice(i + 1);
          break;
        }
      }
    }
    if (!before || !after) return null;
    const labelParts = labelText.split(/[|｜]/).map((s) => s.trim());
    const beforeLabel = labelParts[0] || '前';
    const afterLabel = (labelParts.length > 1 && labelParts[1]) || '後';
    return hEl('div', { className: ['d-compare'] }, [
      hEl('div', { className: ['d-before'] }, [
        hEl('span', { className: ['d-tag'] }, [{ type: 'text', value: beforeLabel }]),
        ...before,
      ]),
      hEl('div', { className: ['d-after'] }, [
        hEl('span', { className: ['d-tag'] }, [{ type: 'text', value: afterLabel }]),
        ...after,
      ]),
    ]);
  }
  if (name === 'row') {
    const images = [];
    let valid = true;
    for (const child of rest) {
      if (child.type !== 'paragraph') { valid = false; break; }
      for (const item of child.children || []) {
        if (item.type === 'image') {
          images.push(item);
        } else if (item.type === 'text' && !String(item.value || '').trim()) {
          // 改行・空白は無視
        } else {
          valid = false;
          break;
        }
      }
      if (!valid) break;
    }
    if (!valid || !images.length) return null;
    const figures = images.map((img) => {
      const alt = String(img.alt || '');
      const caption = alt.trim();
      const children = [
        hEl('img', { src: img.url, alt }, []),
      ];
      if (caption && caption !== '画像') {
        children.push(hEl('figcaption', {}, [{ type: 'text', value: caption }]));
      }
      return hEl('figure', {}, children);
    });
    return hEl('div', { className: ['d-row'] }, figures);
  }
  return null;
}

function tryLeafParagraph(node, source) {
  const ch = node.children || [];
  if (ch.length !== 2) return null;
  if (ch[0].type !== 'text' || ch[1].type !== 'link') return null;
  if (ch[0]._decoRaw) return null;
  const m = String(ch[0].value || '').match(/^\s*::(download|card)\s*$/);
  if (!m) return null;
  const kind = m[1];
  const link = ch[1];
  const url = String(link.url || '').trim();
  if (!url) {
    const raw = rawSource(node, source);
    return makeRawParagraph(raw || toText(node));
  }
  const labelNodes = Array.isArray(link.children) && link.children.length
    ? link.children
    : [{ type: 'text', value: url }];
  return kind === 'download' ? buildDownload(labelNodes, url) : buildCard(labelNodes, url);
}

function tryVideoParagraph(node) {
  const ch = node.children || [];
  if (ch.length !== 1) return null;
  const only = ch[0];
  if (only._decoRaw) return null;
  let raw = '';
  if (only.type === 'link') {
    const text = toText(only).trim();
    if (!text || text !== String(only.url || '').trim()) return null;
    raw = text;
  } else if (only.type === 'text') {
    raw = String(only.value || '').trim();
    if (!raw || /\s/.test(raw)) return null;
  } else {
    return null;
  }
  const video = parseVideoUrl(raw);
  if (!video) return null;
  return buildVideoNode(video.src);
}

function applyBlockquoteCite(node) {
  const children = node.children || [];
  if (!children.length) return;
  const last = children[children.length - 1];
  if (!last || last.type !== 'paragraph' || !Array.isArray(last.children) || !last.children.length) return;
  const lastInline = last.children[last.children.length - 1];
  if (!lastInline || lastInline.type !== 'text' || lastInline._decoRaw) return;
  const value = String(lastInline.value || '');
  const m = value.match(/(?:^|\n)[ \t]*(?:—|–|--)[ \t]+([^\n]+?)[ \t]*$/);
  if (!m) return;
  const citation = m[1].trim();
  if (!citation) return;
  const before = value.slice(0, m.index).replace(/[ \t]+$/, '');
  if (before) lastInline.value = before;
  else last.children.pop();
  if (!last.children.length) children.pop();
  children.push(hEl('footer', { className: ['d-cite'] }, [{ type: 'text', value: citation }]));
}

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
        if (child.type === 'containerDirective') {
          const name = String(child.name || '').toLowerCase();
          if (CONTAINER_NAMES.has(name)) {
            const replaced = transformContainer(child, name, source);
            if (replaced) {
              node.children.splice(i, 1, replaced);
              walkDirectives(replaced);
              continue;
            }
          }
          // 知らない名前・壊れた書き方は元の文字のまま残す
          const raw = restoreDirectiveSource(child, source);
          node.children.splice(i, 1, makeRawParagraph(raw));
          continue;
        }
        if (child.type === 'leafDirective') {
          // ::download / ::card は [表示名](URL) の形の段落として別途処理する。
          // ここに来るのは URL のない壊れた書き方や知らない名前なので、元の文字に戻す。
          const raw = restoreDirectiveSource(child, source);
          node.children.splice(i, 1, makeRawParagraph(raw));
          continue;
        }
        walkDirectives(child);
      }
    })(tree);

    // 1.5) 段落になるブロック（::download / ::card の記法、動画の URL、引用の出典）
    (function walkBlocks(node) {
      if (!node || !Array.isArray(node.children)) return;
      for (let i = 0; i < node.children.length; i++) {
        const child = node.children[i];
        if (!child) continue;
        if (child.type === 'paragraph') {
          if (child.children && child.children.length === 1 && child.children[0]._decoRaw) continue;
          const leaf = tryLeafParagraph(child, source);
          if (leaf) {
            node.children.splice(i, 1, leaf);
            i--;
            continue;
          }
          const video = tryVideoParagraph(child);
          if (video) {
            node.children.splice(i, 1, video);
            i--;
            continue;
          }
        }
        if (child.type === 'blockquote') applyBlockquoteCite(child);
        walkBlocks(child);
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
