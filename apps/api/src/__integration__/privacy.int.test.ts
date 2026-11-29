import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { CSRF_HEADER } from '@sms/shared';
import { buildApp } from '../app.js';
import type { Db } from '../db/client.js';
import { SESSION_COOKIE } from '../plugins/auth.js';
import { createUser, freshDb, testConfig } from './test-db.js';

/** Personal Data Protection Act support (ADR 0012): privacy notice, DPO contact, per-person data export. */

let db: Db;
let app: FastifyInstance;
const PASSWORD = 'correct-horse-battery';
type Client = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) => Promise<LightMyRequestResponse>;
let admin: Client;
let registrar: Client;
let teacher: Client;
let studentUserId: number;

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

beforeAll(async () => {
  ({ db } = await freshDb());
  app = await buildApp({ config: testConfig(), db, logger: false });
  await db.insertInto('schools').values({ name: 'Test School', default_locale: 'en', timezone: 'Asia/Colombo' }).execute();
  await createUser(db, { identifier: 'admin@test.lk', password: PASSWORD, roles: ['school_admin'] });
  await createUser(db, { identifier: 'registrar@test.lk', password: PASSWORD, roles: ['registrar'] });
  await createUser(db, { identifier: 'teacher@test.lk', password: PASSWORD, roles: ['teacher'] });
  studentUserId = await createUser(db, { identifier: 'amal', password: PASSWORD, roles: ['student'] });
  admin = await signIn('admin@test.lk');
  registrar = await signIn('registrar@test.lk');
  teacher = await signIn('teacher@test.lk');
});
afterAll(async () => {
  await app?.close();
  await db?.destroy();
});

describe('privacy notice and DPO (PDPA s.11, s.20)', () => {
  it('is public, starts empty, and is flagged on System status', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/v1/school/privacy' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ schoolName: 'Test School', dpo: null, notice: null, updatedAt: null });
    const status = await json(admin('GET', '/ops/status'));
    expect(status).toMatchObject({ privacyNoticePublished: false, dpoContactPublished: false });
  });

  it('only the administrator publishes it; the text stays out of the audit log', async () => {
    const body = {
      dpoName: 'K. Fernando',
      dpoEmail: 'DPO@School.lk',
      dpoPhone: '+94 11 222 3333',
      notice: 'We use data to run the school.',
    };
    expect((await teacher('PUT', '/school/privacy', body)).statusCode).toBe(403);
    await json(admin('PUT', '/school/privacy', body));
    const p = (await app.inject({ method: 'GET', url: '/api/v1/school/privacy' })).json();
    expect(p).toMatchObject({ dpo: { name: 'K. Fernando', email: 'dpo@school.lk' }, notice: 'We use data to run the school.' });
    expect(p.updatedAt).not.toBeNull();
    expect(await json(admin('GET', '/ops/status'))).toMatchObject({ privacyNoticePublished: true, dpoContactPublished: true });
    const audit = await db.selectFrom('audit_events').select('metadata').where('action', '=', 'school.privacy_updated').execute();
    expect(JSON.stringify(audit)).not.toContain('run the school');
    expect((await admin('PUT', '/school/privacy', { ...body, dpoEmail: 'not-an-email' })).statusCode).toBe(422);
  });
});

describe('personal data export (PDPA s.13)', () => {
  let student: number;
  let guardian: number;

  beforeAll(async () => {
    student = (
      await json(registrar('POST', '/students', { admissionNo: '2027/101', fullName: 'Amal Perera', admittedOn: '2027-01-04' }), 201)
    ).id;
    await db.updateTable('student_profiles').set({ user_id: studentUserId }).where('id', '=', student).execute();
    guardian = (await json(registrar('POST', '/guardians', { fullName: 'Sunil Perera', phone: '+94 77 000 0000' }), 201)).id;
    await json(registrar('POST', `/students/${student}/guardians`, { guardianId: guardian, relationship: 'father', isPrimary: true }), 201);
    // Another student, who must not appear in Amal's export.
    await json(registrar('POST', '/students', { admissionNo: '2027/102', fullName: 'Other Child', admittedOn: '2027-01-04' }), 201);
  });

  it('exports everything that refers to the student, without secrets or other students', async () => {
    const r = await registrar('GET', `/students/${student}/personal-data`);
    expect(r.statusCode, r.body).toBe(200);
    expect(r.headers['content-disposition']).toContain(`personal-data-students-${student}.json`);
    const doc = r.json();
    expect(doc).toMatchObject({ kind: 'personal-data-export', subject: { type: 'students', id: student } });
    expect(doc.tables.student_profiles[0]).toMatchObject({ full_name: 'Amal Perera' });
    expect(doc.tables.student_guardians).toHaveLength(1);
    expect(doc.tables.users[0]).toMatchObject({ identifier: 'amal' });
    expect(doc.tables.users[0]).not.toHaveProperty('password_hash');
    expect(doc.tables['audit_events (changes to this record)'].length).toBeGreaterThan(0);
    const text = JSON.stringify(doc);
    expect(text).not.toContain('Other Child');
    expect(text).not.toContain('scrypt$');
    const audit = await db
      .selectFrom('audit_events')
      .select(['entity_id'])
      .where('action', '=', 'privacy.personal_data_exported')
      .execute();
    expect(audit).toEqual([{ entity_id: String(student) }]);
  });

  it('follows the separation of duties and hides unknown records', async () => {
    expect((await admin('GET', `/students/${student}/personal-data`)).statusCode).toBe(403);
    expect((await teacher('GET', `/students/${student}/personal-data`)).statusCode).toBe(403);
    expect((await registrar('GET', '/students/999999/personal-data')).statusCode).toBe(404);
    const g = await json(registrar('GET', `/guardians/${guardian}/personal-data`));
    expect(g.tables.guardian_profiles[0]).toMatchObject({ full_name: 'Sunil Perera' });
    expect((await registrar('GET', `/staff/1/personal-data`)).statusCode).toBe(403);
  });
});
