// Bundles the browser playground into site/dist (deployed to GitHub Pages).
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync } from 'node:fs';

const out = 'site/dist';
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
await build({
  entryPoints: ['site/main.ts'],
  bundle: true,
  format: 'esm',
  target: 'es2022',
  minify: true,
  sourcemap: true,
  outfile: `${out}/main.js`,
  loader: { '.yaml': 'text' },
  logLevel: 'info',
});
cpSync('site/index.html', `${out}/index.html`);
cpSync('site/style.css', `${out}/style.css`);
