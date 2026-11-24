import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { sql } from 'kysely';
import {
  ATTENDANCE_RISK,
  attendanceRiskQuerySchema,
  closeInterventionSchema,
  openInterventionSchema,
  type AttendanceStatus,
} from '@sms/shared';
import type { Db } from '../../db/client.js';
import { recordAudit } from '../../lib/audit.js';
import { AppError, notFound } from '../../lib/errors.js';
import { requirePermission } from '../../plugins/auth.js';
import { routeId, todayIn } from '../people/common.js';
import { assertCanAccessClass, taughtSectionIds } from '../people/scope.js';

/**
 * Attendance-risk indicators and interventions (roadmap X-2).
 *
 * The flag is a prompt for a human, never a decision: it is computed on request from saved registers (nothing about it
 * is stored), it is shown only to staff responsible for the student, and what happens next is a staff-recorded
 * intervention. Rules (ATTENDANCE_RISK): at least `minMarkedDays` marked days in the window, and either the attendance
 * rate is below `rate`% or the most recent `consecutiveAbsences` marked days are all absences. Excused days count
 * neither for nor against the student.
 *
 * Who: `attendance.correct` (principal) sees every class; `attendance.record.scoped` (teachers) see classes they teach
 * or are class teacher of. Out-of-scope students are NOT_FOUND. Notes stay in attendance_interventions, never in audit.
 */
const canUse = requirePermission('attendance.correct', 'attendance.record.scoped');

export type RiskReason = 'low_rate' | 'consecutive_absences';
export interface RiskAssessment {
  marked: number;
  attended: number;
  absent: number;
  excused: number;
  /** Present or late as a share of non-excused marked days; null when nothing counts. */
  rate: number | null;
  /** Unexcused absences in a row, counting back from the most recent marked day. */
  consecutiveAbsences: number;
  reasons: RiskReason[];
}

/** `statuses` in date order, oldest first. */
export function assessRisk(statuses: AttendanceStatus[], rules: typeof ATTENDANCE_RISK = ATTENDANCE_RISK): RiskAssessment {
  let attended = 0;
  let absent = 0;
  let excused = 0;
  for (const s of statuses) {
    if (s === 'present' || s === 'late') attended++;
    else if (s === 'absent') absent++;
    else excused++;
  }
  let consecutiveAbsences = 0;
  for (let i = statuses.length - 1; i >= 0; i--) {
    if (statuses[i] === 'excused') continue;
    if (statuses[i] !== 'absent') break;
    consecutiveAbsences++;
  }
  const counted = attended + absent;
  const rate = counted ? Math.round((attended / counted) * 1000) / 10 : null;
  const reasons: RiskReason[] = [];
  if (statuses.length >= rules.minMarkedDays) {
    if (rate !== null && rate < rules.rate) reasons.push('low_rate');
    if (consecutiveAbsences >= rules.consecutiveAbsences) reasons.push('consecutive_absences');
  }
  return { marked: statuses.length, attended, absent, excused, rate, consecutiveAbsences, reasons };
}

/** Throws NOT_FOUND unless the student is currently in a class this user may follow up. */
async function assertCanFollowUp(db: Db, req: FastifyRequest, studentId: number): Promise<void> {
  const auth = req.auth!;
  let q = db.selectFrom('student_profiles as s').select('s.id').where('s.id', '=', studentId);
  if (!auth.permissions.has('attendance.correct'))
    q = q.where((eb) =>
      eb.exists(
        eb
          .selectFrom('enrollments as e')
          .select('e.id')
          .whereRef('e.student_id', '=', 's.id')
          .where('e.ends_on', 'is', null)
          .where('e.class_section_id', 'in', taughtSectionIds(db, auth.user.id)),
      ),
    );
  if (!(await q.executeTakeFirst())) throw notFound();
}

export const attendanceRiskRoutes: FastifyPluginAsync<{ db: Db }> = async (app, { db }) => {
  /** Flagged students currently enrolled in the user's classes (or one class), with any open intervention. */
  app.get('/attendance/risk', { preHandler: canUse }, async (req) => {
    const q = attendanceRiskQuerySchema.parse(req.query);
    const auth = req.auth!;
    if (q.classSectionId) {
      if (auth.permissions.has('attendance.correct')) {
        const exists = await db.selectFrom('class_sections').select('id').where('id', '=', q.classSectionId).executeTakeFirst();
        if (!exists) throw notFound();
      } else await assertCanAccessClass(db, auth, q.classSectionId);
    }
    const tz = (await db.selectFrom('schools').select('timezone').executeTakeFirst())?.timezone ?? 'Asia/Colombo';
    const to = todayIn(tz);
    const fromDate = new Date(`${to}T00:00:00Z`);
    fromDate.setUTCDate(fromDate.getUTCDate() - q.days);
    const from = fromDate.toISOString().slice(0, 10);

    let students = db
      .selectFrom('enrollments as e')
      .innerJoin('student_profiles as s', 's.id', 'e.student_id')
      .innerJoin('class_sections as c', 'c.id', 'e.class_section_id')
      .innerJoin('grades as g', 'g.id', 'c.grade_id')
      .select(['s.id', 's.full_name', 's.admission_no', 'c.id as class_id', 'c.name as class_name', 'g.name as grade_name', 'g.level'])
      .where('e.ends_on', 'is', null)
      .where('s.status', '=', 'active');
    if (q.classSectionId) students = students.where('e.class_section_id', '=', q.classSectionId);
    if (!auth.permissions.has('attendance.correct'))
      students = students.where('e.class_section_id', 'in', taughtSectionIds(db, auth.user.id));
    const roster = await students.orderBy('g.level').orderBy('c.name').orderBy('s.full_name').execute();
    if (!roster.length) return { from, to, rules: ATTENDANCE_RISK, items: [] };

    const ids = roster.map((r) => r.id);
    const marks = await db
      .selectFrom('attendance_records as r')
      .innerJoin('attendance_sessions as a', 'a.id', 'r.session_id')
      .select(['r.student_id', 'r.status'])
      .where('r.student_id', 'in', ids)
      .where('a.session_date', '>=', from)
      .where('a.session_date', '<=', to)
      .orderBy('a.session_date')
      .execute();
    const byStudent = new Map<number, AttendanceStatus[]>();
    for (const m of marks) (byStudent.get(m.student_id) ?? byStudent.set(m.student_id, []).get(m.student_id)!).push(m.status);
    const open = await db
      .selectFrom('attendance_interventions')
      .select(['student_id', sql<number>`COUNT(*)`.as('n'), sql<Date>`MAX(opened_at)`.as('latest')])
      .where('student_id', 'in', ids)
      .where('status', '=', 'open')
      .groupBy('student_id')
      .execute();
    const openBy = new Map(open.map((o) => [o.student_id, o]));

    const items = roster
      .map((s) => ({ s, risk: assessRisk(byStudent.get(s.id) ?? []) }))
      .filter((x) => x.risk.reasons.length > 0)
      .map(({ s, risk }) => ({
        student: { id: s.id, fullName: s.full_name, admissionNo: s.admission_no },
        classSection: { id: s.class_id, name: s.class_name, gradeName: s.grade_name },
        ...risk,
        openInterventions: Number(openBy.get(s.id)?.n ?? 0),
        lastInterventionAt: openBy.get(s.id) ? new Date(openBy.get(s.id)!.latest).toISOString() : null,
      }));
    return { from, to, rules: ATTENDANCE_RISK, items };
  });

  app.get('/students/:id/interventions', { preHandler: canUse }, async (req) => {
    const id = routeId(req);
    await assertCanFollowUp(db, req, id);
    const rows = await db
      .selectFrom('attendance_interventions as i')
      .leftJoin('users as o', 'o.id', 'i.opened_by')
      .leftJoin('users as c', 'c.id', 'i.closed_by')
      .select([
        'i.id',
        'i.action',
        'i.note',
        'i.status',
        'i.outcome',
        'i.opened_at',
        'i.closed_at',
        'o.display_name as opened_by',
        'c.display_name as closed_by',
      ])
      .where('i.student_id', '=', id)
      .orderBy('i.opened_at', 'desc')
      .orderBy('i.id', 'desc')
      .execute();
    return {
      items: rows.map((r) => ({
        id: r.id,
        action: r.action,
        note: r.note,
        status: r.status,
        outcome: r.outcome,
        openedBy: r.opened_by,
        openedAt: new Date(r.opened_at).toISOString(),
        closedBy: r.closed_by,
        closedAt: r.closed_at ? new Date(r.closed_at).toISOString() : null,
      })),
    };
  });

  app.post('/students/:id/interventions', { preHandler: canUse }, async (req, reply) => {
    const id = routeId(req);
    const input = openInterventionSchema.parse(req.body);
    const newId = await db.transaction().execute(async (trx) => {
      await assertCanFollowUp(trx, req, id);
      const res = await trx
        .insertInto('attendance_interventions')
        .values({ student_id: id, action: input.action, note: input.note ?? null, opened_by: req.auth!.user.id })
        .executeTakeFirstOrThrow();
      const interventionId = Number(res.insertId);
      await recordAudit(trx, req, {
        action: 'attendance.intervention_opened',
        entityType: 'student',
        entityId: id,
        metadata: { interventionId, kind: input.action },
      });
      return interventionId;
    });
    return reply.status(201).send({ id: newId });
  });

  app.post('/interventions/:id/close', { preHandler: canUse }, async (req) => {
    const id = routeId(req);
    const input = closeInterventionSchema.parse(req.body);
    await db.transaction().execute(async (trx) => {
      const row = await trx
        .selectFrom('attendance_interventions')
        .select(['id', 'student_id', 'status'])
        .where('id', '=', id)
        .forUpdate()
        .executeTakeFirst();
      if (!row) throw notFound();
      await assertCanFollowUp(trx, req, row.student_id);
      if (row.status !== 'open') throw new AppError('CONFLICT', 'errors.interventionClosed');
      await trx
        .updateTable('attendance_interventions')
        .set({ status: 'closed', outcome: input.outcome ?? null, closed_by: req.auth!.user.id, closed_at: sql<Date>`CURRENT_TIMESTAMP` })
        .where('id', '=', id)
        .execute();
      await recordAudit(trx, req, {
        action: 'attendance.intervention_closed',
        entityType: 'student',
        entityId: row.student_id,
        metadata: { interventionId: id },
      });
    });
    return { ok: true };
  });
};
