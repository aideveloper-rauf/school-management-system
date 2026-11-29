/**
 * Hosting compatibility gate (roadmap H-1). Run on the target cPanel account, from the app's
 * virtual-environment shell, with the installation's environment:
 *   node --env-file=.env cli/host-check.js [--outbound api.example.lk:443] [--markdown]
 *
 * Prints one line per check and exits non-zero if anything required fails. Creates and removes a
 * scratch file in STORAGE_DIR and BACKUP_DIR and two `zz_host_check_*` tables; nothing else is written.
 * `--markdown` prints a table to paste into docs/deployment.md. Cron, the panel's upload limit and
 * Passenger restarts cannot be measured from here: the output lists them as manual checks.
 */
import { parseArgs } from 'node:util';
import { loadConfig } from '../config/env.js';
import { createDb } from '../db/client.js';
import { runHostCheck } from '../release/host-check.js';
import { APP_VERSION } from '../version.js';

const { values } = parseArgs({
  options: { outbound: { type: 'string', multiple: true, default: [] }, markdown: { type: 'boolean', default: false } },
});
const cfg = loadConfig();
const db = createDb(cfg);
let results;
try {
  results = await runHostCheck(cfg, db, { outbound: values.outbound });
} finally {
  await db.destroy();
}

const manual = [
  'Cron: add the run-jobs job every 5 minutes, then confirm "Jobs" on System status shows a recent run.',
  'Upload limit: upload a 10 MB file to an assignment and confirm it succeeds through the panel proxy.',
  'Restart: restart the app in Setup Node.js App and confirm /api/v1/health answers within 30 seconds.',
  'Rewrites: open a page URL directly (without #) to test .htaccess; if it works, roadmap H-3 can proceed.',
];

if (values.markdown) {
  console.log(`| Check | Result | Detail |\n|---|---|---|`);
  for (const r of results) console.log(`| ${r.name} | ${r.status} | ${r.detail.replaceAll('|', '\\|')} |`);
  console.log(`\nMeasured with release ${APP_VERSION}, Node.js ${process.versions.node}, ${new Date().toISOString().slice(0, 10)}.`);
} else {
  console.log(`Host check for release ${APP_VERSION}`);
  for (const r of results) console.log(`  ${r.status.toUpperCase().padEnd(5)} ${r.name}: ${r.detail}`);
}
console.log('\nManual checks:');
for (const m of manual) console.log(`  - ${m}`);

const failed = results.filter((r) => r.status === 'fail').length;
const warned = results.filter((r) => r.status === 'warn').length;
console.log(
  `\nResult: ${failed ? `${failed} required check(s) FAILED` : 'all required checks passed'}${warned ? `, ${warned} warning(s)` : ''}.`,
);
if (failed) process.exitCode = 1;
