import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { CSRF_HEADER } from '@sms/shared';
import { buildApp } from '../app.js';
import type { Db } from '../db/client.js';
import { base32Decode, hotp, totpStep } from '../lib/totp.js';
import { SESSION_COOKIE } from '../plugins/auth.js';
import { createUser, freshDb, testConfig } from './test-db.js';

/** Two-step sign-in (roadmap U-8). */

let db: Db;
let app: FastifyInstance;
const PASSWORD = 'correct-horse-battery';
let principalId: number;

const login = (identifier: string, extra: Record<string, string> = {}) =>
  app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { identifier, password: PASSWORD, ...extra } });

async function session(res: LightMyRequestResponse) {
  expect(res.statusCode, res.body).toBe(200);
  const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE)!.value;
  const csrf = res.json().csrfToken as string;
  return (method: 'GET' | 'POST', url: string, payload?: object) =>
    app.inject({ method, url: `/api/v1${url}`, cookies: { [SESSION_COOKIE]: cookie }, headers: { [CSRF_HEADER]: csrf }, payload });
}

const codeFor = (secret: string, offset = 0) => hotp(base32Decode(secret), totpStep() + offset);

beforeAll(async () => {
  ({ db } = await freshDb());
  app = await buildApp({ config: testConfig(), db, logger: false });
  await db.insertInto('schools').values({ name: 'Test School', default_locale: 'en', timezone: 'Asia/Colombo' }).execute();
  await createUser(db, { identifier: 'admin@test.lk', password: PASSWORD, roles: ['school_admin'] });
  principalId = await createUser(db, { identifier: 'principal@test.lk', password: PASSWORD, roles: ['principal'] });
});
afterAll(async () => {
  await app?.close();
  await db?.destroy();
});

describe('two-step sign-in (U-8)', () => {
  let secret = '';
  let recovery: string[] = [];

  it('sets up with password + a working code, signs out other sessions, gives recovery codes', async () => {
    const other = await session(await login('principal@test.lk'));
    const me = await session(await login('principal@test.lk'));
    expect((await me('GET', '/auth/mfa')).json()).toEqual({ enabled: false, enabledAt: null, recoveryCodesLeft: 0 });

    expect((await me('POST', '/auth/mfa/setup', { password: 'wrong-password-123' })).statusCode).toBe(422);
    const setup = (await me('POST', '/auth/mfa/setup', { password: PASSWORD })).json();
    secret = setup.secret;
    expect(setup.otpauthUri).toMatch(/^otpauth:\/\/totp\/Test%20School%3Aprincipal%40test\.lk\?secret=/);
    expect((await me('POST', '/auth/mfa/enable', { code: '000000' === codeFor(secret) ? '111111' : '000000' })).statusCode).toBe(422);

    const enabled = await me('POST', '/auth/mfa/enable', { code: codeFor(secret) });
    expect(enabled.statusCode, enabled.body).toBe(200);
    recovery = enabled.json().recoveryCodes;
    expect(recovery).toHaveLength(10);
    expect((await me('GET', '/auth/mfa')).json()).toMatchObject({ enabled: true, recoveryCodesLeft: 10 });
    expect((await other('GET', '/auth/session')).statusCode).toBe(401); // other sessions signed out
  });

  it('asks for the code only after a correct password', async () => {
    expect((await login('principal@test.lk', { password: 'nope-nope-nope' })).json().error.message).toBe('errors.invalidCredentials');
    const r = await login('principal@test.lk');
    expect(r.statusCode).toBe(401);
    expect(r.json().error.message).toBe('errors.mfaRequired');
    expect(r.cookies.find((c) => c.name === SESSION_COOKIE)).toBeUndefined();
  });

  it('accepts a fresh code once (no replay) and a recovery code once', async () => {
    // The enable step used the current code; a code from the next step is still fresh.
    const next = codeFor(secret, 1);
    await session(await login('principal@test.lk', { code: next }));
    const replay = await login('principal@test.lk', { code: next });
    expect(replay.json().error.message).toBe('errors.mfaWrongCode');

    await session(await login('principal@test.lk', { code: recovery[0]!.toUpperCase() }));
    expect((await login('principal@test.lk', { code: recovery[0]! })).json().error.message).toBe('errors.mfaWrongCode');
    const status = await db.selectFrom('user_recovery_codes').select('used_at').where('user_id', '=', principalId).execute();
    expect(status.filter((s) => s.used_at).length).toBe(1);
  });

  it('never stores codes or secrets in the audit log', async () => {
    const rows = await db.selectFrom('audit_events').select(['action', 'metadata']).execute();
    const text = JSON.stringify(rows);
    expect(text).not.toContain(secret);
    for (const c of recovery) expect(text).not.toContain(c);
    expect(rows.map((r) => r.action)).toEqual(expect.arrayContaining(['auth.mfa_enabled', 'auth.login.mfa_failed']));
  });

  it('an administrator can reset it; the user can then sign in with the password alone', async () => {
    const admin = await session(await login('admin@test.lk'));
    expect((await admin('POST', `/users/${principalId}/mfa/reset`)).statusCode).toBe(200);
    expect((await admin('POST', `/users/${principalId}/mfa/reset`)).statusCode).toBe(409);
    const me = await session(await login('principal@test.lk'));
    expect((await me('POST', `/users/${principalId}/mfa/reset`)).statusCode).toBe(403);
    expect(await db.selectFrom('user_recovery_codes').selectAll().where('user_id', '=', principalId).execute()).toEqual([]);
  });

  it('the user can switch it off with the password', async () => {
    const me = await session(await login('principal@test.lk'));
    const s = (await me('POST', '/auth/mfa/setup', { password: PASSWORD })).json().secret as string;
    await me('POST', '/auth/mfa/enable', { code: codeFor(s) });
    const again = await session(await login('principal@test.lk', { code: codeFor(s, 1) }));
    expect((await again('POST', '/auth/mfa/disable', { password: 'wrong-password-123' })).statusCode).toBe(422);
    expect((await again('POST', '/auth/mfa/disable', { password: PASSWORD })).statusCode).toBe(200);
    await session(await login('principal@test.lk'));
  });
});
