import { defineConfig } from 'vite';

// Relative base so the static build works from any GitHub Pages sub-path.
export default defineConfig({
  base: './',
  // No source map: it only helps debugging and would add about 4 MB to the deployed site.
  build: { target: 'es2022', sourcemap: false },
});
