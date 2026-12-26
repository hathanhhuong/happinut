import { defineConfig } from 'vite';
import { resolve } from 'node:path';

const pages = ['index', 'shop', 'product', 'checkout', 'success', 'track', 'about', 'policy', 'admin'];

export default defineConfig({
  // GitHub Pages phục vụ web tại /happinut/ → workflow đặt BASE_PATH. Chạy local / Netlify thì là '/'.
  base: process.env.BASE_PATH || '/',
  build: {
    target: 'es2022', // cần cho top-level await
    rollupOptions: {
      input: Object.fromEntries(pages.map((p) => [p, resolve(import.meta.dirname, `${p}.html`)])),
    },
  },
});
