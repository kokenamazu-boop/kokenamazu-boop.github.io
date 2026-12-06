import worksData from '../data/works.json';

export type NicoVideo = { id: string; title: string; date: Date; thumb: string };

export const nicoUrl = (id: string) => `https://www.nicovideo.jp/watch/${id}`;

// ニコニコの投稿動画から、works.json の show リストに入っているものだけを「作品」として返す。
// リストに無い動画はサイトに出ない。取得に失敗した場合は空で返す（サイト自体は通常どおり作る）。
export async function getNicoVideos(): Promise<NicoVideo[]> {
  let videos: NicoVideo[] = [];
  try {
    const res = await fetch(
      'https://nvapi.nicovideo.jp/v3/users/121561350/videos?sortKey=registeredAt&sortOrder=desc&pageSize=100&page=1',
      { headers: { 'X-Frontend-Id': '6', 'X-Frontend-Version': '0' } },
    );
    if (res.ok) {
      const data = await res.json();
      const show = new Set(worksData.show as string[]);
      videos = ((data.data?.items ?? []) as any[])
        .map((it) => it.essential)
        .filter((v) => v && show.has(v.id))
        .map((v) => ({
          id: v.id as string,
          title: v.title as string,
          date: new Date(v.registeredAt as string),
          thumb: (v.thumbnail?.largeUrl ?? v.thumbnail?.url ?? '') as string,
        }));
    }
  } catch {
    videos = [];
  }

  // 自分のアカウント以外で投稿された作品（合作の主催者アカウント等）も、
  // show リストに番号があれば getthumbinfo で拾って載せられるようにする。
  const listed = new Set(videos.map((v) => v.id));
  const extra = (worksData.show as string[]).filter((id) => !listed.has(id));
  for (const id of extra) {
    try {
      const res = await fetch(`https://ext.nicovideo.jp/api/getthumbinfo/${id}`);
      if (!res.ok) continue;
      const xml = await res.text();
      const pick = (tag: string) =>
        xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))?.[1]?.trim() ?? '';
      const title = pick('title');
      const thumb = pick('thumbnail_url');
      const date = new Date(pick('first_retrieve'));
      if (title && !Number.isNaN(date.getTime())) {
        videos.push({ id, title, date, thumb });
      }
    } catch {
      // 拾えなかった作品は出さない
    }
  }
  videos.sort((a, b) => b.date.getTime() - a.date.getTime());
  return videos;
}
