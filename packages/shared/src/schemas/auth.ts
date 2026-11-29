import { z } from 'zod';
import { LOCALES } from '../locales.js';
import { ROLES } from '../roles.js';

export const loginRequestSchema = z.object({
  /** Email or school-issued username. */
  identifier: z.string().trim().min(1).max(191),
  password: z.string().min(1).max(256),
  /** Two-step sign-in: a 6-digit authenticator code or a recovery code, sent after `errors.mfaRequired`. */
  code: z.string().trim().min(6).max(20).optional(),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

// Two-step sign-in (roadmap U-8)
export const mfaSetupSchema = z.object({ password: z.string().min(1).max(256) });
export const mfaEnableSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/),
});
export const mfaDisableSchema = z.object({ password: z.string().min(1).max(256) });
export interface MfaStatus {
  enabled: boolean;
  enabledAt: string | null;
  recoveryCodesLeft: number;
}

/** Minimum password policy for new/changed passwords. */
export const newPasswordSchema = z.string().min(10).max(256);

export const sessionUserSchema = z.object({
  id: z.number().int().positive(),
  displayName: z.string(),
  roles: z.array(z.enum(ROLES)),
  locale: z.enum(LOCALES),
});
export type SessionUser = z.infer<typeof sessionUserSchema>;

export interface SessionResponse {
  user: SessionUser;
  permissions: string[];
  csrfToken: string;
  /** True after an administrator set a temporary password; the UI must ask for a new one. */
  mustChangePassword: boolean;
  /** Support accounts only (S-7): when the school-approved access ends (ISO time); null for everyone else. */
  supportAccessUntil: string | null;
}
