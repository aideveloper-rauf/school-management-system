import { randomBytes } from 'node:crypto';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { sql } from 'kysely';
import { z } from 'zod';
import type { AppConfig } from '../../config/env.js';
import type { Db } from '../../db/client.js';
import { recordAudit } from '../../lib/audit.js';
import { AppError, forbidden } from '../../lib/errors.js';
import { deleteStoredFile } from '../../lib/files.js';
import { hashPassword } from '../../lib/password.js';
import { requirePermission } from '../../plugins/auth.js';

/**
 * Retention review (Personal Data Protection Act No. 9 of 2022, s.9; ADR 0014).
 *
 * The school sets how many years it keeps records of students and staff after they leave (School settings). Records
 * past that period are LISTED here; a person chooses which to anonymise. Nothing happens automatically, and nothing
 * happens without a backup from the last 24 hours.
 *
 * Anonymising removes what identifies the person and keeps the rest, so statistics and history stay correct:
 * - names, date of birth, gender, contact details and identifiers are replaced or cleared;
 * - guardian links, consent records, pastoral notes, typed answers and uploaded work are removed;
 * - a linked sign-in account is disabled and stripped (new random password, no two-step secret, no sessions);
 * - attendance, marks and scores remain, attached to the anonymous record.
 * Released results and issued certificates are the school's permanent record and are NOT changed (results are
 * immutable by design). The privacy notice must say so.
 */
const KINDS = ['students', 'staff', 'guardians'] as const;
type Kind = (typeof KINDS)[number];
const PERMISSION = { students: 'students.manage', staff: 'staff.manage', guardians: 'guardians.link.manage' } as const;
const BACKUP_MAX_AGE_HOURS = 24;

const retentionSchema = z.object({
  studentYears: z.number().int().min(1).max(100).nullable(),
  staffYears: z.number().int().min(1).max(100).nullable(),
});
const anonymiseSchema = z.object({
  kind: z.enum(KINDS),
  ids: z.array(z.number().int().positive()).min(1).max(100),
  /** Typed by the person, so a stray click cannot do this. */
  confirm: z.literal('ANONYMISE'),
});

function assertMay(req: FastifyRequest, kind: Kind) {
  if (!req.auth!.permissions.has(PERMISSION[kind])) throw forbidden();
}

async function periods(db: Db) {
  const s = await db.selectFrom('schools').select(['retention_student_years', 'retention_staff_years']).executeTakeFirst();
  return { studentYears: s?.retention_student_years ?? null, staffYears: s?.retention_staff_years ?? null };
}

/** Records past the school's retention period, not yet anonymised. Empty while no period is set. */
export async function dueForReview(db: Db, kind: Kind) {
  const p = await periods(db);
  if (kind === 'students') {
    if (!p.studentYears) return [];
    return db
      .selectFrom('student_profiles')
      .select(['id', 'full_name as name', 'admission_no as ref', 'status', 'left_on as since'])
      .where('anonymised_at', 'is', null)
      .where('status', '!=', 'active')
      .where('left_on', 'is not', null)
      .where('left_on', '<=', sql<string>`DATE_SUB(CURRENT_DATE, INTERVAL ${p.studentYears} YEAR)`)
      .orderBy('left_on')
      .limit(500)
      .execute();
  }
  if (kind === 'staff') {
    if (!p.staffYears) return [];
    return db
      .selectFrom('staff_profiles')
      .select(['id', 'full_name as name', 'staff_no as ref', 'status', 'left_on as since'])
      .where('anonymised_at', 'is', null)
      .where('status', '=', 'left')
      .where('left_on', 'is not', null)
      .where('left_on', '<=', sql<string>`DATE_SUB(CURRENT_DATE, INTERVAL ${p.staffYears} YEAR)`)
      .orderBy('left_on')
      .limit(500)
      .execute();
  }
  // Guardians: no link to any student still on record, and on file longer than the student period.
  if (!p.studentYears) return [];
  return db
    .selectFrom('guardian_profiles as g')
    .select([
      'g.id',
      'g.full_name as name',
      sql<string | null>`NULL`.as('ref'),
      sql<string>`'unlinked'`.as('status'),
      sql<string>`DATE(g.created_at)`.as('since'),
    ])
    .where('g.anonymised_at', 'is', null)
    .where('g.created_at', '<=', sql<Date>`DATE_SUB(CURRENT_TIMESTAMP, INTERVAL ${p.studentYears} YEAR)`)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('student_guardians as sg')
            .innerJoin('student_profiles as s', 's.id', 'sg.student_id')
            .select('sg.student_id')
            .whereRef('sg.guardian_id', '=', 'g.id')
            .where('s.anonymised_at', 'is', null),
        ),
      ),
    )
    .orderBy('g.created_at')
    .limit(500)
    .execute();
}

/** Roles that belong to the kind of record being anonymised. */
const KIND_ROLES: Record<Kind, (role: string) => boolean> = {
  students: (r) => r === 'student',
  guardians: (r) => r === 'guardian',
  staff: (r) => r !== 'student' && r !== 'guardian',
};

/**
 * Deal with the sign-in account of an anonymised record (the profile's user_id is already cleared).
 * If the same account still serves another current profile (a teacher who is also a parent, say), keep the account and
 * remove only the roles that came with the anonymised record. Otherwise strip it: disabled, renamed, unusable
 * password, no second step, no sessions, links or roles.
 */
async function anonymiseUser(trx: Db, userId: number, kind: Kind) {
  const stillUsed = await Promise.all(
    (['student_profiles', 'staff_profiles', 'guardian_profiles'] as const).map((t) =>
      trx.selectFrom(t).select('id').where('user_id', '=', userId).where('anonymised_at', 'is', null).executeTakeFirst(),
    ),
  );
  if (stillUsed.some(Boolean)) {
    const roles = await trx.selectFrom('user_roles').select('role').where('user_id', '=', userId).execute();
    const drop = roles.map((r) => r.role).filter(KIND_ROLES[kind]);
    if (drop.length) await trx.deleteFrom('user_roles').where('user_id', '=', userId).where('role', 'in', drop).execute();
    return;
  }
  await trx
    .updateTable('users')
    .set({
      identifier: `anonymised-${userId}`,
      display_name: 'Anonymised',
      status: 'disabled',
      password_hash: await hashPassword(randomBytes(32).toString('base64url')),
      totp_secret: null,
      totp_pending_secret: null,
      totp_enabled_at: null,
      totp_last_step: null,
    })
    .where('id', '=', userId)
    .execute();
  for (const t of ['sessions', 'user_tokens', 'user_recovery_codes', 'user_roles'] as const)
    await trx.deleteFrom(t).where('user_id', '=', userId).execute();
}

async function anonymiseOne(trx: Db, kind: Kind, id: number, filesToDelete: string[]): Promise<boolean> {
  const due = (await dueForReview(trx, kind)).some((r) => r.id === id);
  if (!due) return false; // only records actually past the period, never anything else
  const now = new Date();
  if (kind === 'students') {
    const s = await trx.selectFrom('student_profiles').select('user_id').where('id', '=', id).executeTakeFirstOrThrow();
    await trx
      .updateTable('student_profiles')
      .set({
        full_name: 'Former student',
        name_with_initials: null,
        date_of_birth: null,
        gender: null,
        admission_no: `ANON-${id}`,
        user_id: null,
        anonymised_at: now,
      })
      .where('id', '=', id)
      .execute();
    await trx.deleteFrom('student_guardians').where('student_id', '=', id).execute();
    await trx.deleteFrom('consent_records').where('student_id', '=', id).execute();
    // Free text written about the student goes too (statuses, codes and dates stay).
    await trx.updateTable('attendance_interventions').set({ note: null, outcome: null }).where('student_id', '=', id).execute();
    await trx.updateTable('student_status_events').set({ note: null }).where('student_id', '=', id).execute();
    await trx.updateTable('enrollments').set({ end_reason: null }).where('student_id', '=', id).execute();
    await trx.updateTable('attendance_corrections').set({ reason: '[removed]' }).where('student_id', '=', id).execute();
    // Uploaded work and typed answers; scores and feedback-free rows stay for statistics.
    const files = await trx
      .selectFrom('submission_files as sf')
      .innerJoin('submissions as sub', 'sub.id', 'sf.submission_id')
      .innerJoin('stored_files as f', 'f.id', 'sf.file_id')
      .select(['f.id', 'f.storage_key'])
      .where('sub.student_id', '=', id)
      .execute();
    if (files.length) {
      await trx
        .deleteFrom('submission_files')
        .where(
          'file_id',
          'in',
          files.map((f) => f.id),
        )
        .execute();
      await trx
        .deleteFrom('stored_files')
        .where(
          'id',
          'in',
          files.map((f) => f.id),
        )
        .execute();
      filesToDelete.push(...files.map((f) => f.storage_key));
    }
    await trx.updateTable('submissions').set({ text_answer: null, feedback: null }).where('student_id', '=', id).execute();
    if (s.user_id) await anonymiseUser(trx, s.user_id, 'students');
  } else if (kind === 'staff') {
    const s = await trx.selectFrom('staff_profiles').select('user_id').where('id', '=', id).executeTakeFirstOrThrow();
    await trx
      .updateTable('staff_profiles')
      .set({
        full_name: 'Former staff member',
        name_with_initials: null,
        work_email: null,
        work_phone: null,
        staff_no: `ANON-${id}`,
        user_id: null,
        anonymised_at: now,
      })
      .where('id', '=', id)
      .execute();
    if (s.user_id) await anonymiseUser(trx, s.user_id, 'staff');
  } else {
    const g = await trx.selectFrom('guardian_profiles').select('user_id').where('id', '=', id).executeTakeFirstOrThrow();
    await trx
      .updateTable('guardian_profiles')
      .set({ full_name: 'Former guardian', phone: null, email: null, user_id: null, anonymised_at: now })
      .where('id', '=', id)
      .execute();
    await trx.deleteFrom('student_guardians').where('guardian_id', '=', id).execute();
    // Consent records keep pointing at the (now anonymous) guardian: they still show a guardian decided, not the child.
    if (g.user_id) await anonymiseUser(trx, g.user_id, 'guardians');
  }
  return true;
}

export const retentionRoutes: FastifyPluginAsync<{ db: Db; config: AppConfig }> = async (app, { db, config }) => {
  app.get('/school/retention', { preHandler: requirePermission('school.settings.read', 'students.manage', 'staff.manage') }, async () =>
    periods(db),
  );

  app.put('/school/retention', { preHandler: requirePermission('school.settings.manage') }, async (req) => {
    const input = retentionSchema.parse(req.body);
    await db.transaction().execute(async (trx) => {
      await trx
        .updateTable('schools')
        .set({ retention_student_years: input.studentYears, retention_staff_years: input.staffYears })
        .execute();
      await recordAudit(trx, req, {
        action: 'school.retention_updated',
        metadata: { studentYears: input.studentYears, staffYears: input.staffYears },
      });
    });
    return periods(db);
  });

  app.get('/retention/due', { preHandler: requirePermission('students.manage', 'staff.manage', 'guardians.link.manage') }, async (req) => {
    const kind = z.enum(KINDS).parse((req.query as { kind?: string }).kind);
    assertMay(req, kind);
    const last = (await db.selectFrom('app_meta').select('meta_value').where('meta_key', '=', 'last_backup_at').executeTakeFirst())
      ?.meta_value;
    return {
      periods: await periods(db),
      backupOk: Boolean(last && Date.now() - new Date(last).getTime() < BACKUP_MAX_AGE_HOURS * 3600_000),
      items: (await dueForReview(db, kind)).map((r) => ({
        id: r.id,
        name: r.name,
        ref: r.ref,
        status: r.status,
        since: r.since ? String(r.since).slice(0, 10) : null,
      })),
    };
  });

  app.post(
    '/retention/anonymise',
    { preHandler: requirePermission('students.manage', 'staff.manage', 'guardians.link.manage') },
    async (req) => {
      const input = anonymiseSchema.parse(req.body);
      assertMay(req, input.kind);
      const last = (await db.selectFrom('app_meta').select('meta_value').where('meta_key', '=', 'last_backup_at').executeTakeFirst())
        ?.meta_value;
      if (!last || Date.now() - new Date(last).getTime() >= BACKUP_MAX_AGE_HOURS * 3600_000)
        throw new AppError('CONFLICT', 'errors.retentionNeedsBackup');

      const filesToDelete: string[] = [];
      const done = await db.transaction().execute(async (trx) => {
        const ids: number[] = [];
        for (const id of input.ids) {
          if (await anonymiseOne(trx, input.kind, id, filesToDelete)) {
            ids.push(id);
            await recordAudit(trx, req, {
              action: 'privacy.anonymised',
              entityType: input.kind === 'students' ? 'student' : input.kind === 'staff' ? 'staff' : 'guardian',
              entityId: id,
            });
          }
        }
        return ids;
      });
      // Files go only after the database change is committed.
      for (const key of filesToDelete) await deleteStoredFile(config.STORAGE_DIR, key).catch(() => undefined);
      return { anonymised: done, skipped: input.ids.filter((i) => !done.includes(i)) };
    },
  );
};
