import { mkdirSync, writeFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

/** Dev server only: the game's "mark this spot" list (M while driving) is written to artifacts/marks.json, so it can
    be read from disk as well as copied from the F1 panel. The built game has no server and keeps the list in the
    browser only. */
const marksFile = (): Plugin => ({
  name: 'marks-file',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use('/__marks', (req, res) => {
      if (req.method !== 'POST') { res.statusCode = 405; res.end(); return; }
      let body = '';
      req.on('data', (chunk: Buffer) => { if (body.length < 1e6) body += chunk.toString('utf8'); });
      req.on('end', () => {
        try {
          const marks = JSON.parse(body) as unknown;
          if (!Array.isArray(marks)) throw new Error('not a list');
          mkdirSync('artifacts', { recursive: true });
          writeFileSync('artifacts/marks.json', JSON.stringify(marks, null, 1));
          res.statusCode = 204;
        } catch {
          res.statusCode = 400;
        }
        res.end();
      });
    });
  },
});

// Relative base so the static build works from any GitHub Pages sub-path.
export default defineConfig({
  base: './',
  plugins: [marksFile()],
  // No source map: it only helps debugging and would add about 4 MB to the deployed site.
  build: { target: 'es2022', sourcemap: false },
});
