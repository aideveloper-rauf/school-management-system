import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../config/env.js';
import type { Db } from '../db/client.js';
import { checkDatabase, runHostCheck } from '../release/host-check.js';
import { freshDb } from './test-db.js';

let db: Db;
let cfg: AppConfig;
beforeAll(async () => {
  ({ db, cfg } = await freshDb());
});
afterAll(async () => {
  await db?.destroy();
});

describe('host check against a real database (H-1)', () => {
  it('passes every database check and removes its scratch tables', async () => {
    const r = await checkDatabase(db);
    const failed = r.filter((x) => x.status === 'fail');
    expect(failed).toEqual([]);
    expect(r.map((x) => x.name)).toEqual(
      expect.arrayContaining([
        'Database version',
        'InnoDB engine',
        'Foreign keys enforced',
        'SKIP LOCKED (job queue)',
        'Unicode (utf8mb4)',
      ]),
    );
    const { rows } = await sql<{ t: string }>`
      SELECT table_name AS t FROM information_schema.tables
      WHERE table_schema = DATABASE() AND table_name LIKE 'zz_host_check%'`.execute(db);
    expect(rows).toEqual([]);
  });

  it('runs the full gate', async () => {
    const r = await runHostCheck(cfg, db, { nodeVersion: '24.0.0' });
    expect(r.find((x) => x.name === 'Node.js version')!.status).toBe('ok');
    expect(r.some((x) => x.name.startsWith('Storage'))).toBe(true);
  });
});
