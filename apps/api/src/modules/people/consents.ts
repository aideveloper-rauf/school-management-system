import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { sql } from 'kysely';
import {
  CHILD_AGE,
  createConsentPurposeSchema,
  familyConsentSchema,
  recordConsentSchema,
  updateConsentPurposeSchema,
  type ConsentEntry,
  type ConsentPurposeItem,
  type StudentConsents,
} from '@sms/shared';
import type { Db } from '../../db/client.js';
import { recordAudit } from '../../lib/audit.js';
import { AppError, invalid, notFound } from '../../lib/errors.js';
import { requirePermission } from '../../plugins/auth.js';
import { routeId, todayIn } from './common.js';
import { resolveFamilyStudent } from './scope.js';

/**
 * Consent records (Personal Data Protection Act No. 9 of 2022, Schedule I(a)/II(a), s.14; ADR 0013).
 *
 * - Purposes are the school's own ("Photos on the school website"), managed with school.settings.manage.
 * - The office records consent given or withdrawn (students.manage), naming the guardian who gave it.
 * - Families use the portal: a verified guardian for their child, or a student aged 16+ for themself. Under 16
 *   (s.56 "child") only a parent or guardian can consent; a student whose date of birth is unknown is treated as a child.
 * - Records are append-only; the newest row per student and purpose is the current status. Every change is audited
 *   (ids and status only).
 */
type Trx = Db;

const canSeeStudents = requirePermission('students.manage', 'students.read.all');
const familyConsentQuerySchema = z.object({ studentId: z.coerce.number().int().positive().optional() });

/** Age in whole years on today's date, or null without a date of birth. */
/** Age in whole years on `today` (YYYY-MM-DD, the school's local date), or null without a date of birth. */
export function ageOn(dateOfBirth: string | null, today: string): number | null {
  if (!dateOfBirth) return null;
  const [y, m, d] = dateOfBirth.split('-').map(Number) as [number, number, number];
  const [ty, tm, td] = today.split('-').map(Number) as [number, number, number];
  let age = ty - y;
  if (tm < m || (tm === m && td < d)) age -= 1;
  return age;
}
/** The school's local date: a birthday counts from local midnight, not UTC midnight. */
async function schoolToday(db: Trx): Promise<string> {
  const s = await db.selectFrom('schools').select('timezone').executeTakeFirst();
  return todayIn(s?.timezone ?? 'Asia/Colombo');
}
async function isChildOn(db: Trx, dob: string | null): Promise<boolean> {
  const age = ageOn(dob, await schoolToday(db));
  return age === null || age < CHILD_AGE;
}

async function entries(db: Trx, studentId: number): Promise<ConsentEntry[]> {
  const rows = await db
    .selectFrom('consent_records as r')
    .leftJoin('guardian_profiles as g', 'g.id', 'r.guardian_id')
    .leftJoin('users as u', 'u.id', 'r.recorded_by')
    .select([
      'r.id',
      'r.purpose_id',
      'r.status',
      'r.method',
      'r.decider',
      'r.recorded_at',
      'g.full_name as guardian_name',
      'u.display_name as recorder',
    ])
    .where('r.student_id', '=', studentId)
    .orderBy('r.id', 'desc')
    .execute();
  const student = await db.selectFrom('student_profiles').select('full_name').where('id', '=', studentId).executeTakeFirst();
  return rows.map((r) => ({
    id: r.id,
    purposeId: r.purpose_id,
    status: r.status,
    method: r.method,
    givenByKind: r.decider,
    // A guardian's decision is never shown as the student's, even if the guardian record is gone.
    givenBy: r.decider === 'student' ? (student?.full_name ?? null) : (r.guardian_name ?? null),
    recordedBy: r.recorder ?? null,
    recordedAt: new Date(r.recorded_at).toISOString(),
  }));
}

async function studentConsents(db: Trx, studentId: number, activeOnly: boolean): Promise<StudentConsents> {
  const student = await db.selectFrom('student_profiles').select('date_of_birth').where('id', '=', studentId).executeTakeFirst();
  if (!student) throw notFound();
  let purposes = db.selectFrom('consent_purposes').select(['id', 'name', 'description', 'is_active']).orderBy('name');
  if (activeOnly) purposes = purposes.where('is_active', '=', 1);
  const history = await entries(db, studentId);
  return {
    isChild: await isChildOn(db, student.date_of_birth),
    purposes: (await purposes.execute()).map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      isActive: Boolean(p.is_active),
      current: history.find((h) => h.purposeId === p.id) ?? null,
    })),
    history,
  };
}

async function record(
  db: Trx,
  req: Parameters<typeof recordAudit>[1],
  input: { studentId: number; purposeId: number; status: 'given' | 'withdrawn'; method: ConsentEntry['method']; guardianId: number | null },
): Promise<void> {
  const purpose = await db.selectFrom('consent_purposes').select(['id', 'is_active']).where('id', '=', input.purposeId).executeTakeFirst();
  if (!purpose) throw invalid('purposeId', 'errors.notFound');
  if (!purpose.is_active && input.status === 'given') throw invalid('purposeId', 'errors.consentPurposeInactive');
  await db
    .insertInto('consent_records')
    .values({
      student_id: input.studentId,
      purpose_id: input.purposeId,
      status: input.status,
      method: input.method,
      guardian_id: input.guardianId,
      decider: input.guardianId === null ? 'student' : 'guardian',
      recorded_by: req!.auth!.user.id,
    })
    .execute();
  await recordAudit(db, req, {
    action: 'consent.recorded',
    entityType: 'student',
    entityId: input.studentId,
    metadata: { purposeId: input.purposeId, status: input.status, method: input.method },
  });
}

export const consentRoutes: FastifyPluginAsync<{ db: Db }> = async (app, { db }) => {
  // ---- Purposes (school decisions) --------------------------------------------------------------------------
  app.get(
    '/consent-purposes',
    { preHandler: requirePermission('school.settings.read', 'students.manage', 'students.read.all') },
    async () => {
      const latest = db
        .selectFrom('consent_records')
        .select(({ fn }) => [fn.max('id').as('id')])
        .groupBy(['student_id', 'purpose_id']);
      const counts = await db
        .selectFrom('consent_records as r')
        .select(['r.purpose_id', 'r.status', sql<number>`COUNT(*)`.as('n')])
        .where('r.id', 'in', latest)
        .groupBy(['r.purpose_id', 'r.status'])
        .execute();
      const rows = await db.selectFrom('consent_purposes').selectAll().orderBy('is_active', 'desc').orderBy('name').execute();
      const items: ConsentPurposeItem[] = rows.map((p) => ({
        id: p.id,
        name: p.name,
        description: p.description,
        isActive: Boolean(p.is_active),
        counts: {
          given: Number(counts.find((c) => c.purpose_id === p.id && c.status === 'given')?.n ?? 0),
          withdrawn: Number(counts.find((c) => c.purpose_id === p.id && c.status === 'withdrawn')?.n ?? 0),
        },
      }));
      return { items };
    },
  );

  app.post('/consent-purposes', { preHandler: requirePermission('school.settings.manage') }, async (req, reply) => {
    const input = createConsentPurposeSchema.parse(req.body);
    const id = await db.transaction().execute(async (trx) => {
      const res = await trx
        .insertInto('consent_purposes')
        .values({ name: input.name, description: input.description })
        .executeTakeFirstOrThrow();
      const newId = Number(res.insertId);
      await recordAudit(trx, req, { action: 'consent.purpose_created', entityType: 'consent_purpose', entityId: newId });
      return newId;
    });
    return reply.status(201).send({ id });
  });

  app.patch('/consent-purposes/:id', { preHandler: requirePermission('school.settings.manage') }, async (req) => {
    const id = routeId(req);
    const input = updateConsentPurposeSchema.parse(req.body);
    await db.transaction().execute(async (trx) => {
      const res = await trx
        .updateTable('consent_purposes')
        .set({
          ...(input.name !== undefined && { name: input.name }),
          ...(input.description !== undefined && { description: input.description }),
          ...(input.isActive !== undefined && { is_active: input.isActive ? 1 : 0 }),
        })
        .where('id', '=', id)
        .executeTakeFirst();
      if (Number(res.numUpdatedRows) === 0) throw notFound();
      await recordAudit(trx, req, {
        action: 'consent.purpose_updated',
        entityType: 'consent_purpose',
        entityId: id,
        metadata: { fields: Object.keys(input) },
      });
    });
    return { ok: true };
  });

  /** Who currently has consent given or withdrawn for one purpose (e.g. before publishing photos). */
  app.get('/consent-purposes/:id/students', { preHandler: canSeeStudents }, async (req) => {
    const id = routeId(req);
    if (!(await db.selectFrom('consent_purposes').select('id').where('id', '=', id).executeTakeFirst())) throw notFound();
    const latest = db
      .selectFrom('consent_records')
      .select(({ fn }) => [fn.max('id').as('id')])
      .where('purpose_id', '=', id)
      .groupBy('student_id');
    const rows = await db
      .selectFrom('consent_records as r')
      .innerJoin('student_profiles as s', 's.id', 'r.student_id')
      .select(['s.id', 's.full_name', 's.admission_no', 'r.status', 'r.recorded_at'])
      .where('r.id', 'in', latest)
      .orderBy('s.full_name')
      .execute();
    return {
      items: rows.map((r) => ({
        student: { id: r.id, fullName: r.full_name, admissionNo: r.admission_no },
        status: r.status,
        since: new Date(r.recorded_at).toISOString(),
      })),
    };
  });

  // ---- Office ------------------------------------------------------------------------------------------------
  app.get('/students/:id/consents', { preHandler: canSeeStudents }, async (req) => studentConsents(db, routeId(req), false));

  app.post('/students/:id/consents', { preHandler: requirePermission('students.manage') }, async (req, reply) => {
    const studentId = routeId(req);
    const input = recordConsentSchema.parse(req.body);
    await db.transaction().execute(async (trx) => {
      const student = await trx
        .selectFrom('student_profiles')
        .select(['id', 'date_of_birth'])
        .where('id', '=', studentId)
        .executeTakeFirst();
      if (!student) throw notFound();
      if (input.guardianId !== null) {
        const link = await trx
          .selectFrom('student_guardians')
          .select('student_id')
          .where('student_id', '=', studentId)
          .where('guardian_id', '=', input.guardianId)
          // Only a guardian the school has verified can decide for the child (same rule as the family portal).
          .where('verification_status', '=', 'verified')
          .executeTakeFirst();
        if (!link) throw invalid('guardianId', 'errors.consentGuardianNotLinked');
      } else if (await isChildOn(trx, student.date_of_birth)) {
        throw invalid('guardianId', 'errors.consentChildNeedsGuardian');
      }
      await record(trx, req, { studentId, ...input });
    });
    return reply.status(201).send(await studentConsents(db, studentId, false));
  });

  // ---- Family portal -----------------------------------------------------------------------------------------
  app.get('/me/consents', { preHandler: requirePermission('self.profile.read') }, async (req) => {
    const q = familyConsentQuerySchema.parse(req.query);
    const studentId = await resolveFamilyStudent(db, req.auth!.user.id, q.studentId);
    if (studentId === null) throw notFound();
    const c = await studentConsents(db, studentId, true);
    // Families see their own decisions; staff names are not shown.
    return { ...c, history: c.history.map((h) => ({ ...h, recordedBy: null })) };
  });

  app.post('/me/consents', { preHandler: requirePermission('self.profile.read') }, async (req) => {
    const input = familyConsentSchema.parse(req.body);
    const userId = req.auth!.user.id;
    await db.transaction().execute(async (trx) => {
      if ((await resolveFamilyStudent(trx, userId, input.studentId)) === null) throw notFound();
      const student = await trx
        .selectFrom('student_profiles')
        .select(['user_id', 'date_of_birth'])
        .where('id', '=', input.studentId)
        .executeTakeFirstOrThrow();
      let guardianId: number | null = null;
      if (student.user_id === userId) {
        // The student themself: only once they are no longer a child under the Act.
        if (await isChildOn(trx, student.date_of_birth)) throw new AppError('FORBIDDEN', 'errors.consentChildNeedsGuardian');
      } else {
        const g = await trx.selectFrom('guardian_profiles').select('id').where('user_id', '=', userId).executeTakeFirst();
        if (!g) throw notFound();
        guardianId = g.id;
      }
      await record(trx, req, {
        studentId: input.studentId,
        purposeId: input.purposeId,
        status: input.status,
        method: 'portal',
        guardianId,
      });
    });
    return { ok: true };
  });
};
