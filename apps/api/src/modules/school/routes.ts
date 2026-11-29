import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { LOCALES } from '@sms/shared';
import type { Db } from '../../db/client.js';
import { recordAudit } from '../../lib/audit.js';
import { AppError } from '../../lib/errors.js';
import { requireAuth, requirePermission } from '../../plugins/auth.js';

const updateSchoolSchema = z
  .object({
    name: z.string().trim().min(2).max(191),
    shortName: z.string().trim().max(64).nullable(),
    defaultLocale: z.enum(LOCALES),
    timezone: z.string().min(1).max(64),
    aiEnabled: z.boolean(),
    healthReportingEnabled: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'At least one field is required');

/** Privacy notice and DPO contact (PDPA s.11, Schedule V, s.20(4)). Empty strings clear a field. */
const privacySchema = z.object({
  dpoName: z.string().trim().max(191).nullable(),
  dpoEmail: z.union([z.string().trim().toLowerCase().email().max(191), z.literal('')]).nullable(),
  dpoPhone: z.string().trim().max(40).nullable(),
  notice: z.string().trim().max(20_000).nullable(),
});
const blankToNull = (v: string | null) => (v === null || v === '' ? null : v);

export const schoolRoutes: FastifyPluginAsync<{ db: Db }> = async (app, { db }) => {
  /** Public: the school's privacy notice and Data Protection Officer contact, which the Act requires it to publish. */
  app.get('/school/privacy', { config: { public: true } }, async () => {
    const s = await db
      .selectFrom('schools')
      .select(['name', 'dpo_name', 'dpo_email', 'dpo_phone', 'privacy_notice', 'privacy_notice_updated_at'])
      .executeTakeFirst();
    if (!s) throw new AppError('SETUP_REQUIRED', 'errors.setupRequired');
    return {
      schoolName: s.name,
      dpo: s.dpo_name || s.dpo_email || s.dpo_phone ? { name: s.dpo_name, email: s.dpo_email, phone: s.dpo_phone } : null,
      notice: s.privacy_notice,
      updatedAt: s.privacy_notice_updated_at ? new Date(s.privacy_notice_updated_at).toISOString() : null,
    };
  });

  app.put('/school/privacy', { preHandler: requirePermission('school.settings.manage') }, async (req) => {
    const input = privacySchema.parse(req.body);
    const s = await db.selectFrom('schools').select(['id', 'privacy_notice']).executeTakeFirst();
    if (!s) throw new AppError('SETUP_REQUIRED', 'errors.setupRequired');
    const notice = blankToNull(input.notice);
    await db.transaction().execute(async (trx) => {
      await trx
        .updateTable('schools')
        .set({
          dpo_name: blankToNull(input.dpoName),
          dpo_email: blankToNull(input.dpoEmail),
          dpo_phone: blankToNull(input.dpoPhone),
          privacy_notice: notice,
          ...(notice !== s.privacy_notice && { privacy_notice_updated_at: new Date() }),
        })
        .where('id', '=', s.id)
        .execute();
      // Field names only: the notice text and contact details stay out of the audit log.
      await recordAudit(trx, req, {
        action: 'school.privacy_updated',
        entityType: 'school',
        entityId: s.id,
        metadata: { noticeChanged: notice !== s.privacy_notice },
      });
    });
    return { ok: true };
  });

  /**
   * Public branding for the sign-in pages: the school's name only (already public information).
   * Nothing about people, settings or configuration.
   */
  app.get('/school/branding', { config: { public: true } }, async () => {
    const s = await db.selectFrom('schools').select(['name', 'short_name']).executeTakeFirst();
    return { name: s?.name ?? null, shortName: s?.short_name ?? null };
  });

  app.get('/school', { preHandler: requireAuth }, async () => {
    const s = await db.selectFrom('schools').select(['name', 'short_name', 'default_locale', 'timezone', 'ai_enabled']).executeTakeFirst();
    if (!s) throw new AppError('SETUP_REQUIRED', 'errors.setupRequired');
    return {
      name: s.name,
      shortName: s.short_name,
      defaultLocale: s.default_locale,
      timezone: s.timezone,
      aiEnabled: Boolean(s.ai_enabled),
    };
  });

  app.patch('/school', { preHandler: requirePermission('school.settings.manage') }, async (req) => {
    const input = updateSchoolSchema.parse(req.body);
    const s = await db.selectFrom('schools').select('id').executeTakeFirst();
    if (!s) throw new AppError('SETUP_REQUIRED', 'errors.setupRequired');
    await db.transaction().execute(async (trx) => {
      await trx
        .updateTable('schools')
        .set({
          ...(input.name !== undefined && { name: input.name }),
          ...(input.shortName !== undefined && { short_name: input.shortName }),
          ...(input.defaultLocale !== undefined && { default_locale: input.defaultLocale }),
          ...(input.timezone !== undefined && { timezone: input.timezone }),
          ...(input.aiEnabled !== undefined && { ai_enabled: input.aiEnabled ? 1 : 0 }),
          ...(input.healthReportingEnabled !== undefined && { health_reporting_enabled: input.healthReportingEnabled ? 1 : 0 }),
        })
        .where('id', '=', s.id)
        .execute();
      await recordAudit(trx, req, {
        action: 'school.settings.updated',
        entityType: 'school',
        entityId: s.id,
        metadata: { fields: Object.keys(input) },
      });
    });
    return { ok: true };
  });
};
