import fs from 'node:fs';
import path from 'node:path';
import { postThumb } from './postThumb';

export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;
export const OG_JPEG_QUALITY = 85;

const PUBLIC_DIR = path.resolve(process.cwd(), 'public');
const OG_DIR = path.join(PUBLIC_DIR, 'images', 'og');

export type OgFixedKind = 'top' | 'default';

// ユーザーがあとで置く画像（public/images/og/top|default .png or .jpg）を探す。.png を優先する。
export function findOgImagePath(kind: OgFixedKind): string | null {
  for (const ext of ['png', 'jpg']) {
    const name = `${kind}.${ext}`;
    try {
      if (fs.statSync(path.join(OG_DIR, name)).isFile()) return `/images/og/${name}`;
    } catch {
      // なければ次の拡張子へ
    }
  }
  return null;
}

// サイト内の /images/... 画像が public 内の実ファイルなら、その絶対パスを返す。
export function localPublicImageFile(url: string): string | null {
  const raw = String(url ?? '').trim();
  if (!raw.startsWith('/images/')) return null;
  const clean = raw.split(/[?#]/)[0];
  let rel: string;
  try {
    rel = decodeURIComponent(clean.slice(1));
  } catch {
    return null;
  }
  const full = path.resolve(PUBLIC_DIR, rel);
  if (full !== PUBLIC_DIR && !full.startsWith(PUBLIC_DIR + path.sep)) return null;
  try {
    if (fs.statSync(full).isFile()) return full;
  } catch {
    // 読めないファイルは対象外
  }
  return null;
}

type SharpLike = {
  (input: string): {
    metadata(): Promise<{ width?: number; height?: number }>;
    resize(width: number, height: number, options?: Record<string, unknown>): any;
  };
};

let sharpPromise: Promise<SharpLike | null> | null = null;

export function loadSharp(): Promise<SharpLike | null> {
  if (!sharpPromise) {
    sharpPromise = import('sharp')
      .then((mod: any) => (mod.default ?? mod) as SharpLike)
      .catch(() => null);
  }
  return sharpPromise;
}

const readableCache = new Map<string, Promise<boolean>>();

async function canReadImage(file: string): Promise<boolean> {
  const sharp = await loadSharp();
  if (!sharp) return false;
  try {
    const meta = await sharp(file).metadata();
    return Boolean(meta && meta.width && meta.height);
  } catch {
    return false;
  }
}

// /images/... のサムネイルをカード用 JPG にできるか（sharp が使えて画像が読めるか）を確かめる。
export function canMakePostOgJpg(thumb: string): Promise<boolean> {
  const file = localPublicImageFile(thumb);
  if (!file) return Promise.resolve(false);
  let cached = readableCache.get(file);
  if (!cached) {
    cached = canReadImage(file);
    readableCache.set(file, cached);
  }
  return cached;
}

// 記事のカード画像を決める。null の時は呼び出す側で共通の default 画像を使う。
export async function postOgImage(post: {
  id: string;
  data?: { image?: string };
  body?: string;
}): Promise<string | null> {
  const thumb = postThumb(post);
  if (!thumb) return null;
  if (/^https?:\/\//i.test(thumb)) return thumb;
  if (thumb.startsWith('/images/')) {
    if (await canMakePostOgJpg(thumb)) return `/og/posts/${post.id}.jpg`;
  }
  return thumb;
}
