import fs from 'node:fs';
import path from 'node:path';
import { visit, SKIP } from 'unist-util-visit';

// Shiki に渡す前に、ファイル名のない（言語だけの）コードブロックにも目印を付ける。
// これで「言語なし」と「言語あり・ファイル名なし」を見分けられる。
export const DECO_NO_NAME_META = '\u0000deco-no-name';

const COLOR_NAMES = new Set(['pink', 'blue', 'gray']);
const SIZE_NAMES = new Set(['tiny', 'small', 'big', 'bigger', 'huge']);
const IMAGE_SIZE_CLASSES = { '小': 'd-img-s', '中': 'd-img-m', '大': 'd-img-l' };
const BOX_TITLES = { memo: 'メモ', warn: '注意', danger: '警告' };
const CONTAINER_NAMES = new Set(['memo', 'warn', 'danger', 'steps', 'fold', 'compare', 'row', 'center']);
const LEAF_NAMES = new Set(['download', 'card', 'audio']);
const AUDIO_EXTS = new Set(['mp3', 'ogg', 'm4a', 'wav', 'oga', 'opus']);
const SITE_ORIGIN = 'https://kokenamazu-boop.github.io';
const EMBED_FETCH_TIMEOUT_MS = 8000;
// 1 回のビルド中は同じ URL を二度取りに行かない（失敗も含めて使い回す）
const embedFetchCache = new Map();

function hEl(tagName, properties, children) {
  return {
    type: 'decoElement',
    data: { hName: tagName, hProperties: properties || {} },
    children: children || [],
  };
}

function isExternalImageUrl(url) {
  return /^https?:\/\//i.test(String(url || '').trim());
}

function splitImageAltSize(alt) {
  const value = String(alt ?? '');
  const m = value.match(/^([\s\S]*)\|([小中大])$/);
  if (!m) return { alt: value, sizeClass: '' };
  return { alt: m[1], sizeClass: IMAGE_SIZE_CLASSES[m[2]] || '' };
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

function isAudioUrl(url) {
  const raw = String(url || '').trim();
  if (!raw || /\s/.test(raw)) return false;
  const m = raw.match(/^\/downloads\/[^?#]+\.([A-Za-z0-9]+)(?:[?#].*)?$/);
  return !!m && AUDIO_EXTS.has(m[1].toLowerCase());
}

function buildAudio(nameNodes, url) {
  return hEl('div', { className: ['d-audio'] }, [
    hEl('button', {
      type: 'button',
      className: ['d-au-play'],
      'aria-label': '再生',
    }, [
      hEl('svg', { viewBox: '0 0 18 18', 'aria-hidden': 'true', focusable: 'false' }, [
        hEl('path', { d: 'M5 2.5v13l11-6.5z' }, []),
      ]),
    ]),
    hEl('div', { className: ['d-au-main'] }, [
      hEl('span', { className: ['d-au-name'] }, nameNodes),
      hEl('div', { className: ['d-au-bar'] }, [
        hEl('input', {
          type: 'range',
          className: ['d-au-seek'],
          min: '0',
          max: '1000',
          step: '1',
          value: '0',
          'aria-label': '再生位置',
        }, []),
        hEl('span', { className: ['d-au-time'] }, [{ type: 'text', value: '0:00 / 0:00' }]),
      ]),
    ]),
    hEl('audio', {
      src: url,
      preload: 'metadata',
      controls: true,
    }, []),
  ]);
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
  if (host === 'i.gyazo.com') {
    if (u.search || u.hash) return null;
    const m = u.pathname.match(/^\/([A-Za-z0-9]+)\.mp4$/);
    if (!m) return null;
    return { provider: 'gyazo', src: `https://i.gyazo.com/${m[1]}.mp4` };
  }
  return null;
}

function buildVideoNode(video) {
  if (video.provider === 'gyazo') {
    return hEl('div', { className: ['d-gvideo'] }, [
      hEl('video', {
        src: video.src,
        controls: true,
        playsinline: true,
        preload: 'metadata',
      }, []),
    ]);
  }
  return hEl('div', { className: ['d-video'] }, [
    hEl('iframe', {
      src: video.src,
      loading: 'lazy',
      allowfullscreen: true,
      title: '動画',
    }, []),
  ]);
}

function fetchEmbedText(url, headers) {
  if (embedFetchCache.has(url)) return embedFetchCache.get(url);
  const promise = (async () => {
    let timer;
    let controller = null;
    try {
      controller = typeof AbortController === 'function' ? new AbortController() : null;
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
          try { if (controller) controller.abort(); } catch {}
          reject(new Error('embed fetch timeout'));
        }, EMBED_FETCH_TIMEOUT_MS);
      });
      const init = { headers: headers || {} };
      if (controller) init.signal = controller.signal;
      const res = await Promise.race([fetch(url, init), timeout]);
      if (!res || !res.ok) return null;
      const body = await Promise.race([res.text(), timeout]);
      return body == null ? '' : String(body);
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  })();
  embedFetchCache.set(url, promise);
  return promise;
}

function decodeHtmlEntities(value) {
  return String(value || '')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*34;/g, '"')
    .replace(/&#x0*22;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&#0*39;/g, "'")
    .replace(/&#x0*27;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

function parseBandcampProperties(html) {
  const tags = String(html || '').match(/<meta\b[^>]*>/gi) || [];
  for (const tag of tags) {
    if (!/\bname\s*=\s*(?:"bc-page-properties"|'bc-page-properties'|bc-page-properties)(?=[\s>])/i.test(tag)) continue;
    const m = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i);
    if (!m) continue;
    const raw = decodeHtmlEntities(m[1] ?? m[2] ?? m[3] ?? '');
    let props;
    try { props = JSON.parse(raw); } catch { continue; }
    const itemType = props && props.item_type;
    const itemId = props && props.item_id;
    if ((itemType === 'a' || itemType === 't') && /^\d+$/.test(String(itemId ?? ''))) {
      return { itemType, itemId: String(itemId) };
    }
  }
  return null;
}

function parseEmbedServiceUrl(raw) {
  const text = String(raw || '').trim();
  if (!text || /\s/.test(text)) return null;
  let u;
  try { u = new URL(text); } catch { return null; }
  if (u.protocol !== 'https:') return null;
  const host = u.hostname.toLowerCase();
  const p = u.pathname;

  if (host === 'adventar.org') {
    const m = p.match(/^\/calendars\/(\d+)\/?$/);
    if (!m) return null;
    return {
      service: 'adventar',
      kind: 'iframe',
      src: `https://adventar.org/calendars/${m[1]}/embed`,
      height: 362,
      title: 'Adventar',
      url: text,
    };
  }

  if (host === 'open.spotify.com') {
    const m = p.match(/^\/(?:intl-[a-z]{2}\/)?(track|album|playlist|episode|show|artist)\/([A-Za-z0-9]+)\/?$/i);
    if (!m) return null;
    const type = m[1].toLowerCase();
    return {
      service: 'spotify',
      kind: 'iframe',
      src: `https://open.spotify.com/embed/${type}/${m[2]}`,
      height: type === 'track' || type === 'episode' ? 152 : 352,
      title: 'Spotify',
      url: text,
    };
  }

  if (host === 'soundcloud.com') {
    const parts = p.split('/');
    if (parts[0] !== '') return null;
    const segs = parts.slice(1);
    if (segs.length && segs[segs.length - 1] === '') segs.pop();
    let isSet = false;
    if (segs.length === 2) {
      // /{ユーザー}/{曲}
    } else if (segs.length === 3 && segs[1] === 'sets') {
      isSet = true;
    } else {
      return null;
    }
    if (!segs.every((s) => /^[A-Za-z0-9._-]+$/.test(s))) return null;
    return {
      service: 'soundcloud',
      kind: 'iframe',
      src: `https://w.soundcloud.com/player/?url=${encodeURIComponent(text)}&color=%230d4f8c&show_comments=false`,
      height: isSet ? 300 : 166,
      title: 'SoundCloud',
      url: text,
    };
  }

  if (host === 'note.com') {
    const m = p.match(/^\/([A-Za-z0-9_]+)\/n\/(n[A-Za-z0-9]+)\/?$/);
    if (!m) return null;
    return {
      service: 'note',
      kind: 'iframe',
      src: `https://note.com/embed/notes/${m[2]}`,
      height: 226,
      title: 'note',
      url: text,
    };
  }

  if (host === 'x.com' || host === 'twitter.com') {
    const m = p.match(/^\/([A-Za-z0-9_]{1,15})\/status\/(\d+)\/?$/);
    if (!m) return null;
    return { service: 'x', kind: 'x', url: text };
  }

  const bc = host.match(/^([a-z0-9][a-z0-9-]*)\.bandcamp\.com$/i);
  if (bc && bc[1].toLowerCase() !== 'www') {
    const m = p.match(/^\/(album|track)\/([^/]+)\/?$/);
    if (!m) return null;
    return { service: 'bandcamp', kind: 'bandcamp', url: text, pageType: m[1] };
  }

  if (host === 'github.com') {
    const parts = p.split('/');
    if (parts[0] !== '') return null;
    const segs = parts.slice(1);
    if (segs.length && segs[segs.length - 1] === '') segs.pop();
    if (segs.length !== 2) return null;
    const [owner, repo] = segs;
    const ok = (s) => /^[A-Za-z0-9_.-]+$/.test(s) && s !== '.' && s !== '..';
    if (!ok(owner) || !ok(repo)) return null;
    return { service: 'github', kind: 'github', url: text, owner, repo };
  }

  return null;
}

function buildIframeEmbed(service, src, height, title) {
  return hEl('div', { className: ['d-embed', `d-embed-${service}`] }, [
    hEl('iframe', {
      src,
      width: '100%',
      height: String(height),
      loading: 'lazy',
      title: title || service,
      referrerpolicy: 'strict-origin-when-cross-origin',
    }, []),
  ]);
}

function buildXEmbed(url) {
  return hEl('div', { className: ['d-embed', 'd-embed-x'] }, [
    hEl('blockquote', { className: ['twitter-tweet'] }, [
      hEl('a', { href: url }, [{ type: 'text', value: url }]),
    ]),
  ]);
}

function buildGithubEmbed(info, url) {
  const children = [
    hEl('span', { className: ['d-gh-name'] }, [{ type: 'text', value: info.fullName }]),
  ];
  if (info.description) {
    children.push(hEl('span', { className: ['d-gh-desc'] }, [{ type: 'text', value: info.description }]));
  }
  const meta = [];
  if (info.language) {
    meta.push(hEl('span', { className: ['d-gh-lang'] }, [
      hEl('span', { className: ['d-gh-dot'], 'aria-hidden': 'true' }, []),
      { type: 'text', value: info.language },
    ]));
  }
  meta.push(hEl('span', { className: ['d-gh-stars'] }, [{ type: 'text', value: `★ ${info.stars}` }]));
  meta.push(hEl('span', { className: ['d-gh-forks'] }, [{ type: 'text', value: `Fork ${info.forks}` }]));
  children.push(hEl('span', { className: ['d-gh-meta'] }, meta));
  return hEl('a', {
    className: ['d-embed', 'd-embed-github'],
    href: url,
    target: '_blank',
    rel: 'noopener',
  }, children);
}

async function resolveEmbedNode(desc, url) {
  if (desc.kind === 'iframe') {
    return buildIframeEmbed(desc.service, desc.src, desc.height, desc.title);
  }
  if (desc.kind === 'x') return buildXEmbed(url);
  if (desc.kind === 'bandcamp') {
    const fallback = buildCard([{ type: 'text', value: url }], url);
    const html = await fetchEmbedText(url, {
      Accept: 'text/html',
      'User-Agent': 'kokenamazu-boop.github.io',
    });
    if (!html) return fallback;
    const props = parseBandcampProperties(html);
    if (!props) return fallback;
    const type = props.itemType === 'a' ? 'album' : 'track';
    const src = `https://bandcamp.com/EmbeddedPlayer/${type}=${props.itemId}/size=large/bgcol=ffffff/linkcol=0d4f8c/tracklist=false/artwork=small/transparent=true/`;
    const height = type === 'album' ? 470 : 120;
    return buildIframeEmbed('bandcamp', src, height, 'Bandcamp');
  }
  if (desc.kind === 'github') {
    const fallback = buildCard([{ type: 'text', value: url }], url);
    const apiUrl = `https://api.github.com/repos/${desc.owner}/${desc.repo}`;
    const body = await fetchEmbedText(apiUrl, {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'kokenamazu-boop.github.io',
    });
    if (!body) return fallback;
    let data;
    try { data = JSON.parse(body); } catch { return fallback; }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return fallback;
    const count = (v) => {
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
    };
    const info = {
      fullName: typeof data.full_name === 'string' && data.full_name.trim()
        ? data.full_name.trim()
        : `${desc.owner}/${desc.repo}`,
      description: typeof data.description === 'string' ? data.description.trim() : '',
      language: typeof data.language === 'string' ? data.language.trim() : '',
      stars: count(data.stargazers_count),
      forks: count(data.forks_count),
    };
    return buildGithubEmbed(info, url);
  }
  return null;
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
  if (name === 'center') {
    return hEl('div', { className: ['d-center'] }, rest);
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
      // 横並びの画像では大きさ指定を幅に反映しないが、説明の最後の印は alt から外す
      const alt = splitImageAltSize(img.alt).alt;
      const caption = alt.trim();
      const props = { src: img.url, alt };
      if (isExternalImageUrl(img.url)) {
        props.loading = 'lazy';
        props.decoding = 'async';
      }
      const children = [
        hEl('img', props, []),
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
  const m = String(ch[0].value || '').match(/^\s*::(download|card|audio)\s*$/);
  if (!m) return null;
  const kind = m[1];
  const link = ch[1];
  const url = String(link.url || '').trim();
  if (!url) {
    const raw = rawSource(node, source);
    return makeRawParagraph(raw || toText(node));
  }
  if (kind === 'audio' && !isAudioUrl(url)) return null;
  const labelNodes = Array.isArray(link.children) && link.children.length
    ? link.children
    : [{ type: 'text', value: url }];
  if (kind === 'audio') return buildAudio(labelNodes, url);
  return kind === 'download' ? buildDownload(labelNodes, url) : buildCard(labelNodes, url);
}

function standaloneUrlFromParagraph(node) {
  const ch = node.children || [];
  if (ch.length !== 1) return null;
  const only = ch[0];
  if (!only || only._decoRaw) return null;
  if (only.type === 'link') {
    const text = toText(only).trim();
    if (!text || text !== String(only.url || '').trim()) return null;
    return text;
  }
  if (only.type === 'text') {
    const raw = String(only.value || '').trim();
    if (!raw || /\s/.test(raw)) return null;
    return raw;
  }
  return null;
}

async function walkBlocks(node, source, state) {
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
      const rawUrl = standaloneUrlFromParagraph(child);
      if (rawUrl) {
        const video = parseVideoUrl(rawUrl);
        if (video) {
          node.children.splice(i, 1, buildVideoNode(video));
          i--;
          continue;
        }
        const embed = parseEmbedServiceUrl(rawUrl);
        if (embed) {
          const embedNode = await resolveEmbedNode(embed, rawUrl);
          if (embedNode) {
            if (embed.service === 'x') state.hasX = true;
            node.children.splice(i, 1, embedNode);
            i--;
            continue;
          }
        }
      }
    }
    if (child.type === 'blockquote') applyBlockquoteCite(child);
    await walkBlocks(child, source, state);
  }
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

const GAP_CONTAINER_NAMES = new Set(['memo', 'warn', 'danger', 'fold', 'center']);

/**
 * 続けて入れた空行（2つ目以降）を、本文1行ぶんの空きの印に変える remark プラグイン。
 * 元の本文の行を数え、コードブロックの中と本文の最後の空行は数えない。
 * 本文の先頭の空行は、前の段落がないので1行目から数える。
 * 印は空の段落 <p class="d-gap" aria-hidden="true"></p> で、高さは deco.css で本文1行ぶんにする。
 */
export function remarkBlankLines() {
  return (tree, file) => {
    const source = file && typeof file.value === 'string' ? file.value : null;
    if (!source) return;
    const lines = source.replace(/\r\n?/g, '\n').split('\n');
    const isBlank = (line) => /^[ \t]*$/.test(line);
    const codeRanges = [];
    visit(tree, 'code', (node) => {
      if (node.position && node.position.start && node.position.end &&
          typeof node.position.start.line === 'number' &&
          typeof node.position.end.line === 'number') {
        codeRanges.push([node.position.start.line, node.position.end.line]);
      }
    });
    const runs = [];
    for (let i = 0; i < lines.length; ) {
      if (!isBlank(lines[i])) { i++; continue; }
      let j = i;
      while (j < lines.length && isBlank(lines[j])) j++;
      const firstBlankLine = i + 1;
      const lastBlankLine = j;
      const atStart = i === 0;
      const atEnd = j >= lines.length;
      if (!atEnd) {
        const overlapsCode = codeRanges.some(([start, end]) => !(lastBlankLine < start || firstBlankLine > end));
        if (!overlapsCode) {
          const extra = atStart ? (j - i) : (j - i) - 1;
          if (extra > 0) {
            runs.push({
              prevLine: i,
              nextLine: j + 1,
              extra,
              atStart,
            });
          }
        }
      }
      i = j;
    }
    if (!runs.length) return;

    const gapNode = () => ({
      type: 'paragraph',
      data: { hProperties: { className: ['d-gap'], 'aria-hidden': 'true' } },
      children: [],
    });
    const hasPosition = (node) => node && node.position &&
      node.position.start && node.position.end &&
      typeof node.position.start.line === 'number' &&
      typeof node.position.end.line === 'number';
    const canContainGaps = (node) => {
      if (!node) return false;
      if (node.type === 'root') return true;
      if (node.type === 'containerDirective') {
        return GAP_CONTAINER_NAMES.has(String(node.name || '').toLowerCase());
      }
      return false;
    };
    const process = (node) => {
      if (!canContainGaps(node) || !Array.isArray(node.children)) return;
      for (const child of node.children) process(child);
      const insertions = new Map();
      for (const run of runs) {
        if (run.atStart) {
          if (node.type !== 'root') continue;
          const first = node.children[0];
          if (hasPosition(first) && first.position.start.line >= run.nextLine) {
            insertions.set(0, (insertions.get(0) || 0) + run.extra);
          }
          continue;
        }
        for (let k = 0; k < node.children.length - 1; k++) {
          const before = node.children[k];
          const after = node.children[k + 1];
          if (!hasPosition(before) || !hasPosition(after)) continue;
          if (before.position.end.line <= run.prevLine &&
              after.position.start.line >= run.nextLine) {
            insertions.set(k + 1, (insertions.get(k + 1) || 0) + run.extra);
            break;
          }
        }
      }
      if (!insertions.size) return;
      const next = [];
      for (let k = 0; k < node.children.length; k++) {
        if (insertions.has(k)) {
          const count = insertions.get(k);
          for (let t = 0; t < count; t++) next.push(gapNode());
        }
        next.push(node.children[k]);
      }
      node.children = next;
    };
    process(tree);
  };
}

/**
 * サイトの記事ページ用の remark プラグイン。
 * - remark-directive が作った :pink / :blue / :gray / :tiny / :small / :big / :bigger / :huge を HTML に変える
 * - 画像の説明の最後の |小 / |中 / |大 を画像の大きさのクラスに変える
 * - 知らないディレクティブは元の文字のまま残す
 * - == == / {|} / [[ ]] をテキストノードから変換する（コードの中は触らない）
 * - コードブロックの言語・ファイル名を後の Shiki でも扱えるよう印を付ける
 */
export function remarkDeco() {
  return async (tree, file) => {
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
        if (child.type === 'image') {
          const { alt, sizeClass } = splitImageAltSize(child.alt);
          const data = child.data || (child.data = {});
          if (sizeClass) {
            child.alt = alt;
            const hProperties = data.hProperties || (data.hProperties = {});
            const rawClass = hProperties.className;
            const classes = Array.isArray(rawClass)
              ? rawClass.slice()
              : (typeof rawClass === 'string' && rawClass ? rawClass.split(/\s+/).filter(Boolean) : []);
            if (!classes.includes(sizeClass)) classes.push(sizeClass);
            data.hProperties.className = classes;
          }
          if (isExternalImageUrl(child.url)) {
            const hProperties = data.hProperties || (data.hProperties = {});
            hProperties.loading = 'lazy';
            hProperties.decoding = 'async';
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
          if (SIZE_NAMES.has(name)) {
            child.data = {
              ...(child.data || {}),
              hName: name === 'small' ? 'small' : 'span',
              hProperties: { className: [`d-${name}`] },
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

    // 1.5) 段落になるブロック（::download / ::card の記法、動画・埋め込みの URL、引用の出典）
    const blockState = { hasX: false };
    await walkBlocks(tree, source, blockState);
    if (blockState.hasX) {
      // X の埋め込みがある記事だけ、公式ウィジェットを 1 回だけ読む
      tree.children.push(hEl('script', {
        src: 'https://platform.twitter.com/widgets.js',
        async: true,
        charset: 'utf-8',
      }, []));
    }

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

/**
 * 段落の中の 1 回の改行を break（<br>）に変える remark プラグイン。
 * text ノードだけを分けるので、コードブロック・インラインコードの中の改行はそのまま。
 */
export function remarkLineBreaks() {
  return (tree) => {
    visit(tree, 'text', (node, index, parent) => {
      if (!parent || typeof index !== 'number' || !Array.isArray(parent.children)) return;
      const value = String(node.value || '');
      if (!value.includes('\n')) return;
      const parts = value.split(/\r?\n/);
      const next = [];
      for (let i = 0; i < parts.length; i++) {
        if (parts[i]) next.push({ type: 'text', value: parts[i] });
        if (i < parts.length - 1) next.push({ type: 'break' });
      }
      if (!next.length) next.push({ type: 'text', value: '' });
      parent.children.splice(index, 1, ...next);
      return [SKIP, index + next.length];
    });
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
