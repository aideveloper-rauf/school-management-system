import type { FastifyPluginAsync } from 'fastify';
import { sql } from 'kysely';
import { mfaDisableSchema, mfaEnableSchema, mfaSetupSchema, type MfaStatus } from '@sms/shared';
import type { Db } from '../../db/client.js';
import { recordAudit } from '../../lib/audit.js';
import { AppError, invalid, notFound } from '../../lib/errors.js';
import { verifyPassword } from '../../lib/password.js';
import { sha256Hex } from '../../lib/tokens.js';
import { newRecoveryCodes, newTotpSecret, normalizeRecoveryCode, otpauthUri, verifyTotp } from '../../lib/totp.js';
import { requireAuth, requirePermission, revokeSessions } from '../../plugins/auth.js';
import { routeId } from '../people/common.js';

/**
 * Two-step sign-in with an authenticator app (roadmap U-8). Optional for every account; recommended for school
 * administrators and principals. Setup proves the app works before it is switched on, and hands out ten one-time
 * recovery codes. Secrets and codes are never logged or put in audit metadata.
 */
const LIMIT = { rateLimit: { max: 10, timeWindow: '15 minutes' } };

export async function mfaStatus(db: Db, userId: number): Promise<MfaStatus> {
  const u = await db.selectFrom('users').select(['totp_secret', 'totp_enabled_at']).where('id', '=', userId).executeTakeFirstOrThrow();
  const left = await db
    .selectFrom('user_recovery_codes')
    .select(db.fn.countAll<number>().as('n'))
    .where('user_id', '=', userId)
    .where('used_at', 'is', null)
    .executeTakeFirstOrThrow();
  return {
    enabled: u.totp_secret !== null,
    enabledAt: u.totp_enabled_at ? new Date(u.totp_enabled_at).toISOString() : null,
    recoveryCodesLeft: u.totp_secret ? Number(left.n) : 0,
  };
}

/**
 * Check the second step at sign-in. Accepts a current authenticator code (not one already used) or an unused recovery
 * code, and records the use. Returns 'totp' | 'recovery', or null when the code is wrong.
 */
export async function verifySecondStep(db: Db, userId: number, code: string): Promise<'totp' | 'recovery' | null> {
  return db.transaction().execute(async (trx) => {
    const u = await trx
      .selectFrom('users')
      .select(['totp_secret', 'totp_last_step'])
      .where('id', '=', userId)
      .forUpdate()
      .executeTakeFirstOrThrow();
    if (!u.totp_secret) return null;
    const step = verifyTotp(u.totp_secret, code, { lastUsedStep: u.totp_last_step === null ? null : Number(u.totp_last_step) });
    if (step !== null) {
      await trx.updateTable('users').set({ totp_last_step: step }).where('id', '=', userId).execute();
      return 'totp';
    }
    const res = await trx
      .updateTable('user_recovery_codes')
      .set({ used_at: sql<Date>`CURRENT_TIMESTAMP` })
      .where('user_id', '=', userId)
      .where('code_hash', '=', sha256Hex(normalizeRecoveryCode(code)))
      .where('used_at', 'is', null)
      .executeTakeFirst();
    return Number(res.numUpdatedRows) === 1 ? 'recovery' : null;
  });
}

export async function hasSecondStep(db: Db, userId: number): Promise<boolean> {
  const u = await db.selectFrom('users').select('totp_secret').where('id', '=', userId).executeTakeFirst();
  return Boolean(u?.totp_secret);
}

async function checkPassword(db: Db, userId: number, password: string): Promise<void> {
  const u = await db.selectFrom('users').select('password_hash').where('id', '=', userId).executeTakeFirstOrThrow();
  if (!(await verifyPassword(password, u.password_hash))) throw invalid('password', 'errors.wrongCurrentPassword');
}

export const mfaRoutes: FastifyPluginAsync<{ db: Db }> = async (app, { db }) => {
  app.get('/auth/mfa', { preHandler: requireAuth }, async (req) => mfaStatus(db, req.auth!.user.id));

  /** Step 1: confirm the password, get a new secret to add to the authenticator app. Nothing is switched on yet. */
  app.post('/auth/mfa/setup', { preHandler: requireAuth, config: LIMIT }, async (req) => {
    const input = mfaSetupSchema.parse(req.body);
    const userId = req.auth!.user.id;
    await checkPassword(db, userId, input.password);
    if (await hasSecondStep(db, userId)) throw new AppError('CONFLICT', 'errors.mfaAlreadyOn');
    const secret = newTotpSecret();
    await db.updateTable('users').set({ totp_pending_secret: secret }).where('id', '=', userId).execute();
    const [user, school] = await Promise.all([
      db.selectFrom('users').select('identifier').where('id', '=', userId).executeTakeFirstOrThrow(),
      db.selectFrom('schools').select(['name', 'short_name']).executeTakeFirst(),
    ]);
    const issuer = school?.short_name || school?.name || 'School';
    return { secret, otpauthUri: otpauthUri(secret, user.identifier, issuer) };
  });

  /** Step 2: prove the app works with one code. Switches two-step on, signs out other sessions, returns recovery codes. */
  app.post('/auth/mfa/enable', { preHandler: requireAuth, config: LIMIT }, async (req) => {
    const input = mfaEnableSchema.parse(req.body);
    const userId = req.auth!.user.id;
    const codes = newRecoveryCodes();
    await db.transaction().execute(async (trx) => {
      const u = await trx
        .selectFrom('users')
        .select(['totp_pending_secret', 'totp_secret'])
        .where('id', '=', userId)
        .forUpdate()
        .executeTakeFirstOrThrow();
      if (u.totp_secret) throw new AppError('CONFLICT', 'errors.mfaAlreadyOn');
      if (!u.totp_pending_secret) throw new AppError('CONFLICT', 'errors.mfaNoSetup');
      const step = verifyTotp(u.totp_pending_secret, input.code);
      if (step === null) throw invalid('code', 'errors.mfaWrongCode');
      await trx
        .updateTable('users')
        .set({
          totp_secret: u.totp_pending_secret,
          totp_pending_secret: null,
          totp_enabled_at: sql<Date>`CURRENT_TIMESTAMP`,
          totp_last_step: step,
        })
        .where('id', '=', userId)
        .execute();
      await trx.deleteFrom('user_recovery_codes').where('user_id', '=', userId).execute();
      await trx
        .insertInto('user_recovery_codes')
        .values(codes.map((c) => ({ user_id: userId, code_hash: sha256Hex(normalizeRecoveryCode(c)) })))
        .execute();
      await revokeSessions(trx, userId, req.auth!.sessionHash);
      await recordAudit(trx, req, { action: 'auth.mfa_enabled', entityType: 'user', entityId: userId });
    });
    return { recoveryCodes: codes };
  });

  /** Switch two-step off (password required). */
  app.post('/auth/mfa/disable', { preHandler: requireAuth, config: LIMIT }, async (req) => {
    const input = mfaDisableSchema.parse(req.body);
    const userId = req.auth!.user.id;
    await checkPassword(db, userId, input.password);
    await db.transaction().execute(async (trx) => {
      await clearSecondStep(trx, userId);
      await recordAudit(trx, req, { action: 'auth.mfa_disabled', entityType: 'user', entityId: userId });
    });
    return { ok: true };
  });

  /** Administrator: reset two-step for someone who lost their phone and recovery codes. Signs them out everywhere. */
  app.post('/users/:id/mfa/reset', { preHandler: requirePermission('users.manage') }, async (req) => {
    const id = routeId(req);
    await db.transaction().execute(async (trx) => {
      const u = await trx.selectFrom('users').select(['id', 'totp_secret']).where('id', '=', id).executeTakeFirst();
      if (!u) throw notFound();
      if (!u.totp_secret) throw new AppError('CONFLICT', 'errors.mfaNotOn');
      await clearSecondStep(trx, id);
      await revokeSessions(trx, id);
      await recordAudit(trx, req, { action: 'user.mfa_reset', entityType: 'user', entityId: id });
    });
    return { ok: true };
  });
};

async function clearSecondStep(db: Db, userId: number): Promise<void> {
  await db
    .updateTable('users')
    .set({ totp_secret: null, totp_pending_secret: null, totp_enabled_at: null, totp_last_step: null })
    .where('id', '=', userId)
    .execute();
  await db.deleteFrom('user_recovery_codes').where('user_id', '=', userId).execute();
}
