/**
 * build.mjs — Production build: public/ → dist/
 *
 *   dist/index.html                  references hashed assets, preloads the main font
 *   dist/assets/app-<hash>.js        all JS modules + icons, bundled and minified
 *   dist/assets/main-<hash>.css      fonts + Tailwind + app.css, bundled and minified
 *   dist/assets/fonts/*-<hash>.woff2 self-hosted fonts
 *   dist/favicon.svg
 *
 * Filenames contain a content hash, so they can be cached "forever"
 * (see deploy/nginx.conf.example); index.html itself is never cached.
 *
 * Run `npm run build` (which regenerates fonts, icons and Tailwind first).
 *
 * Environment:
 *   MAP_TUBE_API_BASE  API base URL baked into the page (<meta name="map-tube-api">)
 *                      and allowed in the Content-Security-Policy.
 *                      Default: https://manwar.org:8443/api/map-tube
 *
 * GitHub Pages cannot send response headers, so the CSP is delivered as a
 * <meta http-equiv> tag instead. (frame-ancestors is not supported there.)
 */
import { build } from 'esbuild';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';

const OUT = 'dist';
const API_BASE = (process.env.MAP_TUBE_API_BASE || 'https://manwar.org:8443/api/map-tube').replace(/\/+$/, '');
const API_ORIGIN = new URL(API_BASE).origin;

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

// -----------------------------------------------------------------------------
// 1. Bundle JS and CSS
// -----------------------------------------------------------------------------
const result = await build({
    entryPoints: { app: 'public/js/app.js', main: 'public/css/main.css' },
    outdir: `${OUT}/assets`,
    entryNames: '[name]-[hash]',
    assetNames: 'fonts/[name]-[hash]',
    loader: { '.woff2': 'file' },
    bundle: true,
    minify: true,
    sourcemap: 'linked',
    format: 'esm',
    target: ['es2020', 'chrome90', 'firefox90', 'safari14'],
    legalComments: 'none',
    metafile: true,
    logLevel: 'warning'
});

const outputs = Object.keys(result.metafile.outputs);
const find = (re) => {
    const hit = outputs.find(f => re.test(f));
    if (!hit) throw new Error(`Build output not found: ${re}`);
    return hit.replace(`${OUT}/`, '');
};
const jsFile = find(/assets\/app-[A-Z0-9]+\.js$/);
const cssFile = find(/assets\/main-[A-Z0-9]+\.css$/);
const interFont = find(/assets\/fonts\/inter-latin-wght-normal-[A-Z0-9]+\.woff2$/);

// -----------------------------------------------------------------------------
// 2. Rewrite index.html to point at the hashed files
// -----------------------------------------------------------------------------
let html = readFileSync('public/index.html', 'utf8');

const swap = (from, to) => {
    if (!html.includes(from)) throw new Error(`index.html is missing: ${from}`);
    html = html.replace(from, to);
};

swap('<link rel="stylesheet" href="css/main.css">',
    `<link rel="preload" href="${interFont}" as="font" type="font/woff2" crossorigin>\n    <link rel="stylesheet" href="${cssFile}">`);
swap('<script type="module" src="js/app.js"></script>',
    `<script type="module" src="${jsFile}"></script>`);

// API base for this deployment
swap('<meta name="map-tube-api" content="">', `<meta name="map-tube-api" content="${API_BASE}">`);

// Content-Security-Policy: no inline scripts, nothing from third-party origins
// except the API. 'unsafe-inline' is only for style="" attributes.
const CSP = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src 'self' ${API_ORIGIN}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'"
].join('; ');
swap('<meta charset="UTF-8">', `<meta charset="UTF-8">\n    <meta http-equiv="Content-Security-Policy" content="${CSP}">`);

writeFileSync(`${OUT}/index.html`, html);
copyFileSync('public/favicon.svg', `${OUT}/favicon.svg`);
// Files GitHub Pages needs: the custom domain and "don't run Jekyll".
for (const extra of ['CNAME', '.nojekyll']) {
    if (existsSync(`public/${extra}`)) copyFileSync(`public/${extra}`, `${OUT}/${extra}`);
}

// -----------------------------------------------------------------------------
// 3. Report
// -----------------------------------------------------------------------------
const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
const walk = (dir) => readdirSync(dir, { withFileTypes: true })
    .flatMap(e => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));

console.log(`\nAPI base: ${API_BASE}\nBuilt dist/:`);
for (const file of walk(OUT).filter(f => !f.endsWith('.map')).sort()) {
    const raw = readFileSync(file);
    const gz = /\.(js|css|html|svg)$/.test(file) ? `  (${kb(gzipSync(raw).length)} gzip)` : '';
    console.log(`  ${file.padEnd(52)} ${kb(statSync(file).size).padStart(9)}${gz}`);
}
