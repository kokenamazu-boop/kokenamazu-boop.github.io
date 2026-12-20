// @ts-check
import { defineConfig } from 'astro/config';
import remarkDirective from 'remark-directive';
import { remarkDeco, remarkLineBreaks, remarkBlankLines, rehypeDecoCode, DECO_NO_NAME_META } from './src/lib/remark-deco.mjs';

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
  markdown: {
    remarkPlugins: [remarkDirective, remarkBlankLines, remarkDeco, remarkLineBreaks],
    rehypePlugins: [rehypeDecoCode],
    shikiConfig: {
      transformers: [keepCodeMeta],
    },
  },
});
