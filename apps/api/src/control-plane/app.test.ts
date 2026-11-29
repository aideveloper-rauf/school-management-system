import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { HealthReport } from '../release/health-report.js';
import { attentionOf, buildControlPlane } from './app.js';

const TOKEN = 'ingest-token-0123456789abcdef';
const basic = (u: string, p: string) => `Basic ${Buffer.from(`${u}:${p}`).toString('base64')}`;
const ADMIN = basic('team', 'a-long-admin-password');
let dir: string;
let app: FastifyInstance;

const report = (over: Partial<HealthReport> = {}): HealthReport => ({
  format: 1,
  installationId: '3f2b8c1e-7a4d-4e1f-9c2b-1a2b3c4d5e6f',
  reportedAt: new Date().toISOString(),
  appVersion: '0.1.0',
  schemaVersion: '0018_health_reporting_opt_in',
  nodeVersion: '24.0.0',
  environment: 'production',
  updateChannel: 'stable',
  latestAvailable: null,
  securityUpdatePending: false,
  lastBackupAgeHours: 3,
  jobs: { pending: 0, failed: 0, overdue: 0 },
  deliveryFailures24h: 0,
  maintenance: false,
  ...over,
});
const post = (body: unknown, auth = `Bearer ${TOKEN}`) =>
  app.inject({ method: 'POST', url: '/v1/health-reports', headers: { authorization: auth }, payload: body as object });

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'sms-control-'));
  app = await buildControlPlane({ dataDir: dir, ingestToken: TOKEN, adminUser: 'team', adminPassword: 'a-long-admin-password' });
});
afterAll(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

describe('control plane receiver (S-6)', () => {
  it('refuses weak secrets', async () => {
    await expect(
      buildControlPlane({ dataDir: dir, ingestToken: 'short', adminUser: 'a', adminPassword: 'a-long-admin-password' }),
    ).rejects.toThrow();
  });

  it('accepts only token-authenticated reports of the exact shape', async () => {
    expect((await post(report(), 'Bearer wrong')).statusCode).toBe(401);
    expect((await post(report(), '')).statusCode).toBe(401);
    // Extra fields (for example a school name) are rejected, not stored.
    expect((await post({ ...report(), schoolName: 'Royal College' })).statusCode).toBe(422);
    expect((await post({ ...report(), jobs: { pending: 0, failed: 0, overdue: 0, names: ['x'] } })).statusCode).toBe(422);
    expect((await post({ ...report(), appVersion: 'dev-build' })).statusCode).toBe(422);
    expect((await post(report())).statusCode).toBe(202);
    expect(await readdir(path.join(dir, 'installations'))).toEqual(['3f2b8c1e-7a4d-4e1f-9c2b-1a2b3c4d5e6f.json']);
  });

  it('keeps the dashboard behind basic auth and escapes labels', async () => {
    expect((await app.inject({ method: 'GET', url: '/' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/', headers: { authorization: basic('team', 'wrong') } })).statusCode).toBe(401);
    await writeFile(path.join(dir, 'labels.json'), JSON.stringify({ '3f2b8c1e-7a4d-4e1f-9c2b-1a2b3c4d5e6f': '<script>x</script> School' }));
    const page = await app.inject({ method: 'GET', url: '/', headers: { authorization: ADMIN } });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('&#60;script&#62;x&#60;/script&#62; School');
    expect(page.body).not.toContain('<script>');
    const json = (await app.inject({ method: 'GET', url: '/v1/installations', headers: { authorization: ADMIN } })).json();
    expect(json.items[0]).toMatchObject({ label: '<script>x</script> School', attention: [] });
  });

  it('flags what needs attention', () => {
    const now = Date.now();
    const s = (over: Partial<HealthReport>, receivedAt = new Date(now).toISOString()) => ({ receivedAt, report: report(over) });
    expect(attentionOf(s({}), '0.1.0', now)).toEqual([]);
    expect(attentionOf(s({ lastBackupAgeHours: null }), null, now)).toContain('Never backed up');
    expect(attentionOf(s({ lastBackupAgeHours: 40 }), null, now)).toContain('Last backup 40 h ago');
    expect(attentionOf(s({ jobs: { pending: 3, failed: 1, overdue: 2 } }), null, now)).toEqual(['2 jobs overdue (cron?)', '1 failed jobs']);
    expect(attentionOf(s({ securityUpdatePending: true }), '0.2.0', now)).toEqual(['Security update not installed']);
    expect(attentionOf(s({}), '0.2.0', now)).toEqual(['Behind (0.2.0 exists)']);
    expect(attentionOf(s({}, new Date(now - 72 * 3600_000).toISOString()), null, now)).toEqual(['No report for 2 days']);
  });
});
