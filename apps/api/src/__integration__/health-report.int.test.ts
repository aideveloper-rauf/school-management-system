import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { CSRF_HEADER } from '@sms/shared';
import { buildApp } from '../app.js';
import type { AppConfig } from '../config/env.js';
import { buildControlPlane } from '../control-plane/app.js';
import type { Db } from '../db/client.js';
import { SESSION_COOKIE } from '../plugins/auth.js';
import { buildHealthReport, healthReportingState, sendHealthReport, sendHealthReportIfDue } from '../release/health-report.js';
import { createUser, freshDb, testConfig } from './test-db.js';

/** Opt-in health reporting (roadmap S-6, ADR 0009), end to end against the reference receiver. */

const TOKEN = 'ingest-token-0123456789abcdef';
const PASSWORD = 'correct-horse-battery';
let db: Db;
let cfg: AppConfig;
let receiver: FastifyInstance;
let dataDir: string;
let app: FastifyInstance;
let admin: (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) => Promise<LightMyRequestResponse>;

beforeAll(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), 'sms-control-'));
  receiver = await buildControlPlane({ dataDir, ingestToken: TOKEN, adminUser: 'team', adminPassword: 'a-long-admin-password' });
  const address = await receiver.listen({ host: '127.0.0.1', port: 0 });
  ({ db } = await freshDb());
  cfg = { ...testConfig(), HEALTH_REPORT_URL: `${address}/v1/health-reports`, HEALTH_REPORT_TOKEN: TOKEN };
  await db.insertInto('schools').values({ name: 'Ananda Test Vidyalaya', default_locale: 'en', timezone: 'Asia/Colombo' }).execute();
  await createUser(db, { identifier: 'admin@test.lk', password: PASSWORD, roles: ['school_admin'] });
  app = await buildApp({ config: cfg, db, logger: false });
  const res = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { identifier: 'admin@test.lk', password: PASSWORD } });
  const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE)!.value;
  const csrf = res.json().csrfToken as string;
  admin = (method, url, payload) =>
    app.inject({
      method,
      url: `/api/v1${url}`,
      cookies: { [SESSION_COOKIE]: cookie },
      headers: { [CSRF_HEADER]: csrf },
      ...(payload !== undefined && { payload: payload as object }),
    });
});
afterAll(async () => {
  await app?.close();
  await receiver?.close();
  await db?.destroy();
  await rm(dataDir, { recursive: true, force: true });
});

describe('health reporting (S-6)', () => {
  it('builds a report with no school data and a stable random installation id', async () => {
    const a = await buildHealthReport(db, cfg);
    const b = await buildHealthReport(db, cfg);
    expect(a.installationId).toBe(b.installationId);
    expect(a).toMatchObject({ format: 1, lastBackupAgeHours: null, maintenance: false, jobs: { pending: 0, failed: 0, overdue: 0 } });
    const text = JSON.stringify(a);
    expect(text).not.toContain('Ananda');
    expect(text).not.toContain('admin@test.lk');
  });

  it('sends nothing until the school turns it on', async () => {
    expect(await sendHealthReport(db, cfg)).toBe(false);
    await sendHealthReportIfDue(db, cfg);
    expect(await readdir(path.join(dataDir, 'installations'))).toEqual([]);
    expect((await admin('POST', '/ops/health-report/send')).statusCode).toBe(409);
    const view = (await admin('GET', '/ops/health-report')).json();
    expect(view).toMatchObject({ available: true, schoolEnabled: false, lastSentAt: null });
    expect(view.report.installationId).toBe(view.installationId);
  });

  it('after opt-in, the daily report reaches the receiver', async () => {
    expect((await admin('PATCH', '/school', { healthReportingEnabled: true })).statusCode).toBe(200);
    await sendHealthReportIfDue(db, cfg);
    const state = await healthReportingState(db, cfg);
    expect(state).toMatchObject({ schoolEnabled: true, error: null });
    expect(state.lastSentAt).not.toBeNull();
    const stored = JSON.parse(await readFile(path.join(dataDir, 'installations', `${state.installationId}.json`), 'utf8'));
    expect(stored.report.installationId).toBe(state.installationId);
    expect(JSON.stringify(stored)).not.toContain('Ananda');
  });

  it('records a failure (wrong token) on System status', async () => {
    const bad = { ...cfg, HEALTH_REPORT_TOKEN: 'wrong-token-0000000000000000' };
    await expect(sendHealthReport(db, bad)).rejects.toThrow(/401/);
    expect((await healthReportingState(db, bad)).error).toMatch(/401/);
    const r = await admin('POST', '/ops/health-report/send');
    expect(r.statusCode).toBe(200);
    expect(r.json().error).toBeNull();
  });

  it('turning it off stops reports', async () => {
    await admin('PATCH', '/school', { healthReportingEnabled: false });
    expect(await sendHealthReport(db, cfg)).toBe(false);
  });
});
