import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = (...p) => path.join(here, 'src', ...p);
const dist = (...p) => path.join(here, 'dist', ...p);
const rootEnv = (() => {
  try {
    return Object.fromEntries(fs.readFileSync(path.join(here, '..', '..', '.env'), 'utf8').split(/\r?\n/).flatMap((l) => {
      const m = l.match(/^\s*(WI_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      return m ? [[m[1], m[2].replace(/^(['"])(.*)\1$/, '$2')]] : [];
    }));
  } catch {
    return {};
  }
})();
const env = (k) => (process.env[k] || rootEnv[k] || '').trim();
const SITE_NAME = env('WI_SITE_NAME') || 'Inkwell';
const SITE_ID = SITE_NAME.toLowerCase().replace(/[^a-z0-9]+/g, '') || 'inkwell';
const SITE_FILE = SITE_NAME.replace(/[\s/\\?#%:]+/g, '_');
const SITE_URL = env('WI_PUBLIC_URL');
const PREFIX = /\btk-/g;
const prefixed = (text) => text.replace(PREFIX, `${SITE_ID}-`);

const TOOLS = fs.readdirSync(src('tools')).filter((f) => /^[a-z]+\.ts$/.test(f)).map((f) => f.slice(0, -3)).sort();

const stubs = {
  name: 'node-stubs',
  setup(b) {
    b.onResolve({ filter: /^(node:)?crypto$|^oauth-1\.0a$/ }, () => ({ path: src('shims', 'empty.ts') }));
    b.onResolve({ filter: /^(node:)?vm$/ }, () => ({ path: src('shims', 'vm.ts') }));
  },
};

const classPrefix = {
  name: 'class-prefix',
  setup(b) {
    const root = path.normalize(src()) + path.sep;
    b.onLoad({ filter: /\.(ts|css)$/ }, (args) => (path.normalize(args.path).startsWith(root) ? { contents: prefixed(fs.readFileSync(args.path, 'utf8')), loader: args.path.endsWith('.css') ? 'text' : 'ts' } : undefined));
  },
};

const banner = `/*! ${SITE_NAME} gadget · MIT licence${SITE_URL ? ` · ${SITE_URL}` : ''} */`;

const common = {
  bundle: true,
  format: 'iife',
  target: 'es2017',
  platform: 'browser',
  charset: 'utf8',
  legalComments: 'none',
  logLevel: 'warning',
  tsconfig: path.join(here, 'tsconfig.json'),
  alias: { '@wi/shared': path.join(here, '..', '..', 'packages', 'shared', 'src', 'index.ts') },
  define: { 'process.env': '{}', __WI_SITE_NAME__: JSON.stringify(SITE_NAME), __WI_SITE_URL__: JSON.stringify(SITE_URL) },
  inject: [src('shims', 'fetch.ts')],
  plugins: [stubs, classPrefix],
  loader: { '.css': 'text' },
  banner: { js: banner },
};

fs.rmSync(dist(), { recursive: true, force: true });
fs.mkdirSync(dist('tools'), { recursive: true });

const all = { contents: ["import { boot } from './core';", ...TOOLS.map((id) => `import './tools/${id}';`), 'boot(false);'].join('\n'), resolveDir: src(), loader: 'ts', sourcefile: 'entry-all.ts' };

const jobs = [
  { entryPoints: [src('entry-loader.ts')], outfile: dist(`${SITE_FILE}.js`), minify: true },
  { entryPoints: [src('entry-loader.ts')], outfile: dist(`${SITE_FILE}.readable.js`), minify: false },
  { stdin: all, outfile: dist(`${SITE_FILE}-all.js`), minify: true },
  { stdin: all, outfile: dist(`${SITE_FILE}-all.readable.js`), minify: false },
  ...TOOLS.map((id) => ({ entryPoints: [src('tools', `${id}.ts`)], outfile: dist('tools', `${id}.js`), minify: true, inject: [] })),
];

await Promise.all(jobs.map((j) => build({ ...common, ...j })));
fs.writeFileSync(dist(`${SITE_FILE}.css`), prefixed(fs.readFileSync(src('styles.css'), 'utf8')));
const size = (f) => `${(fs.statSync(f).size / 1024).toFixed(1)} KB`;
for (const f of ['.js', '-all.js', '-all.readable.js', '.css'].map((x) => SITE_FILE + x)) console.log(f.padEnd(26), size(dist(f)));
console.log(`tools/*.js`.padEnd(26), TOOLS.length, 'modules');
