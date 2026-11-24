import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import type { Db } from '../db/client.js';
import { createMigrator } from '../db/migrator.js';
import { migrationProvider } from '../db/migrations/index.js';
import { maintenanceMessage, setMaintenance } from '../lib/maintenance.js';
import { finishUpgrade, installedVersion, nodeVersionSupported, preflight, startUpgrade, upgradeState } from '../release/upgrade.js';
import { freshDb } from './test-db.js';

let db: Db;
/** The newest migration: rolled back in beforeAll so the test has a database change to apply. */
const LATEST = Object.keys(await migrationProvider.getMigrations())
  .sort()
  .at(-1)!;

beforeAll(async () => {
  ({ db } = await freshDb());
  // Pretend the installation is one release behind: the newest database change is still to come.
  const { error } = await createMigrator(db).migrateDown();
  if (error) throw error;
});
afterAll(async () => {
  await setMaintenance(db, null);
  await db?.destroy();
});

const setBackup = (at: Date) =>
  db
    .insertInto('app_meta')
    .values({ meta_key: 'last_backup_at', meta_value: at.toISOString() })
    .onDuplicateKeyUpdate({ meta_value: at.toISOString() })
    .execute();

describe('upgrade (O-7)', () => {
  it('checks the Node.js version', () => {
    expect(nodeVersionSupported('22.12.0')).toBe(true);
    expect(nodeVersionSupported('22.11.0')).toBe(false);
    expect(nodeVersionSupported('23.1.0')).toBe(false);
    expect(nodeVersionSupported('24.0.0')).toBe(true);
  });

  it('preflight stops without a recent backup and lists pending database changes', async () => {
    let r = await preflight(db, { maxBackupAgeHours: 24, nodeVersion: '22.12.0' });
    expect(r.problems.join(' ')).toMatch(/No backup/);
    expect(r.pending).toEqual([LATEST]);

    await setBackup(new Date(Date.now() - 30 * 3600_000));
    r = await preflight(db, { maxBackupAgeHours: 24, nodeVersion: '22.12.0' });
    expect(r.problems.join(' ')).toMatch(/hours old/);

    await setBackup(new Date());
    r = await preflight(db, { maxBackupAgeHours: 24, nodeVersion: '22.12.0' });
    expect(r.problems).toEqual([]);
  });

  it('preflight refuses a database that is newer than the release', async () => {
    await sql`INSERT INTO schema_migrations (name, timestamp) VALUES ('9999_future', '2030-01-01T00:00:00.000Z')`.execute(db);
    try {
      const r = await preflight(db, { maxBackupAgeHours: 24, nodeVersion: '24.0.0' });
      expect(r.problems.join(' ')).toMatch(/newer than this release/);
    } finally {
      await sql`DELETE FROM schema_migrations WHERE name = '9999_future'`.execute(db);
    }
  });

  it('finish refuses when no upgrade was started', async () => {
    await expect(finishUpgrade(db, { version: '0.2.0', gitCommit: null })).rejects.toThrow(/No upgrade was started/);
  });

  it('start turns maintenance on and applies the database changes; finish records the release', async () => {
    const state = await startUpgrade(db, '0.2.0');
    expect(state.applied).toEqual([LATEST]);
    expect(await maintenanceMessage(db)).toMatch(/0\.2\.0/);
    expect((await upgradeState(db))?.version).toBe('0.2.0');

    await expect(finishUpgrade(db, { version: '0.3.0', gitCommit: null })).rejects.toThrow(/started upgrade is to 0\.2\.0/);

    await finishUpgrade(db, { version: '0.2.0', gitCommit: 'abc123' });
    expect(await maintenanceMessage(db)).toBeNull();
    expect(await upgradeState(db)).toBeNull();
    expect(await installedVersion(db)).toBe('0.2.0');
    const rec = await db.selectFrom('release_records').selectAll().executeTakeFirstOrThrow();
    expect(rec).toMatchObject({ version: '0.2.0', previous_version: null, git_commit: 'abc123' });
    expect(JSON.parse(rec.migrations_applied)).toEqual([LATEST]);
    const audit = await db.selectFrom('audit_events').select('action').where('entity_type', '=', 'release').execute();
    expect(audit.map((a) => a.action)).toEqual(['release.upgrade_started', 'release.installed']);
  });

  it('a second upgrade with no database changes records the previous version', async () => {
    const state = await startUpgrade(db, '0.2.1');
    expect(state.applied).toEqual([]);
    await finishUpgrade(db, { version: '0.2.1', gitCommit: null });
    const rec = await db.selectFrom('release_records').selectAll().orderBy('id', 'desc').executeTakeFirstOrThrow();
    expect(rec).toMatchObject({ version: '0.2.1', previous_version: '0.2.0' });
  });
});
