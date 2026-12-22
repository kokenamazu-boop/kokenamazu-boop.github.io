export type MenuLink = {
  label: string;
  href: string;
  /** サイトの外へのリンク（右に「外部 ↗」を出す） */
  external?: boolean;
};

export type MenuGroup = {
  title: string;
  items: MenuLink[];
};

// 右から出るメニューの項目。見出しを足すときはここに { title: '見出し', items: [...] } を追加する
// （items が0件の見出しは表示されない）。
export const menuGroups: MenuGroup[] = [
  {
    title: 'もっと見る',
    items: [
      { label: '動画', href: '/works/' },
      { label: '記事', href: '/tech/' },
      { label: 'Scrapbox', href: '/scrapbox/' },
    ],
  },
  {
    title: 'リンク',
    items: [
      { label: 'Scrapbox', href: 'https://scrapbox.io/namanamanamazun/', external: true },
      { label: 'X', href: 'https://x.com/namazun_2525', external: true },
      { label: 'GitHub', href: 'https://github.com/kokenamazu-boop', external: true },
    ],
  },
  {
    title: '便利ツール',
    items: [
      { label: '声の素材づくり', href: '/tools/voice/' },
      { label: '曲の BPM と調', href: '/tools/bpm/' },
    ],
  },
];
