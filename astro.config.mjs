// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'astro/config';
import remarkDirective from 'remark-directive';
import { remarkDeco, remarkLineBreaks, remarkBlankLines, rehypeDecoCode, DECO_NO_NAME_META } from './src/lib/remark-deco.mjs';

const WRITE_BUILD_ID_MARKER = '__WRITE_BUILD_ID__';

// 書く画面の版番号（ビルド ID）を dist に埋め込む
function writeVersionIntegration() {
  return {
    name: 'write-version',
    hooks: {
      'astro:build:done': async ({ dir }) => {
        const sha = (process.env.GITHUB_SHA || '').trim().slice(0, 12);
        const id = sha || Date.now().toString(36);
        const distDir = dir && dir.protocol === 'file:'
          ? decodeURIComponent(dir.pathname.replace(/^\/([A-Za-z]:)/, '$1'))
          : path.resolve('dist');
        const writeDir = path.join(distDir, 'write');
        const htmlPath = path.join(writeDir, 'index.html');
        // 目印は const WRITE_BUILD_ID の 1 か所だけを置き換える（比較用の目印は残す）
        const html = fs.readFileSync(htmlPath, 'utf8').replace(WRITE_BUILD_ID_MARKER, () => id);
        fs.mkdirSync(writeDir, { recursive: true });
        fs.writeFileSync(htmlPath, html);
        fs.writeFileSync(path.join(writeDir, 'version.json'), JSON.stringify({ v: id }) + '\n');
      },
    },
  };
}

// Shiki の色づけ結果に、コードブロックのファイル名（無ければ「言語だけ」の印）を残す
const keepCodeMeta = {
  pre(node) {
    const raw = this && this.options && this.options.meta && this.options.meta.__raw;
    node.properties = node.properties || {};
    if (typeof raw === 'string' && raw) {
      if (raw === DECO_NO_NAME_META) node.properties.dataCodeName = '';
      else node.properties.dataCodeName = raw;
    } else {
      node.properties.dataNoLang = '1';
    }
  },
};

// https://astro.new/config
export default defineConfig({
  site: 'https://kokenamazu-boop.github.io',
  integrations: [writeVersionIntegration()],
  markdown: {
    remarkPlugins: [remarkDirective, remarkBlankLines, remarkDeco, remarkLineBreaks],
    rehypePlugins: [rehypeDecoCode],
    shikiConfig: {
      transformers: [keepCodeMeta],
    },
  },
});
