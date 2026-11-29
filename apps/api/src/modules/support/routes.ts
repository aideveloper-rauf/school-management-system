import type { FastifyPluginAsync } from 'fastify';
import { sql } from 'kysely';
import { SUPPORT_ROLE, createSupportGrantSchema, type SupportGrantItem, type SupportGrantStatus } from '@sms/shared';
import type { Db } from '../../db/client.js';
import { recordAudit } from '../../lib/audit.js';
import { AppError, invalid, notFound } from '../../lib/errors.js';
import { activeSupportGrant } from '../../lib/support.js';
import { requirePermission, revokeSessions } from '../../plugins/auth.js';
import { routeId } from '../people/common.js';

/**
 * Support access sessions (roadmap S-7, ADR 0007).
 *
 * - `support.manage` (school administrator, principal) approves a named support account for 1–72 hours with a reason,
 *   and can revoke it at any time. Revoking signs the support account out at once.
 * - A support account has the `support` role only, can sign in only while a grant is active, and every API request it
 *   makes is audited (auth plugin). Its permissions cover configuration and system state, not student records.
 * - The reason is free text and stays in support_grants; audit metadata holds ids and hours only.
 */
const canManage = requirePermission('support.manage');

function statusOf(r: { revoked_at: Date | null; expires_at: Date }): SupportGrantStatus {
  if (r.revoked_at) return 'revoked';
  return new Date(r.expires_at).getTime() > Date.now() ? 'active' : 'expired';
}

export const supportRoutes: FastifyPluginAsync<{ db: Db }> = async (app, { db }) => {
  app.get('/support/grants', { preHandler: canManage }, async (): Promise<{ items: SupportGrantItem[] }> => {
    const rows = await db
      .selectFrom('support_grants as g')
      .innerJoin('users as u', 'u.id', 'g.user_id')
      .leftJoin('users as gb', 'gb.id', 'g.granted_by')
      .leftJoin('users as rb', 'rb.id', 'g.revoked_by')
      .select([
        'g.id',
        'g.reason',
        'g.granted_at',
        'g.expires_at',
        'g.revoked_at',
        'u.id as user_id',
        'u.identifier',
        'u.display_name',
        'u.totp_enabled_at',
        'gb.display_name as granted_by_name',
        'rb.display_name as revoked_by_name',
      ])
      .orderBy('g.granted_at', 'desc')
      .orderBy('g.id', 'desc')
      .limit(100)
      .execute();

    const ids = rows.map((r) => String(r.id));
    const counts = new Map<string, number>();
    if (ids.length > 0) {
      const c = await db
        .selectFrom('audit_events')
        .select(['entity_id', sql<number>`COUNT(*)`.as('n')])
        .where('action', '=', 'support.request')
        .where('entity_type', '=', 'support_grant')
        .where('entity_id', 'in', ids)
        .groupBy('entity_id')
        .execute();
      for (const r of c) if (r.entity_id) counts.set(r.entity_id, Number(r.n));
    }

    return {
      items: rows.map((r) => ({
        id: r.id,
        user: { id: r.user_id, identifier: r.identifier, displayName: r.display_name, mfaEnabled: r.totp_enabled_at !== null },
        reason: r.reason,
        status: statusOf(r),
        grantedBy: r.granted_by_name ?? null,
        grantedAt: new Date(r.granted_at).toISOString(),
        expiresAt: new Date(r.expires_at).toISOString(),
        revokedBy: r.revoked_by_name ?? null,
        revokedAt: r.revoked_at ? new Date(r.revoked_at).toISOString() : null,
        requests: counts.get(String(r.id)) ?? 0,
      })),
    };
  });

  app.post('/support/grants', { preHandler: canManage }, async (req, reply) => {
    const input = createSupportGrantSchema.parse(req.body);
    const id = await db.transaction().execute(async (trx) => {
      // Lock the account row so two approvals for the same account cannot both succeed.
      const user = await trx.selectFrom('users').select(['id', 'status']).where('id', '=', input.userId).forUpdate().executeTakeFirst();
      if (!user) throw invalid('userId', 'errors.supportAccountRequired');
      const roles = (await trx.selectFrom('user_roles').select('role').where('user_id', '=', user.id).execute()).map((r) => r.role);
      if (!roles.includes(SUPPORT_ROLE)) throw invalid('userId', 'errors.supportAccountRequired');
      if (user.status === 'disabled') throw invalid('userId', 'errors.supportAccountDisabled');
      if (await activeSupportGrant(trx, user.id)) throw new AppError('CONFLICT', 'errors.supportAlreadyActive');

      const expiresAt = new Date(Date.now() + input.hours * 3600_000);
      const res = await trx
        .insertInto('support_grants')
        .values({ user_id: user.id, reason: input.reason, granted_by: req.auth!.user.id, expires_at: expiresAt })
        .executeTakeFirstOrThrow();
      const grantId = Number(res.insertId);
      await recordAudit(trx, req, {
        action: 'support.grant_created',
        entityType: 'support_grant',
        entityId: grantId,
        metadata: { userId: user.id, hours: input.hours },
      });
      return grantId;
    });
    return reply.status(201).send({ id });
  });

  app.post('/support/grants/:id/revoke', { preHandler: canManage }, async (req) => {
    const id = routeId(req);
    await db.transaction().execute(async (trx) => {
      const row = await trx
        .selectFrom('support_grants')
        .select(['id', 'user_id', 'revoked_at', 'expires_at'])
        .where('id', '=', id)
        .forUpdate()
        .executeTakeFirst();
      if (!row) throw notFound();
      if (statusOf(row) !== 'active') throw new AppError('CONFLICT', 'errors.supportNotActive');
      await trx
        .updateTable('support_grants')
        .set({ revoked_at: sql<Date>`UTC_TIMESTAMP()`, revoked_by: req.auth!.user.id })
        .where('id', '=', id)
        .execute();
      await revokeSessions(trx, row.user_id);
      await recordAudit(trx, req, {
        action: 'support.grant_revoked',
        entityType: 'support_grant',
        entityId: id,
        metadata: { userId: row.user_id },
      });
    });
    return { ok: true };
  });
};
