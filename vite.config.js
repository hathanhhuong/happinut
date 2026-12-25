import { defineConfig } from 'vite';
import { resolve } from 'node:path';

const pages = ['index', 'shop', 'product', 'checkout', 'success', 'track', 'about', 'policy'];

export default defineConfig({
  build: {
    target: 'es2022', // cần cho top-level await
    rollupOptions: {
      input: Object.fromEntries(pages.map((p) => [p, resolve(import.meta.dirname, `${p}.html`)])),
    },
  },
});
