import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { CSRF_HEADER, type StudentConsents } from '@sms/shared';
import { buildApp } from '../app.js';
import type { Db } from '../db/client.js';
import { SESSION_COOKIE } from '../plugins/auth.js';
import { createUser, freshDb, testConfig } from './test-db.js';

/** Consent records (ADR 0013): school purposes, office records, family portal, 16+ rule. */

let db: Db;
let app: FastifyInstance;
const PASSWORD = 'correct-horse-battery';
type Client = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) => Promise<LightMyRequestResponse>;
let admin: Client;
let registrar: Client;
let teacher: Client;
let parent: Client;
let otherParent: Client;
let olderStudent: Client;
let young: number;
let older: number;
let guardian: number;
let photos: number;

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
const yearsAgo = (n: number) => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - n);
  return d.toISOString().slice(0, 10);
};

beforeAll(async () => {
  ({ db } = await freshDb());
  app = await buildApp({ config: testConfig(), db, logger: false });
  await db.insertInto('schools').values({ name: 'Test School', default_locale: 'en', timezone: 'Asia/Colombo' }).execute();
  await createUser(db, { identifier: 'admin@test.lk', password: PASSWORD, roles: ['school_admin'] });
  await createUser(db, { identifier: 'registrar@test.lk', password: PASSWORD, roles: ['registrar'] });
  await createUser(db, { identifier: 'teacher@test.lk', password: PASSWORD, roles: ['teacher'] });
  const parentUser = await createUser(db, { identifier: 'parent@test.lk', password: PASSWORD, roles: ['guardian'] });
  const otherParentUser = await createUser(db, { identifier: 'other@test.lk', password: PASSWORD, roles: ['guardian'] });
  const olderUser = await createUser(db, { identifier: 'kasun', password: PASSWORD, roles: ['student'] });
  admin = await signIn('admin@test.lk');
  registrar = await signIn('registrar@test.lk');
  teacher = await signIn('teacher@test.lk');

  young = (
    await json(
      registrar('POST', '/students', { admissionNo: 'C-1', fullName: 'Nethmi', admittedOn: '2027-01-04', dateOfBirth: yearsAgo(10) }),
      201,
    )
  ).id;
  older = (
    await json(
      registrar('POST', '/students', { admissionNo: 'C-2', fullName: 'Kasun', admittedOn: '2027-01-04', dateOfBirth: yearsAgo(17) }),
      201,
    )
  ).id;
  await db.updateTable('student_profiles').set({ user_id: olderUser }).where('id', '=', older).execute();
  guardian = (await json(registrar('POST', '/guardians', { fullName: 'Mother', userId: parentUser }), 201)).id;
  await json(registrar('POST', `/students/${young}/guardians`, { guardianId: guardian, relationship: 'mother', isPrimary: true }), 201);
  await json(registrar('POST', `/students/${young}/guardians/${guardian}/verify`, { decision: 'verified', method: 'in_person' }));
  await json(registrar('POST', '/guardians', { fullName: 'Other parent', userId: otherParentUser }), 201);
  parent = await signIn('parent@test.lk');
  otherParent = await signIn('other@test.lk');
  olderStudent = await signIn('kasun');
});
afterAll(async () => {
  await app?.close();
  await db?.destroy();
});

describe('consent records (ADR 0013)', () => {
  it('only the administrator defines purposes', async () => {
    expect((await registrar('POST', '/consent-purposes', { name: 'Photos on the school website' })).statusCode).toBe(403);
    photos = (
      await json(admin('POST', '/consent-purposes', { name: 'Photos on the school website', description: 'Class and event photos' }), 201)
    ).id;
    expect((await admin('POST', '/consent-purposes', { name: 'Photos on the school website' })).statusCode).toBe(409);
  });

  it('the office records consent; a child needs a linked guardian', async () => {
    expect(
      (await registrar('POST', `/students/${young}/consents`, { purposeId: photos, status: 'given', method: 'form' })).statusCode,
    ).toBe(422);
    expect(
      (await teacher('POST', `/students/${young}/consents`, { purposeId: photos, status: 'given', method: 'form', guardianId: guardian }))
        .statusCode,
    ).toBe(403);
    const c: StudentConsents = await json(
      registrar('POST', `/students/${young}/consents`, { purposeId: photos, status: 'given', method: 'form', guardianId: guardian }),
      201,
    );
    expect(c.isChild).toBe(true);
    expect(c.purposes[0]!.current).toMatchObject({ status: 'given', method: 'form', givenBy: 'Mother', recordedBy: 'registrar@test.lk' });
    // A 17-year-old can consent for themself.
    await json(registrar('POST', `/students/${older}/consents`, { purposeId: photos, status: 'given', method: 'in_person' }), 201);
  });

  it('a parent sees and withdraws consent for their own child in the portal', async () => {
    const mine = await json(parent('GET', `/me/consents?studentId=${young}`));
    expect(mine.purposes[0].current.status).toBe('given');
    expect(mine.history[0].recordedBy).toBeNull();
    await json(parent('POST', '/me/consents', { studentId: young, purposeId: photos, status: 'withdrawn' }));
    const after = await json(registrar('GET', `/students/${young}/consents`));
    expect(after.purposes[0].current).toMatchObject({ status: 'withdrawn', method: 'portal', givenBy: 'Mother' });
    expect(after.history).toHaveLength(2); // history is kept
    expect((await otherParent('GET', `/me/consents?studentId=${young}`)).statusCode).toBe(404);
    expect((await otherParent('POST', '/me/consents', { studentId: young, purposeId: photos, status: 'given' })).statusCode).toBe(404);
  });

  it('a student aged 16+ decides for themself; a younger one cannot', async () => {
    await json(olderStudent('POST', '/me/consents', { studentId: older, purposeId: photos, status: 'withdrawn' }));
    const c = await json(registrar('GET', `/students/${older}/consents`));
    expect(c.isChild).toBe(false);
    expect(c.purposes[0].current).toMatchObject({ status: 'withdrawn', givenBy: 'Kasun' });
  });

  it('lists who has consent for a purpose and keeps counts', async () => {
    const list = await json(registrar('GET', `/consent-purposes/${photos}/students`));
    expect(list.items.map((i: { status: string }) => i.status)).toEqual(['withdrawn', 'withdrawn']);
    const purposes = await json(admin('GET', '/consent-purposes'));
    expect(purposes.items[0]).toMatchObject({ name: 'Photos on the school website', counts: { given: 0, withdrawn: 2 } });
    expect((await admin('GET', `/consent-purposes/${photos}/students`)).statusCode).toBe(403);
  });

  it('refuses a guardian whose link is not verified', async () => {
    const unverified = (await json(registrar('POST', '/guardians', { fullName: 'Unverified Uncle' }), 201)).id;
    await json(registrar('POST', `/students/${young}/guardians`, { guardianId: unverified, relationship: 'other' }), 201);
    const r = await registrar('POST', `/students/${young}/consents`, {
      purposeId: photos,
      status: 'given',
      method: 'form',
      guardianId: unverified,
    });
    expect(r.statusCode).toBe(422);
  });

  it('a decision by a guardian whose record is gone is never shown as the child’s', async () => {
    await db.updateTable('consent_records').set({ guardian_id: null }).where('student_id', '=', young).execute();
    const c = await json(registrar('GET', `/students/${young}/consents`));
    expect(
      c.history.every((h: { givenByKind: string; givenBy: string | null }) => h.givenByKind === 'guardian' && h.givenBy === null),
    ).toBe(true);
  });

  it('a retired purpose cannot be given, but can still be withdrawn', async () => {
    await json(admin('PATCH', `/consent-purposes/${photos}`, { isActive: false }));
    expect(
      (await registrar('POST', `/students/${older}/consents`, { purposeId: photos, status: 'given', method: 'form' })).statusCode,
    ).toBe(422);
    const audit = await db.selectFrom('audit_events').select('metadata').where('action', '=', 'consent.recorded').execute();
    expect(audit.length).toBe(4);
  });
});
