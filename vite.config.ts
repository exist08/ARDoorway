import { defineConfig } from 'vite';
import { resolve } from 'node:path';
const headers = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' };
export default defineConfig({ base: './', server: { headers }, preview: { headers }, build: {
    target: 'es2022', chunkSizeWarningLimit: 1200,
    // the game, plus a plain text page so search engines have something to read
    rollupOptions: { input: { main: resolve(import.meta.dirname, 'index.html'), howToPlay: resolve(import.meta.dirname, 'how-to-play/index.html') } },
  } });
