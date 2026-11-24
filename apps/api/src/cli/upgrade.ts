/**
 * Install or upgrade to THIS release (roadmap O-7). Run from the new release's api/ folder with the installation's
 * .env — see docs/upgrade.md:
 *
 *   node --env-file=.env cli/upgrade.js start --manifest ~/uploads/sms-1.2.0.manifest.json
 *       Checks the signed manifest against this folder, runs the preflight (backup age, Node.js, database history),
 *       switches maintenance mode on and applies the database changes.
 *   (switch Setup Node.js App and public_html to the new folder, restart)
 *   node --env-file=.env cli/upgrade.js finish --url https://school.example.lk
 *       Checks the new release answers /api/v1/health, records the release and switches maintenance off.
 *   node --env-file=.env cli/upgrade.js status
 */
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { loadConfig } from '../config/env.js';
import { createDb } from '../db/client.js';
import { verifyManifest, verifyTree } from '../release/release.js';
import { TRUSTED_RELEASE_KEYS } from '../release/trusted-keys.js';
import { finishUpgrade, installedVersion, preflight, startUpgrade, upgradeState } from '../release/upgrade.js';
import { APP_VERSION } from '../version.js';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    manifest: { type: 'string' },
    url: { type: 'string' },
    'max-backup-age-hours': { type: 'string', default: '24' },
    'skip-verify': { type: 'boolean', default: false },
  },
});
const cmd = positionals[0];

/** Package root: <root>/api/cli/upgrade.js in a release. */
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
function releaseInfo(): { gitCommit: string | null } {
  const file = path.join(packageRoot, 'release.json');
  if (!existsSync(file)) return { gitCommit: null };
  return { gitCommit: (JSON.parse(readFileSync(file, 'utf8')) as { gitCommit?: string | null }).gitCommit ?? null };
}

function fail(message: string): never {
  console.error(`STOP  ${message}`);
  process.exit(1);
}

async function verifyThisFolder(manifestFile: string): Promise<void> {
  const signature = await readFile(`${manifestFile}.sig`, 'utf8').catch(() =>
    fail(`Signature file ${path.basename(manifestFile)}.sig is missing. Do not install an unsigned release.`),
  );
  const m = verifyManifest(await readFile(manifestFile), signature, [...TRUSTED_RELEASE_KEYS]);
  if (m.version !== APP_VERSION) fail(`The manifest is for ${m.version}, but this folder is release ${APP_VERSION}.`);
  const r = await verifyTree(m, packageRoot);
  const bad = [...r.changed, ...r.missing, ...r.extra];
  if (bad.length) fail(`This folder does not match the signed release (${bad.slice(0, 5).join(', ')}). Extract it again.`);
  console.log(`ok    Signature and all ${Object.keys(m.files).length} files verified (key ${m.keyId}).`);
}

async function checkHealth(baseUrl: string): Promise<void> {
  const url = `${baseUrl.replace(/\/+$/, '')}/api/v1/health`;
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      const body = (await res.json().catch(() => null)) as { status?: string } | null;
      if (res.ok && body?.status === 'ok') {
        console.log(`ok    ${url} is healthy.`);
        return;
      }
      console.log(`      ${url} answered ${res.status}; retrying…`);
    } catch (e) {
      console.log(`      ${url} not reachable (${(e as Error).message}); retrying…`);
    }
    await new Promise((r) => setTimeout(r, attempt * 3000));
  }
  fail(`${url} is not healthy. Maintenance mode stays on; check the app's logs, or switch back to the old folder.`);
}

const cfg = loadConfig();
const db = createDb(cfg);
try {
  if (cmd === 'start') {
    if (values.manifest) await verifyThisFolder(values.manifest);
    else if (cfg.NODE_ENV === 'production' && !values['skip-verify'])
      fail('Give --manifest <file> so the release can be verified before it changes the database.');
    else console.log('note  Release files not verified (no --manifest).');

    const pre = await preflight(db, { maxBackupAgeHours: Number(values['max-backup-age-hours']) });
    for (const n of pre.notes) console.log(`ok    ${n}`);
    if (pre.problems.length) fail(pre.problems.join('\n      '));

    const state = await startUpgrade(db, APP_VERSION).catch((e: Error) => fail(e.message));
    console.log(`ok    Maintenance mode is ON. Applied: ${state.applied.join(', ') || 'no database changes'}.`);
    console.log('Next: switch Setup Node.js App and public_html to this release, restart, then run');
    console.log('      node --env-file=.env cli/upgrade.js finish --url https://<school domain>');
  } else if (cmd === 'finish') {
    if (!values.url) fail('Give --url https://<school domain> so the new release can be checked before users return.');
    await checkHealth(values.url);
    await finishUpgrade(db, { version: APP_VERSION, gitCommit: releaseInfo().gitCommit }).catch((e: Error) => fail(e.message));
    console.log(`ok    Release ${APP_VERSION} recorded. Maintenance mode is OFF.`);
  } else if (cmd === 'status') {
    console.log(`This folder: release ${APP_VERSION}. Installed: ${(await installedVersion(db)) ?? 'not recorded'}.`);
    const state = await upgradeState(db);
    if (state)
      console.log(
        `Upgrade to ${state.version} started ${state.startedAt}; applied ${state.applied.join(', ') || 'nothing'}${state.failed ? `; FAILED: ${state.failed}` : ''}.`,
      );
    const history = await db.selectFrom('release_records').selectAll().orderBy('id', 'desc').limit(10).execute();
    for (const r of history) console.log(`  ${r.finished_at.toISOString()}  ${r.previous_version ?? '(new)'} -> ${r.version}`);
  } else {
    console.error('Usage: upgrade start --manifest <file> | finish --url <https://school> | status');
    process.exitCode = 2;
  }
} finally {
  await db.destroy();
}
