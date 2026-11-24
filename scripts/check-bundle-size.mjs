// Bundle-size budget for the web app (roadmap H-5: low-bandwidth schools, often on mobile data).
// Run after `npm run build`. Fails when the first page load or any lazily loaded screen grows past its budget.
//   node scripts/check-bundle-size.mjs
// Raise a budget only on purpose, in the same change that explains why.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const BUDGET_KB = {
  /** Everything the browser must fetch before the first screen: entry script, preloaded chunks and CSS (gzip). */
  initial: 200,
  /** Any one screen loaded on demand (gzip). */
  lazyChunk: 60,
};

const dist = path.resolve('apps/web/dist');
const html = readFileSync(path.join(dist, 'index.html'), 'utf8');
const initialFiles = new Set([...html.matchAll(/(?:src|href)="\/?([^"]+\.(?:js|css))"/g)].map((m) => m[1].replace(/^\.\//, '')));
const gz = (rel) => gzipSync(readFileSync(path.join(dist, rel))).length / 1024;

let initial = 0;
for (const f of initialFiles) initial += gz(f);

const problems = [];
const lazy = readdirSync(path.join(dist, 'assets'))
  .filter((f) => f.endsWith('.js') && !initialFiles.has(`assets/${f}`))
  .map((f) => ({ f, kb: gz(`assets/${f}`) }))
  .sort((a, b) => b.kb - a.kb);

console.log(`First load: ${initial.toFixed(1)} KB gzip (budget ${BUDGET_KB.initial} KB) from ${initialFiles.size} files`);
if (initial > BUDGET_KB.initial) problems.push(`first load is ${initial.toFixed(1)} KB gzip`);
console.log(`Largest on-demand chunks (budget ${BUDGET_KB.lazyChunk} KB each):`);
for (const { f, kb } of lazy.slice(0, 5)) console.log(`  ${kb.toFixed(1).padStart(6)} KB  ${f}`);
for (const { f, kb } of lazy) if (kb > BUDGET_KB.lazyChunk) problems.push(`${f} is ${kb.toFixed(1)} KB gzip`);

if (initialFiles.size === 0) problems.push('no scripts found in dist/index.html (did the build run?)');
if (problems.length) {
  console.error(`Bundle budget exceeded:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log('Bundle budget OK.');
