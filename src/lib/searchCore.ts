export type SearchKind = 'p' | 'v' | 's';

export type SearchItem = {
  k: SearchKind;
  t: string;
  d: string;
  u: string;
  g?: string[];
  b?: string;
  e?: string;
  i?: string | null;
};

export const KIND_LABEL: Record<SearchKind, string> = {
  p: '記事',
  v: '動画',
  s: 'Scrapbox',
};

export const KIND_CLASS: Record<SearchKind, string> = {
  p: 'k-p',
  v: 'k-v',
  s: 'k-s',
};

const KIND_ORDER: Record<SearchKind, number> = { p: 0, v: 1, s: 2 };

// 検索用の正規化。大文字・小文字、全角・半角の英数字、ひらがな・カタカナを区別しない。
export function normalizeSearch(input: string): string {
  return String(input ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u30a1-\u30f6]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));
}

export function queryTerms(query: string): string[] {
  const out: string[] = [];
  for (const part of normalizeSearch(query).trim().split(/\s+/)) {
    if (part && !out.includes(part)) out.push(part);
  }
  return out;
}

export type SearchHit = {
  item: SearchItem;
  titleMatch: boolean;
  time: number;
  index: number;
};

// 記事 → 動画 → Scrapbox。同じ種類の中ではタイトル一致を先に、その次は新しい順。
export function searchItems(items: SearchItem[], query: string): SearchHit[] {
  const terms = queryTerms(query);
  if (!terms.length) return [];
  const hits: SearchHit[] = [];
  items.forEach((item, index) => {
    const title = normalizeSearch(item.t);
    let haystack = title;
    if (item.k === 'p') {
      haystack =
        title +
        '\u0000' +
        normalizeSearch((item.g ?? []).join(' ')) +
        '\u0000' +
        normalizeSearch(item.b ?? '');
    }
    if (!terms.every((term) => haystack.includes(term))) return;
    const titleMatch = terms.every((term) => title.includes(term));
    const parsed = Date.parse(item.d);
    hits.push({
      item,
      titleMatch,
      time: Number.isFinite(parsed) ? parsed : 0,
      index,
    });
  });
  hits.sort(
    (a, b) =>
      KIND_ORDER[a.item.k] - KIND_ORDER[b.item.k] ||
      (a.titleMatch === b.titleMatch ? 0 : a.titleMatch ? -1 : 1) ||
      b.time - a.time ||
      a.index - b.index,
  );
  return hits;
}

export function escapeHtml(value: string): string {
  return String(value).replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

const COMBINING = /[\u0300-\u036f\u3099\u309a\uff9e\uff9f]/;

type NormMapUnit = { s: number; e: number };

// 正規化した文字列の位置から、元の文字列の位置へ戻すための対応表。
// 半角カナ＋濁点のように 1 文字にまとまる組み合わせも 1 つのまとまりとして扱う。
function buildNormMap(text: string): { norm: string; map: NormMapUnit[] | null } {
  const cps = Array.from(text);
  const map: NormMapUnit[] = [];
  let offset = 0;
  let i = 0;
  let built = '';
  while (i < cps.length) {
    const start = offset;
    let group = cps[i];
    offset += cps[i].length;
    i++;
    const halfwidthKana = /[\uff66-\uff9d]/.test(group);
    while (i < cps.length) {
      const next = cps[i];
      if (COMBINING.test(next) || (halfwidthKana && /[\uff9e\uff9f]/.test(next))) {
        group += next;
        offset += next.length;
        i++;
      } else {
        break;
      }
    }
    const normGroup = normalizeSearch(group);
    built += normGroup;
    for (let k = 0; k < normGroup.length; k++) map.push({ s: start, e: offset });
  }
  const norm = normalizeSearch(text);
  return { norm, map: built === norm && map.length === norm.length ? map : null };
}

// タイトルの中で検索語に一致した部分を <mark> で囲む。元の文字はそのまま残す。
export function markTitle(text: string, queryOrTerms: string | string[]): string {
  const terms = Array.isArray(queryOrTerms) ? queryOrTerms : queryTerms(queryOrTerms);
  const active = terms.filter(Boolean);
  if (!active.length) return escapeHtml(text);
  const { norm, map } = buildNormMap(text);
  if (!map) return escapeHtml(text);

  const normRanges: Array<[number, number]> = [];
  for (const term of active) {
    let from = 0;
    while (from <= norm.length) {
      const at = norm.indexOf(term, from);
      if (at < 0) break;
      normRanges.push([at, at + term.length]);
      from = at + Math.max(1, term.length);
    }
  }
  if (!normRanges.length) return escapeHtml(text);
  normRanges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  const merged: Array<[number, number]> = [];
  for (const range of normRanges) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([range[0], range[1]]);
  }

  const origRanges: Array<[number, number]> = [];
  for (const [from, to] of merged) {
    const first = map[from];
    const last = map[Math.min(to - 1, map.length - 1)];
    if (!first || !last) continue;
    origRanges.push([first.s, last.e]);
  }
  origRanges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const mergedOrig: Array<[number, number]> = [];
  for (const range of origRanges) {
    const last = mergedOrig[mergedOrig.length - 1];
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else mergedOrig.push(range);
  }

  let out = '';
  let cursor = 0;
  for (const [from, to] of mergedOrig) {
    if (from > cursor) out += escapeHtml(text.slice(cursor, from));
    out += '<mark>' + escapeHtml(text.slice(from, to)) + '</mark>';
    cursor = Math.max(cursor, to);
  }
  if (cursor < text.length) out += escapeHtml(text.slice(cursor));
  return out;
}
