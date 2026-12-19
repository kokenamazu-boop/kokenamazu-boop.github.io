// @ts-check
import { defineConfig } from 'astro/config';
import remarkDirective from 'remark-directive';
import { remarkDeco } from './src/lib/remark-deco.mjs';

// https://astro.new/config
export default defineConfig({
  site: 'https://kokenamazu-boop.github.io',
  markdown: {
    remarkPlugins: [remarkDirective, remarkDeco],
  },
});
