import { sql } from 'kysely';
import { SUPPORT_ROLE } from '@sms/shared';
import type { Db } from '../db/client.js';

/**
 * Support access (roadmap S-7, ADR 0007): a support account may act only while a school-approved grant is active.
 * Checked on every request (auth plugin) and at sign-in, so revoking or expiry takes effect immediately.
 */
export function isSupportAccount(roles: readonly string[]): boolean {
  return roles.includes(SUPPORT_ROLE);
}

/** The active grant for a user (latest expiry), or null. */
export async function activeSupportGrant(db: Db, userId: number): Promise<{ id: number; expiresAt: Date } | null> {
  const row = await db
    .selectFrom('support_grants')
    .select(['id', 'expires_at'])
    .where('user_id', '=', userId)
    .where('revoked_at', 'is', null)
    .where('expires_at', '>', sql<Date>`UTC_TIMESTAMP()`)
    .orderBy('expires_at', 'desc')
    .executeTakeFirst();
  return row ? { id: row.id, expiresAt: new Date(row.expires_at) } : null;
}
