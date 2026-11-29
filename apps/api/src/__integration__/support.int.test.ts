import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { CSRF_HEADER, type SupportGrantItem } from '@sms/shared';
import { buildApp } from '../app.js';
import type { Db } from '../db/client.js';
import { SESSION_COOKIE } from '../plugins/auth.js';
import { createUser, freshDb, testConfig } from './test-db.js';

/** Support access sessions (roadmap S-7, ADR 0007). */

let db: Db;
let app: FastifyInstance;
const PASSWORD = 'correct-horse-battery';
type Client = (method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: unknown) => Promise<LightMyRequestResponse>;
let admin: Client;
let teacher: Client;
let supportId: number;
let teacherId: number;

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
const grants = async () => (await json(admin('GET', '/support/grants'))).items as SupportGrantItem[];

beforeAll(async () => {
  ({ db } = await freshDb());
  app = await buildApp({ config: testConfig(), db, logger: false });
  await db.insertInto('schools').values({ name: 'Test School', default_locale: 'en', timezone: 'Asia/Colombo' }).execute();
  await createUser(db, { identifier: 'admin@test.lk', password: PASSWORD, roles: ['school_admin'] });
  teacherId = await createUser(db, { identifier: 'teacher@test.lk', password: PASSWORD, roles: ['teacher'] });
  supportId = await createUser(db, { identifier: 'support@vendor.lk', password: PASSWORD, roles: ['support'] });
  admin = await signIn('admin@test.lk');
  teacher = await signIn('teacher@test.lk');
});
afterAll(async () => {
  await app?.close();
  await db?.destroy();
});

describe('support access (S-7)', () => {
  it('keeps the support role exclusive', async () => {
    const r = await admin('PUT', `/users/${supportId}/roles`, { roles: ['support', 'teacher'] });
    expect(r.statusCode).toBe(422);
  });

  it('refuses sign-in without an approved grant', async () => {
    const r = await login('support@vendor.lk');
    expect(r.statusCode).toBe(403);
    expect(r.json().error.message).toBe('errors.supportAccessNotGranted');
    const denied = await db.selectFrom('audit_events').select('id').where('action', '=', 'auth.login.support_denied').execute();
    expect(denied).toHaveLength(1);
  });

  it('only support.manage holders approve, and only for support accounts', async () => {
    expect((await teacher('POST', '/support/grants', { userId: supportId, hours: 2, reason: 'Import help' })).statusCode).toBe(403);
    expect((await admin('POST', '/support/grants', { userId: teacherId, hours: 2, reason: 'Import help' })).statusCode).toBe(422);
    expect((await admin('POST', '/support/grants', { userId: supportId, hours: 73, reason: 'Import help' })).statusCode).toBe(422);
    expect((await admin('POST', '/support/grants', { userId: supportId, hours: 2, reason: 'x' })).statusCode).toBe(422);
  });

  it('a grant allows a read-only, audited session; revoking ends it at once', async () => {
    const { id } = await json(admin('POST', '/support/grants', { userId: supportId, hours: 2, reason: 'Ticket 41: import fails' }), 201);
    // One active grant at a time.
    expect((await admin('POST', '/support/grants', { userId: supportId, hours: 1, reason: 'Second one' })).statusCode).toBe(409);

    const support = await signIn('support@vendor.lk');
    const session = await json(support('GET', '/auth/session'));
    expect(new Date(session.supportAccessUntil).getTime()).toBeGreaterThan(Date.now() + 3600_000);
    expect(session.permissions).toContain('ops.status.read');

    await json(support('GET', '/ops/status'));
    // No student records, no changes.
    expect((await support('GET', '/students')).statusCode).toBe(403);
    expect((await support('PATCH', '/school', { name: 'Hacked' })).statusCode).toBe(403);
    expect((await support('POST', '/support/grants', { userId: supportId, hours: 72, reason: 'Extend myself' })).statusCode).toBe(403);

    const audited = await db
      .selectFrom('audit_events')
      .select(['metadata', 'actor_user_id'])
      .where('action', '=', 'support.request')
      .where('entity_id', '=', String(id))
      .execute();
    expect(audited.length).toBeGreaterThanOrEqual(5);
    expect(audited.every((a) => a.actor_user_id === supportId)).toBe(true);
    const meta = audited.map((a) => (typeof a.metadata === 'string' ? JSON.parse(a.metadata) : a.metadata));
    expect(meta).toContainEqual({ method: 'GET', route: '/api/v1/students', status: 403 });
    // The reason never reaches the audit log.
    expect(JSON.stringify(meta)).not.toContain('Ticket 41');

    const listed = (await grants()).find((g) => g.id === id)!;
    expect(listed).toMatchObject({ status: 'active', reason: 'Ticket 41: import fails', user: { id: supportId } });
    expect(listed.requests).toBe(audited.length);

    await json(admin('POST', `/support/grants/${id}/revoke`));
    expect((await support('GET', '/auth/session')).statusCode).toBe(401);
    expect((await login('support@vendor.lk')).statusCode).toBe(403);
    expect((await grants()).find((g) => g.id === id)!.status).toBe('revoked');
    expect((await admin('POST', `/support/grants/${id}/revoke`)).statusCode).toBe(409);
  });

  it('an expired grant signs the support account out', async () => {
    const { id } = await json(admin('POST', '/support/grants', { userId: supportId, hours: 1, reason: 'Short check' }), 201);
    const support = await signIn('support@vendor.lk');
    await json(support('GET', '/ops/status'));
    await db
      .updateTable('support_grants')
      .set({ expires_at: new Date(Date.now() - 60_000) })
      .where('id', '=', id)
      .execute();
    expect((await support('GET', '/ops/status')).statusCode).toBe(401);
    expect((await grants()).find((g) => g.id === id)!.status).toBe('expired');
  });

  it('other accounts are not affected', async () => {
    const session = await json(teacher('GET', '/auth/session'));
    expect(session.supportAccessUntil).toBeNull();
    const audited = await db
      .selectFrom('audit_events')
      .select('id')
      .where('action', '=', 'support.request')
      .where('actor_user_id', '=', teacherId)
      .execute();
    expect(audited).toEqual([]);
  });
});
