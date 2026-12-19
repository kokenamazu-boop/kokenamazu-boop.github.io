export type TagLabel = { text: string; overflow: boolean };

// 記事の子タグをラベル用に最大3個まで並べ、超える分は「+N」にする。
export function tagLabels(tags: string[] | undefined, max = 3): TagLabel[] {
  const list = (tags ?? []).map((t) => t.trim()).filter(Boolean);
  const labels: TagLabel[] = list.slice(0, max).map((text) => ({ text, overflow: false }));
  if (list.length > max) labels.push({ text: `+${list.length - max}`, overflow: true });
  return labels;
}
