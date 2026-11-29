import { z } from 'zod';
import { SUPPORT_GRANT_MAX_HOURS } from '../roles.js';

/**
 * Support access grants (roadmap S-7, ADR 0007). The school approves a named support account for a limited time and
 * a stated reason. The reason stays in support_grants; it is never copied into audit metadata or logs.
 */
export const createSupportGrantSchema = z.object({
  userId: z.number().int().positive(),
  hours: z.number().int().min(1).max(SUPPORT_GRANT_MAX_HOURS),
  reason: z.string().trim().min(5).max(500),
});
export type CreateSupportGrant = z.infer<typeof createSupportGrantSchema>;

export const SUPPORT_GRANT_STATUSES = ['active', 'expired', 'revoked'] as const;
export type SupportGrantStatus = (typeof SUPPORT_GRANT_STATUSES)[number];

export interface SupportGrantItem {
  id: number;
  user: { id: number; identifier: string; displayName: string; mfaEnabled: boolean };
  reason: string;
  status: SupportGrantStatus;
  grantedBy: string | null;
  grantedAt: string;
  expiresAt: string;
  revokedBy: string | null;
  revokedAt: string | null;
  /** API requests made under this grant (from the audit log). */
  requests: number;
}
