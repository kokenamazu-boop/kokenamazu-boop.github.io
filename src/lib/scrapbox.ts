// Scrapbox（namanamanamazun）の公開ページをビルド時に取得する共通処理。
// 取得に失敗した場合は空の一覧を返す（呼び出し側はセクションごと出さない）。
export type SbPage = { title: string; updated: number; image: string | null };

export async function getSbPages(limit = 30): Promise<SbPage[]> {
  try {
    const res = await fetch(
      `https://scrapbox.io/api/pages/namanamanamazun?limit=${limit}&sort=updated`,
    );
    if (!res.ok) return [];
    const data = await res.json();
    return (data.pages as SbPage[])
      .slice()
      .sort((a, b) => b.updated - a.updated)
      .map((p) => ({
        ...p,
        // i.gyazo.com の URL は末尾の /raw が付くと画像として読めない形で返ってくることがあるため外す
        image:
          p.image && p.image.startsWith('https://i.gyazo.com/')
            ? p.image.replace(/\/raw$/, '')
            : p.image,
      }));
  } catch {
    return [];
  }
}

// 全ページ取得（/scrapbox/ の一覧用）。API は limit 最大1000件のため skip で分割して集める。
export async function getAllSbPages(): Promise<SbPage[]> {
  const all: SbPage[] = [];
  try {
    let total = Infinity;
    for (let skip = 0; all.length < total; skip += 1000) {
      const res = await fetch(
        `https://scrapbox.io/api/pages/namanamanamazun?limit=1000&skip=${skip}&sort=updated`,
      );
      if (!res.ok) break;
      const data = await res.json();
      total = typeof data.count === 'number' ? data.count : all.length;
      const chunk = (data.pages as SbPage[]) ?? [];
      if (chunk.length === 0) break;
      all.push(...chunk);
    }
  } catch {
    // 途中まで取れていればそれを返す
  }
  return all
    .slice()
    .sort((a, b) => b.updated - a.updated)
    .map((p) => ({
      ...p,
      image:
        p.image && p.image.startsWith('https://i.gyazo.com/')
          ? p.image.replace(/\/raw$/, '')
          : p.image,
    }));
}

export const sbUrl = (title: string) =>
  `https://scrapbox.io/namanamanamazun/${encodeURIComponent(title.replace(/ /g, '_'))}`;
