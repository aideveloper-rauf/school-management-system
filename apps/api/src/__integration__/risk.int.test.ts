import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { CSRF_HEADER } from '@sms/shared';
import { buildApp } from '../app.js';
import type { Db } from '../db/client.js';
import { SESSION_COOKIE } from '../plugins/auth.js';
import { todayIn } from '../modules/people/common.js';
import { createUser, freshDb, testConfig } from './test-db.js';

/** Attendance-risk indicators and interventions (roadmap X-2). */

let db: Db;
let app: FastifyInstance;
const PASSWORD = 'correct-horse-battery';
type Client = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) => Promise<LightMyRequestResponse>;
let principal: Client;
let registrar: Client;
let teacher: Client;
let otherTeacher: Client;

async function signIn(identifier: string): Promise<Client> {
  const res = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { identifier, password: PASSWORD } });
  expect(res.statusCode, res.body).toBe(200);
  const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE)!.value;
  const csrf = res.json().csrfToken as string;
  return (method, url, payload) =>
    app.inject({
      method,
      url: `/api/v1${url}`,
      cookies: { [SESSION_COOKIE]: cookie },
      headers: { [CSRF_HEADER]: csrf },
      ...(payload !== undefined && { payload: payload as object }),
    });
}
const json = async (res: Promise<LightMyRequestResponse>, status = 200) => {
  const r = await res;
  expect(r.statusCode, r.body).toBe(status);
  return r.json();
};
const shift = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

const today = todayIn('Asia/Colombo');
let section: number;
let amal: number;
let bimal: number;
let chamari: number;

beforeAll(async () => {
  ({ db } = await freshDb());
  app = await buildApp({ config: testConfig(), db, logger: false });
  await db.insertInto('schools').values({ name: 'Test School', default_locale: 'en', timezone: 'Asia/Colombo' }).execute();
  await createUser(db, { identifier: 'admin@test.lk', password: PASSWORD, roles: ['school_admin'] });
  await createUser(db, { identifier: 'registrar@test.lk', password: PASSWORD, roles: ['registrar'] });
  await createUser(db, { identifier: 'principal@test.lk', password: PASSWORD, roles: ['principal'] });
  const teacherId = await createUser(db, { identifier: 'teacher@test.lk', password: PASSWORD, roles: ['teacher'] });
  await createUser(db, { identifier: 'teacher2@test.lk', password: PASSWORD, roles: ['teacher'] });
  const admin = await signIn('admin@test.lk');
  registrar = await signIn('registrar@test.lk');
  principal = await signIn('principal@test.lk');
  teacher = await signIn('teacher@test.lk');
  otherTeacher = await signIn('teacher2@test.lk');

  const yearStart = shift(today, -120);
  const year = (
    await json(admin('POST', '/academic-years', { label: 'Y', startsOn: yearStart, endsOn: shift(today, 120), isCurrent: true }), 201)
  ).id;
  const grade = (await json(admin('POST', '/grades', { name: 'Grade 6', level: 6 }), 201)).id;
  section = (await json(admin('POST', '/class-sections', { academicYearId: year, gradeId: grade, name: 'A' }), 201)).id;
  const staff = (await json(admin('POST', '/staff', { staffNo: 'T1', fullName: 'Class Teacher', userId: teacherId }), 201)).id;
  await json(admin('PUT', `/class-sections/${section}/class-teacher`, { staffId: staff }));
  const ids: number[] = [];
  for (const [i, name] of ['Amal', 'Bimal', 'Chamari'].entries())
    ids.push(
      (
        await json(
          registrar('POST', '/students', { admissionNo: `S${i}`, fullName: name, admittedOn: yearStart, classSectionId: section }),
          201,
        )
      ).id,
    );
  [amal, bimal, chamari] = ids as [number, number, number];

  // Six registers on the last six days (oldest first). Amal: always present. Bimal: three present, then absent three
  // days running (50%). Chamari: present except two excused days, which must not count against her.
  const pattern: Record<number, string[]> = {
    [amal]: ['present', 'present', 'present', 'present', 'present', 'present'],
    [bimal]: ['present', 'present', 'late', 'absent', 'absent', 'absent'],
    [chamari]: ['present', 'excused', 'present', 'present', 'excused', 'present'],
  };
  for (let d = 0; d < 6; d++) {
    const res = await db
      .insertInto('attendance_sessions')
      .values({ class_section_id: section, session_date: shift(today, d - 6) })
      .executeTakeFirstOrThrow();
    for (const [studentId, statuses] of Object.entries(pattern))
      await db
        .insertInto('attendance_records')
        .values({ session_id: Number(res.insertId), student_id: Number(studentId), status: statuses[d] as 'present' })
        .execute();
  }
});
afterAll(async () => {
  await app?.close();
  await db?.destroy();
});

describe('attendance risk (X-2)', () => {
  it('flags only the student with a low rate and a run of absences', async () => {
    const r = await json(principal('GET', '/attendance/risk'));
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({
      student: { id: bimal },
      classSection: { id: section },
      rate: 50,
      consecutiveAbsences: 3,
      reasons: ['low_rate', 'consecutive_absences'],
      openInterventions: 0,
    });
  });

  it('shows teachers only their own classes; others get nothing or NOT_FOUND', async () => {
    expect((await json(teacher('GET', `/attendance/risk?classSectionId=${section}`))).items).toHaveLength(1);
    expect((await json(otherTeacher('GET', '/attendance/risk'))).items).toEqual([]);
    await json(otherTeacher('GET', `/attendance/risk?classSectionId=${section}`), 404);
    await json(registrar('GET', '/attendance/risk'), 403);
  });

  it('records, lists and closes interventions; notes stay out of the audit log', async () => {
    await json(otherTeacher('POST', `/students/${bimal}/interventions`, { action: 'guardian_contacted', note: 'x' }), 404);
    const { id } = await json(
      teacher('POST', `/students/${bimal}/interventions`, { action: 'guardian_contacted', note: 'Mother says he has fever' }),
      201,
    );
    expect((await json(principal('GET', '/attendance/risk'))).items[0].openInterventions).toBe(1);

    const list = await json(principal('GET', `/students/${bimal}/interventions`));
    expect(list.items[0]).toMatchObject({ id, action: 'guardian_contacted', note: 'Mother says he has fever', status: 'open' });
    await json(otherTeacher('GET', `/students/${bimal}/interventions`), 404);

    await json(teacher('POST', `/interventions/${id}/close`, { outcome: 'Back at school' }));
    await json(teacher('POST', `/interventions/${id}/close`, {}), 409);
    expect((await json(teacher('GET', `/students/${bimal}/interventions`))).items[0]).toMatchObject({
      status: 'closed',
      outcome: 'Back at school',
    });

    const audit = await db
      .selectFrom('audit_events')
      .select(['action', 'metadata'])
      .where('action', 'like', 'attendance.intervention%')
      .orderBy('id')
      .execute();
    expect(audit.map((a) => a.action)).toEqual(['attendance.intervention_opened', 'attendance.intervention_closed']);
    expect(JSON.stringify(audit)).not.toMatch(/fever|Back at school/);
  });

  it('rejects unknown actions', async () => {
    await json(teacher('POST', `/students/${amal}/interventions`, { action: 'detention' }), 422);
  });
});
