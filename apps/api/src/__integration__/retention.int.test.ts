import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { CSRF_HEADER } from '@sms/shared';
import { buildApp } from '../app.js';
import type { Db } from '../db/client.js';
import { SESSION_COOKIE } from '../plugins/auth.js';
import { createUser, freshDb, testConfig } from './test-db.js';

/** Retention review and anonymisation (ADR 0014). */

let db: Db;
let app: FastifyInstance;
const PASSWORD = 'correct-horse-battery';
type Client = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) => Promise<LightMyRequestResponse>;
let admin: Client;
let registrar: Client;
let oldLeaver: number;
let recentLeaver: number;
let current: number;
let guardian: number;
let staffOld: number;

const login = (identifier: string) =>
  app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { identifier, password: PASSWORD } });
async function signIn(identifier: string): Promise<Client> {
  const res = await login(identifier);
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
const yearsAgo = (n: number) => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - n);
  return d.toISOString().slice(0, 10);
};
const setBackup = (at: Date) =>
  db
    .insertInto('app_meta')
    .values({ meta_key: 'last_backup_at', meta_value: at.toISOString() })
    .onDuplicateKeyUpdate({ meta_value: at.toISOString() })
    .execute();

beforeAll(async () => {
  ({ db } = await freshDb());
  app = await buildApp({ config: testConfig(), db, logger: false });
  await db.insertInto('schools').values({ name: 'Test School', default_locale: 'en', timezone: 'Asia/Colombo' }).execute();
  await createUser(db, { identifier: 'admin@test.lk', password: PASSWORD, roles: ['school_admin'] });
  await createUser(db, { identifier: 'registrar@test.lk', password: PASSWORD, roles: ['registrar'] });
  const leaverUser = await createUser(db, { identifier: 'old.leaver', password: PASSWORD, roles: ['student'] });
  admin = await signIn('admin@test.lk');
  registrar = await signIn('registrar@test.lk');

  const add = async (no: string, name: string) =>
    (
      await json(
        registrar('POST', '/students', { admissionNo: no, fullName: name, admittedOn: '2015-01-05', dateOfBirth: '2008-05-01' }),
        201,
      )
    ).id as number;
  oldLeaver = await add('R-1', 'Old Leaver');
  recentLeaver = await add('R-2', 'Recent Leaver');
  current = await add('R-3', 'Current Student');
  await db
    .updateTable('student_profiles')
    .set({ status: 'graduated', left_on: yearsAgo(8), user_id: leaverUser })
    .where('id', '=', oldLeaver)
    .execute();
  await db
    .updateTable('student_profiles')
    .set({ status: 'left', left_on: yearsAgo(1) })
    .where('id', '=', recentLeaver)
    .execute();

  guardian = (await json(registrar('POST', '/guardians', { fullName: 'Old Parent', phone: '+94 77 111 2222' }), 201)).id;
  await json(registrar('POST', `/students/${oldLeaver}/guardians`, { guardianId: guardian, relationship: 'mother', isPrimary: true }), 201);
  await json(registrar('POST', `/students/${oldLeaver}/guardians/${guardian}/verify`, { decision: 'verified', method: 'in_person' }));
  const purpose = (await json(admin('POST', '/consent-purposes', { name: 'Photos on the website' }), 201)).id;
  await json(
    registrar('POST', `/students/${oldLeaver}/consents`, { purposeId: purpose, status: 'given', method: 'form', guardianId: guardian }),
    201,
  );

  staffOld = (await json(admin('POST', '/staff', { staffNo: 'S-9', fullName: 'Former Teacher', workEmail: 'teacher@old.lk' }), 201)).id;
  await db
    .updateTable('staff_profiles')
    .set({ status: 'left', left_on: yearsAgo(10) })
    .where('id', '=', staffOld)
    .execute();
});
afterAll(async () => {
  await app?.close();
  await db?.destroy();
});

describe('retention review (ADR 0014)', () => {
  it('lists nothing until the school sets a period; only the administrator sets it', async () => {
    expect((await json(registrar('GET', '/retention/due?kind=students'))).items).toEqual([]);
    expect((await registrar('PUT', '/school/retention', { studentYears: 7, staffYears: 7 })).statusCode).toBe(403);
    await json(admin('PUT', '/school/retention', { studentYears: 7, staffYears: 7 }));
  });

  it('lists only leavers past the period, to the right role', async () => {
    const due = await json(registrar('GET', '/retention/due?kind=students'));
    expect(due.items.map((i: { id: number }) => i.id)).toEqual([oldLeaver]);
    expect(due.backupOk).toBe(false);
    expect((await admin('GET', '/retention/due?kind=students')).statusCode).toBe(403);
    expect((await json(admin('GET', '/retention/due?kind=staff'))).items.map((i: { id: number }) => i.id)).toEqual([staffOld]);
  });

  it('refuses without a recent backup or the typed confirmation', async () => {
    const body = { kind: 'students', ids: [oldLeaver], confirm: 'ANONYMISE' };
    expect((await registrar('POST', '/retention/anonymise', body)).statusCode).toBe(409);
    await setBackup(new Date(Date.now() - 30 * 3600_000));
    expect((await registrar('POST', '/retention/anonymise', body)).statusCode).toBe(409);
    await setBackup(new Date());
    expect((await registrar('POST', '/retention/anonymise', { ...body, confirm: 'yes' })).statusCode).toBe(422);
  });

  it('anonymises only records that are due, and removes what identifies them', async () => {
    await db
      .insertInto('student_status_events')
      .values({
        student_id: oldLeaver,
        from_status: 'active',
        to_status: 'graduated',
        effective_on: yearsAgo(8),
        reason: 'completed',
        note: 'Moved to Kandy after a family illness',
      } as never)
      .execute();
    const r = await json(
      registrar('POST', '/retention/anonymise', { kind: 'students', ids: [oldLeaver, current, recentLeaver], confirm: 'ANONYMISE' }),
    );
    expect(r).toEqual({ anonymised: [oldLeaver], skipped: [current, recentLeaver] });

    const s = await db.selectFrom('student_profiles').selectAll().where('id', '=', oldLeaver).executeTakeFirstOrThrow();
    expect(s).toMatchObject({
      full_name: 'Former student',
      date_of_birth: null,
      gender: null,
      admission_no: `ANON-${oldLeaver}`,
      user_id: null,
    });
    expect(s.anonymised_at).not.toBeNull();
    expect(await db.selectFrom('student_guardians').select('guardian_id').where('student_id', '=', oldLeaver).execute()).toEqual([]);
    expect(await db.selectFrom('consent_records').select('id').where('student_id', '=', oldLeaver).execute()).toEqual([]);
    const notes = await db.selectFrom('student_status_events').select('note').where('student_id', '=', oldLeaver).execute();
    expect(notes.every((n) => n.note === null)).toBe(true);
    // The former account cannot sign in any more.
    expect((await login('old.leaver')).statusCode).toBe(401);
    // Untouched: the current and recent students.
    expect(
      (await db.selectFrom('student_profiles').select('full_name').where('id', '=', current).executeTakeFirstOrThrow()).full_name,
    ).toBe('Current Student');
    // Listed no more.
    expect((await json(registrar('GET', '/retention/due?kind=students'))).items).toEqual([]);
    const audit = await db
      .selectFrom('audit_events')
      .select(['entity_id', 'metadata'])
      .where('action', '=', 'privacy.anonymised')
      .execute();
    expect(audit.map((a) => a.entity_id)).toEqual([String(oldLeaver)]);
    expect(JSON.stringify(audit)).not.toContain('Old Leaver');
  });

  it('a guardian with no remaining students becomes due after the period', async () => {
    expect((await json(registrar('GET', '/retention/due?kind=guardians'))).items).toEqual([]); // created just now
    // created_at is not updatable through the typed API (by design); backdate it directly for the test.
    await sql`UPDATE guardian_profiles SET created_at = ${`${yearsAgo(9)} 00:00:00`} WHERE id = ${guardian}`.execute(db);
    const due = await json(registrar('GET', '/retention/due?kind=guardians'));
    expect(due.items.map((i: { id: number }) => i.id)).toEqual([guardian]);
    await json(registrar('POST', '/retention/anonymise', { kind: 'guardians', ids: [guardian], confirm: 'ANONYMISE' }));
    const g = await db.selectFrom('guardian_profiles').selectAll().where('id', '=', guardian).executeTakeFirstOrThrow();
    expect(g).toMatchObject({ full_name: 'Former guardian', phone: null, email: null });
  });

  it('keeps a shared account: a teacher who was also a parent keeps their login', async () => {
    const teacherUser = await createUser(db, { identifier: 'teacher.parent@test.lk', password: PASSWORD, roles: ['teacher', 'guardian'] });
    await json(admin('POST', '/staff', { staffNo: 'S-10', fullName: 'Current Teacher', userId: teacherUser }), 201);
    const g2 = (await json(registrar('POST', '/guardians', { fullName: 'Current Teacher', userId: teacherUser }), 201)).id;
    await sql`UPDATE guardian_profiles SET created_at = ${`${yearsAgo(9)} 00:00:00`} WHERE id = ${g2}`.execute(db);
    await json(registrar('POST', '/retention/anonymise', { kind: 'guardians', ids: [g2], confirm: 'ANONYMISE' }));
    const u = await db.selectFrom('users').select(['identifier', 'status']).where('id', '=', teacherUser).executeTakeFirstOrThrow();
    expect(u).toEqual({ identifier: 'teacher.parent@test.lk', status: 'active' });
    const roles = (await db.selectFrom('user_roles').select('role').where('user_id', '=', teacherUser).execute()).map((r) => r.role);
    expect(roles).toEqual(['teacher']);
    expect((await login('teacher.parent@test.lk')).statusCode).toBe(200);
  });

  it('staff are anonymised by the administrator, not the registrar', async () => {
    expect((await registrar('POST', '/retention/anonymise', { kind: 'staff', ids: [staffOld], confirm: 'ANONYMISE' })).statusCode).toBe(
      403,
    );
    await json(admin('POST', '/retention/anonymise', { kind: 'staff', ids: [staffOld], confirm: 'ANONYMISE' }));
    const s = await db.selectFrom('staff_profiles').selectAll().where('id', '=', staffOld).executeTakeFirstOrThrow();
    expect(s).toMatchObject({ full_name: 'Former staff member', work_email: null, staff_no: `ANON-${staffOld}` });
  });
});
