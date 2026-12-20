import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from './JellyGameWeb-main/JellyGameWeb-main/node_modules/vite/dist/node/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const jellySourceRoot = path.resolve(__dirname, '..', '..', 'JellyGameWeb-main');
const outDir = path.resolve(__dirname, 'jelly-v2-dist');

export default defineConfig({
  root: jellySourceRoot,
  cacheDir: path.resolve(__dirname, '.vite-jellyv2-cache'),
  publicDir: false,
  build: {
    outDir,
    emptyOutDir: true,
    copyPublicDir: false,
  },
});
