import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { packAssets } from './build/pack-assets.js';

// Relative base so the site works under a GitHub Pages project URL
// (https://<user>.github.io/<repo>/) as well as on a custom domain.
// Dev-only endpoint: the trainer's photo mode POSTs rendered PNGs here; they land in web/renders/.
const saveRenders = {
  name: 'save-renders',
  configureServer(server) {
    server.middlewares.use('/__render', (req, res) => {
      if (req.method !== 'POST') { res.statusCode = 405; return res.end(); }
      const name = (new URL(req.url, 'http://x').searchParams.get('name') || 'render').replace(/[^a-z0-9_-]/gi, '');
      const chunks = []; req.on('data', c => chunks.push(c));
      req.on('end', () => { const dir = resolve(import.meta.dirname, 'renders'); mkdirSync(dir, { recursive: true }); writeFileSync(resolve(dir, name + '.png'), Buffer.concat(chunks)); res.end('ok'); });
    });
  },
};

export default defineConfig({
  plugins: [saveRenders, packAssets()],
  base: './',
  build: {
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),        // Tormach PCNC 440 trainer (home)
        pump: resolve(import.meta.dirname, 'pump.html'),         // P-101 pump operator trainer
        research: resolve(import.meta.dirname, 'research.html'), // research prototype
      },
    },
  },
});
