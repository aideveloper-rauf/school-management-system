/**
 * Build the public website (roadmap S-1, ADR 0010) into apps/site/dist: copies apps/site/src and fills in
 * {{PRODUCT}}, {{CONTACT_EMAIL}}, {{SECURITY_EMAIL}} and {{YEAR}} from apps/site/site.config.json.
 *
 *   npm run site:build            refuses while any value still says "TO CONFIRM" (a real build)
 *   npm run site:build -- --draft  builds anyway, for a local preview
 *
 * Upload apps/site/dist (including .htaccess) to the website's public_html. No server code is needed.
 */
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..', '..');
const src = path.join(root, 'apps/site/src');
const out = path.join(root, 'apps/site/dist');
const draft = process.argv.includes('--draft');

const config = JSON.parse(await readFile(path.join(root, 'apps/site/site.config.json'), 'utf8'));
const unconfirmed = Object.entries(config).filter(([, v]) => typeof v !== 'string' || v.startsWith('TO CONFIRM'));
if (unconfirmed.length && !draft) {
  console.error(`Site build FAILED: set ${unconfirmed.map(([k]) => k).join(', ')} in apps/site/site.config.json (or use --draft).`);
  process.exit(1);
}
const email = /^[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}$/i;
for (const k of ['contactEmail', 'securityEmail'])
  if (!draft && !email.test(config[k])) {
    console.error(`Site build FAILED: ${k} is not an email address.`);
    process.exit(1);
  }

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const values = {
  PRODUCT: esc(config.productName),
  CONTACT_EMAIL: esc(config.contactEmail),
  SECURITY_EMAIL: esc(config.securityEmail),
  YEAR: String(new Date().getFullYear()),
};

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await cp(src, out, { recursive: true });
for (const f of await readdir(out)) {
  if (!f.endsWith('.html')) continue;
  const file = path.join(out, f);
  const html = (await readFile(file, 'utf8')).replace(/\{\{(\w+)\}\}/g, (m, k) => {
    if (!(k in values)) throw new Error(`Unknown placeholder ${m} in ${f}`);
    return values[k];
  });
  await writeFile(file, html);
}
console.warn(`Site built in ${path.relative(root, out)}${draft ? ' (DRAFT: placeholders not confirmed)' : ''}.`);
