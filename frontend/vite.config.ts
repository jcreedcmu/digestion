import fs from 'node:fs';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

// In development, serves the D directory named by the DIGESTION_D environment variable at /d/.
function serveD(): Plugin {
  return {
    name: 'serve-d',
    configureServer(server) {
      const dir = process.env.DIGESTION_D;
      if (!dir) return;
      const root = path.resolve(dir);
      server.middlewares.use('/d', (req, res, next) => {
        const file = path.join(root, decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname));
        if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return next();
        res.setHeader('Content-Type', 'application/octet-stream');
        fs.createReadStream(file).pipe(res);
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), serveD()],
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
});
