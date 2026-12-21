/**
 * Bundles the editor into a single self-contained HTML file (JsonEditor.html).
 *
 * Pipeline:
 *   1. Bundle Monaco's JSON language worker and base editor worker as standalone scripts.
 *   2. Bundle the app (Monaco + UI), injecting both worker sources as string constants
 *      (they are turned into Blob workers at runtime).
 *   3. Inline the generated CSS (incl. codicon font) and JS into src/template.html.
 */
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const root = import.meta.dirname;
const dist = resolve(root, 'dist');
mkdirSync(dist, { recursive: true });

const common = {
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['chrome110', 'edge110', 'firefox120', 'safari16'],
  charset: 'utf8',
  loader: { '.ttf': 'dataurl', '.woff2': 'dataurl' },
  logLevel: 'warning',
};

/* 1) Workers ---------------------------------------------------------- */
const monacoEsm = resolve(root, 'node_modules/monaco-editor/esm/vs');
await build({
  ...common,
  entryPoints: {
    'worker-base': resolve(monacoEsm, 'editor/editor.worker.js'),
    'worker-json': resolve(monacoEsm, 'language/json/json.worker.js'),
  },
  outdir: resolve(dist, 'workers'),
});

const workerBase = readFileSync(resolve(dist, 'workers/worker-base.js'), 'utf8');
const workerJson = readFileSync(resolve(dist, 'workers/worker-json.js'), 'utf8');

/* 2) Main application -------------------------------------------------- */
await build({
  ...common,
  entryPoints: [resolve(root, 'src/main.js')],
  outfile: resolve(dist, 'app.js'),
  define: {
    __WORKER_BASE__: JSON.stringify(workerBase),
    __WORKER_JSON__: JSON.stringify(workerJson),
  },
});

/* 3) Assemble single-file HTML ---------------------------------------- */
const css = readFileSync(resolve(dist, 'app.css'), 'utf8');
const app = readFileSync(resolve(dist, 'app.js'), 'utf8');
const template = readFileSync(resolve(root, 'src/template.html'), 'utf8');

const html = template
  .replace('/*__CSS__*/', () => css)
  .replace('/*__APP__*/', () => app);

const out = resolve(root, 'JsonEditor.html');
writeFileSync(out, html);

const mb = (Buffer.byteLength(html) / (1024 * 1024)).toFixed(2);
console.log(`Built ${out} (${mb} MB, fully self-contained)`);