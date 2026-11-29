import type { FastifyPluginAsync } from 'fastify';
import { sql } from 'kysely';
import { z } from 'zod';
import type { AppConfig } from '../../config/env.js';
import type { Db } from '../../db/client.js';
import { enqueue } from '../../jobs/queue.js';
import { recordAudit } from '../../lib/audit.js';
import { AppError, invalid } from '../../lib/errors.js';
import { requirePermission } from '../../plugins/auth.js';
import { UPDATE_DOWNLOAD_JOB, checkForUpdates, queueDownloadState, readUpdateState } from '../../release/updates.js';

/**
 * Update check (roadmap S-4, ADR 0008). Reading the state needs ops.status.read; checking now and downloading need
 * ops.updates.manage (school administrator). A download is a queued job run by cron: it fetches and verifies the
 * release into private storage, and never installs it.
 */
const downloadSchema = z.object({ version: z.string().min(5).max(40) });

export const updateRoutes: FastifyPluginAsync<{ db: Db; config: AppConfig }> = async (app, { db, config }) => {
  app.get('/ops/updates', { preHandler: requirePermission('ops.status.read') }, async () => readUpdateState(db, config));

  app.post('/ops/updates/check', { preHandler: requirePermission('ops.updates.manage') }, async (req) => {
    if (!config.UPDATE_FEED_URL) throw new AppError('CONFLICT', 'errors.updatesNotConfigured');
    // A failed check is recorded in the state (shown on System status), so the response is the state either way.
    await checkForUpdates(db, config).catch(() => undefined);
    const state = await readUpdateState(db, config);
    await recordAudit(db, req, {
      action: 'release.update_checked',
      metadata: { latest: state.latest?.version ?? null, failed: state.error !== null },
    });
    return state;
  });

  app.post('/ops/updates/download', { preHandler: requirePermission('ops.updates.manage') }, async (req, reply) => {
    if (!config.UPDATE_FEED_URL) throw new AppError('CONFLICT', 'errors.updatesNotConfigured');
    const { version } = downloadSchema.parse(req.body);
    // One connection holds a named lock around check-and-enqueue, so two clicks cannot queue two downloads.
    await db.connection().execute(async (conn) => {
      const got = await sql<{ l: number | null }>`SELECT GET_LOCK('sms_update_download', 5) AS l`.execute(conn);
      if (Number(got.rows[0]?.l) !== 1) throw new AppError('CONFLICT', 'errors.updateQueued');
      try {
        const state = await readUpdateState(conn, config);
        if (state.latest?.version !== version) throw invalid('version', 'errors.updateNotLatest');
        if (state.download?.state === 'queued' && state.download.version === version) throw new AppError('CONFLICT', 'errors.updateQueued');
        await conn.transaction().execute(async (trx) => {
          await enqueue(trx, UPDATE_DOWNLOAD_JOB, { version }, { maxAttempts: 1 });
          await queueDownloadState(trx, version);
          await recordAudit(trx, req, { action: 'release.update_download_requested', metadata: { version } });
        });
      } finally {
        await sql`SELECT RELEASE_LOCK('sms_update_download')`.execute(conn);
      }
    });
    return reply.status(202).send(await readUpdateState(db, config));
  });
};
