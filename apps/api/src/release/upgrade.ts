import { sql } from 'kysely';
import type { Db } from '../db/client.js';
import { MIGRATION_TABLE, createMigrator } from '../db/migrator.js';
import { migrationProvider } from '../db/migrations/index.js';
import { recordAudit } from '../lib/audit.js';
import { setMaintenance } from '../lib/maintenance.js';
import { isMigrationPrefix } from './release.js';

/**
 * Install/upgrade steps (roadmap O-7) shared by cli/upgrade-check.ts and cli/upgrade.ts.
 * An upgrade is two commands because switching the cPanel app folder is a manual step in between:
 *   start  — preflight, maintenance on, apply database changes (state kept in app_meta `upgrade_in_progress`)
 *   finish — after the new release is serving and healthy: record the release, maintenance off
 */

const STATE_KEY = 'upgrade_in_progress';
const INSTALLED_KEY = 'installed_version';

export interface PreflightResult {
  problems: string[];
  notes: string[];
  /** Migrations this release will apply. */
  pending: string[];
}

export function nodeVersionSupported(version: string): boolean {
  const [major, minor] = version.split('.').map(Number) as [number, number];
  return major === 22 ? minor >= 12 : major >= 24;
}

async function appliedMigrations(db: Db): Promise<string[]> {
  const { rows } = await sql<{ name: string }>`
    SELECT table_name AS name FROM information_schema.tables
    WHERE table_schema = DATABASE() AND table_name = ${MIGRATION_TABLE}`.execute(db);
  if (!rows.length) return [];
  const applied = await sql<{ name: string }>`SELECT name FROM ${sql.table(MIGRATION_TABLE)} ORDER BY name`.execute(db);
  return applied.rows.map((r) => r.name);
}

export async function preflight(db: Db, opts: { maxBackupAgeHours: number; nodeVersion?: string; now?: Date }): Promise<PreflightResult> {
  const problems: string[] = [];
  const notes: string[] = [];
  let pending: string[] = [];
  const nodeVersion = opts.nodeVersion ?? process.versions.node;
  if (!nodeVersionSupported(nodeVersion))
    problems.push(`Node.js ${nodeVersion} is not supported; use 22.12+ or 24+ (set it in Setup Node.js App).`);

  try {
    await sql`SELECT 1`.execute(db);
    const releaseMigrations = Object.keys(await migrationProvider.getMigrations()).sort();
    // Read the table itself: Kysely's getMigrations() lists only migrations this release knows, so it would hide
    // changes made by a newer release.
    const applied = await appliedMigrations(db);
    const known = new Set(releaseMigrations);
    const unknown = applied.filter((m) => !known.has(m));
    if (unknown.length || !isMigrationPrefix(applied, releaseMigrations)) {
      problems.push(
        `The database is newer than this release (has ${unknown.join(', ') || 'a different history'}). Do not downgrade; install the newer release.`,
      );
    } else {
      pending = releaseMigrations.slice(applied.length);
      notes.push(pending.length ? `Database changes to apply: ${pending.join(', ')}` : 'No database changes in this upgrade.');
    }

    const last = await db.selectFrom('app_meta').select('meta_value').where('meta_key', '=', 'last_backup_at').executeTakeFirst();
    if (!last) problems.push('No backup has ever been made. Run the backup first (node cli/backup.js with the CURRENT release).');
    else {
      const ageHours = ((opts.now ?? new Date()).getTime() - new Date(last.meta_value).getTime()) / 3600_000;
      if (!(ageHours <= opts.maxBackupAgeHours))
        problems.push(`The last backup is ${ageHours.toFixed(1)} hours old. Make a fresh backup first.`);
      else notes.push(`Last backup ${ageHours.toFixed(1)} hours ago.`);
    }

    const state = await upgradeState(db);
    if (state) notes.push(`An upgrade to ${state.version} was started at ${state.startedAt} and not finished.`);
  } catch (e) {
    problems.push(`Cannot check the database: ${(e as Error).message}`);
  }
  return { problems, notes, pending };
}

export interface UpgradeState {
  version: string;
  startedAt: string;
  applied: string[];
  failed?: string;
}

export async function upgradeState(db: Db): Promise<UpgradeState | null> {
  const row = await db.selectFrom('app_meta').select('meta_value').where('meta_key', '=', STATE_KEY).executeTakeFirst();
  return row ? (JSON.parse(row.meta_value) as UpgradeState) : null;
}

async function writeMeta(db: Db, key: string, value: string): Promise<void> {
  await db.insertInto('app_meta').values({ meta_key: key, meta_value: value }).onDuplicateKeyUpdate({ meta_value: value }).execute();
}

export async function installedVersion(db: Db): Promise<string | null> {
  const row = await db.selectFrom('app_meta').select('meta_value').where('meta_key', '=', INSTALLED_KEY).executeTakeFirst();
  return row?.meta_value ?? null;
}

/**
 * Maintenance on, then apply this release's database changes. Leaves maintenance ON (also on failure: the operator
 * either fixes and re-runs `start`, or restores the backup). Throws when migrations fail.
 */
export async function startUpgrade(db: Db, version: string, now = new Date()): Promise<UpgradeState> {
  const previous = await upgradeState(db);
  const state: UpgradeState = {
    version,
    // A re-run after a failure keeps the original start time and what was already applied.
    startedAt: previous?.version === version ? previous.startedAt : now.toISOString(),
    applied: previous?.version === version ? previous.applied : [],
  };
  await setMaintenance(db, `The school system is being updated to version ${version}. Please try again shortly.`);
  await writeMeta(db, STATE_KEY, JSON.stringify(state));
  await recordAudit(db, null, { action: 'release.upgrade_started', entityType: 'release', entityId: version });

  const { error, results } = await createMigrator(db).migrateToLatest();
  state.applied.push(...(results ?? []).filter((r) => r.status === 'Success').map((r) => r.migrationName));
  if (error) {
    const failed = (results ?? []).find((r) => r.status === 'Error')?.migrationName ?? 'unknown';
    state.failed = `${failed}: ${error instanceof Error ? error.message : String(error)}`.slice(0, 400);
    await writeMeta(db, STATE_KEY, JSON.stringify(state));
    throw new Error(`Database change ${failed} failed. Maintenance mode stays on.`);
  }
  delete state.failed;
  await writeMeta(db, STATE_KEY, JSON.stringify(state));
  return state;
}

/** Record the finished install and switch maintenance off. Call only once the new release answers health checks. */
export async function finishUpgrade(db: Db, opts: { version: string; gitCommit: string | null }): Promise<void> {
  const state = await upgradeState(db);
  if (!state) throw new Error('No upgrade was started. Run "upgrade start" first.');
  if (state.version !== opts.version)
    throw new Error(
      `The started upgrade is to ${state.version}, but this release is ${opts.version}. Run "finish" from the ${state.version} folder.`,
    );
  if (state.failed) throw new Error(`The database changes failed (${state.failed}). Fix this or restore the backup.`);

  await db.transaction().execute(async (trx) => {
    const previous = await installedVersion(trx);
    await trx
      .insertInto('release_records')
      .values({
        version: state.version,
        previous_version: previous,
        git_commit: opts.gitCommit,
        migrations_applied: JSON.stringify(state.applied),
        started_at: new Date(state.startedAt),
      })
      .execute();
    await writeMeta(trx, INSTALLED_KEY, state.version);
    await trx.deleteFrom('app_meta').where('meta_key', '=', STATE_KEY).execute();
    await recordAudit(trx, null, {
      action: 'release.installed',
      entityType: 'release',
      entityId: state.version,
      metadata: { from: previous, migrations: state.applied.length },
    });
  });
  await setMaintenance(db, null);
}
