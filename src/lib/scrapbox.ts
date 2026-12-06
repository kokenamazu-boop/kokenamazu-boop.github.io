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

export const sbUrl = (title: string) =>
  `https://scrapbox.io/namanamanamazun/${encodeURIComponent(title.replace(/ /g, '_'))}`;
