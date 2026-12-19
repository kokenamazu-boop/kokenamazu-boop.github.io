export type TagLabel = { text: string; overflow: boolean };

// 記事の子タグをラベル用に最大3個まで並べ、超える分は「+N」にする。
export function tagLabels(tags: string[] | undefined, max = 3): TagLabel[] {
  const list = cleanPostTags(tags);
  const labels: TagLabel[] = list.slice(0, max).map((text) => ({ text, overflow: false }));
  if (list.length > max) labels.push({ text: `+${list.length - max}`, overflow: true });
  return labels;
}

export function cleanPostTags(tags: string[] | undefined): string[] {
  const out: string[] = [];
  for (const raw of tags ?? []) {
    const t = String(raw ?? '').trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

export type PostTagCount = { name: string; count: number };

// 記事に付いているタグを件数付きで集める。
// 並びは tags.json（orderedTags）の順、その外のタグは最初に現れた順で後ろに置く。
export function collectPostTagCounts(
  tagLists: Array<string[] | undefined>,
  orderedTags: string[] = [],
): PostTagCount[] {
  const counts = new Map<string, number>();
  for (const tags of tagLists) {
    for (const t of cleanPostTags(tags)) {
      counts.set(t, (counts.get(t) ?? 0) + 1);
    }
  }
  const out: PostTagCount[] = [];
  const used = new Set<string>();
  for (const raw of orderedTags) {
    const t = String(raw ?? '').trim();
    if (!t || used.has(t) || !counts.has(t)) continue;
    out.push({ name: t, count: counts.get(t) ?? 0 });
    used.add(t);
  }
  for (const [name, count] of counts) {
    if (!used.has(name)) out.push({ name, count });
  }
  return out;
}

export function postTagHref(tag: string): string {
  return `/posts/?tag=${encodeURIComponent(tag)}`;
}
