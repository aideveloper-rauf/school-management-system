/**
 * Preflight before switching to a new release. Run from the NEW release's api/ folder with the
 * installation's environment (.env):
 *   node --env-file=.env cli/upgrade-check.js [--max-backup-age-hours 24]
 *
 * Exits non-zero when the upgrade must not go ahead. Writes nothing. `cli/upgrade.js start` runs the same checks.
 */
import { parseArgs } from 'node:util';
import { loadConfig } from '../config/env.js';
import { createDb } from '../db/client.js';
import { preflight } from '../release/upgrade.js';
import { APP_VERSION } from '../version.js';

const { values } = parseArgs({ options: { 'max-backup-age-hours': { type: 'string', default: '24' } } });
const db = createDb(loadConfig());
let result;
try {
  result = await preflight(db, { maxBackupAgeHours: Number(values['max-backup-age-hours']) });
} finally {
  await db.destroy();
}

console.log(`Upgrade check for release ${APP_VERSION}`);
for (const n of result.notes) console.log(`  ok    ${n}`);
for (const p of result.problems) console.log(`  STOP  ${p}`);
console.log(result.problems.length ? 'Result: do NOT upgrade yet.' : 'Result: ready to upgrade.');
if (result.problems.length) process.exitCode = 1;
