import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildControlPlane } from './app.js';

/** School registration and onboarding (roadmap S-2, ADR 0011). */

const AUTH = `Basic ${Buffer.from('team:a-long-admin-password').toString('base64')}`;
let dir: string;
let app: FastifyInstance;
let token: string;
const dns = new Map<string, string[][]>();

const form = (url: string, fields: Record<string, string>, headers: Record<string, string> = {}) =>
  app.inject({
    method: 'POST',
    url,
    headers: { authorization: AUTH, 'content-type': 'application/x-www-form-urlencoded', host: 'control.test', ...headers },
    payload: new URLSearchParams(fields).toString(),
  });
const get = (url: string, auth = true) =>
  app.inject({ method: 'GET', url, headers: { host: 'control.test', ...(auth && { authorization: AUTH }) } });

let id: string;

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'sms-onboarding-'));
  app = await buildControlPlane({
    dataDir: dir,
    ingestToken: 'ingest-token-0123456789abcdef',
    adminUser: 'team',
    adminPassword: 'a-long-admin-password',
    resolver: async (name) => {
      const r = dns.get(name);
      if (!r) throw Object.assign(new Error('not found'), { code: 'ENOTFOUND' });
      return r;
    },
  });
  const page = await get('/onboarding');
  expect(page.statusCode).toBe(200);
  token = /name="_token" value="([^"]+)"/.exec(page.body)![1]!;
});
afterAll(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const school = {
  schoolName: 'Test Maha Vidyalaya',
  domain: 'https://sms.testschool.lk/',
  contactName: 'Nimali Perera',
  contactEmail: 'principal@testschool.lk',
  contactPhone: '+94 11 000 0000',
  students: '850',
};

describe('onboarding (S-2)', () => {
  it('is behind the team password', async () => {
    expect((await get('/onboarding', false)).statusCode).toBe(401);
  });

  it('refuses forms without the page token or from another site', async () => {
    expect((await form('/onboarding', school)).statusCode).toBe(422);
    expect((await form('/onboarding', { ...school, _token: token }, { origin: 'https://evil.example' })).statusCode).toBe(422);
    expect((await form('/onboarding', { ...school, _token: token }, { origin: 'null' })).statusCode).toBe(422);
  });

  it('registers a school and normalises the domain', async () => {
    const r = await form('/onboarding', { ...school, _token: token }, { origin: 'http://control.test' });
    expect(r.statusCode).toBe(303);
    id = r.headers.location!.split('/').pop()!;
    const page = await get(`/onboarding/${id}`);
    expect(page.body).toContain('sms.testschool.lk, about 850 students');
    expect(page.body).toContain('Next step: Contact verified');
    expect((await form('/onboarding', { ...school, domain: 'not a domain', _token: token })).statusCode).toBe(422);
  });

  it('enforces the order and asks how the contact was verified', async () => {
    expect((await form(`/onboarding/${id}/steps/installed`, { _token: token })).body).toContain('The next step is');
    expect((await form(`/onboarding/${id}/steps/contact_verified`, { _token: token, note: '' })).statusCode).toBe(422);
    expect(
      (await form(`/onboarding/${id}/steps/contact_verified`, { _token: token, note: 'Phoned the number on the school letterhead' }))
        .statusCode,
    ).toBe(303);
  });

  it('checks the domain with a DNS TXT record', async () => {
    const page = (await get(`/onboarding/${id}`)).body;
    const domainToken = /= <code>(sms-verify-[0-9a-f]+)<\/code>/.exec(page)![1]!;
    const r = await form(`/onboarding/${id}/steps/domain_verified`, { _token: token });
    expect(r.statusCode).toBe(422);
    expect(r.body).toContain('No TXT record found at _sms-verify.sms.testschool.lk');
    dns.set('_sms-verify.sms.testschool.lk', [['something-else']]);
    expect((await form(`/onboarding/${id}/steps/domain_verified`, { _token: token })).body).toContain('does not contain');
    dns.set('_sms-verify.sms.testschool.lk', [['v=spf1'], [domainToken.slice(0, 20), domainToken.slice(20)]]);
    expect((await form(`/onboarding/${id}/steps/domain_verified`, { _token: token })).statusCode).toBe(303);
  });

  it('records the deployment choice and installation id', async () => {
    expect((await form(`/onboarding/${id}/steps/deployment_chosen`, { _token: token })).statusCode).toBe(422);
    expect((await form(`/onboarding/${id}/steps/deployment_chosen`, { _token: token, deployment: 'school_hosting' })).statusCode).toBe(303);
    expect((await form(`/onboarding/${id}/steps/hosting_checked`, { _token: token, note: 'host-check passed' })).statusCode).toBe(303);
    const inst = '3f2b8c1e-7a4d-4e1f-9c2b-1a2b3c4d5e6f';
    expect((await form(`/onboarding/${id}/steps/installed`, { _token: token, installationId: inst })).statusCode).toBe(303);
    expect((await get(`/onboarding/${id}`)).body).toContain(inst);
  });

  it('gives the school a status page with progress only', async () => {
    const page = (await get(`/onboarding/${id}`)).body;
    const link = /\/status\/([A-Za-z0-9_-]{43})/.exec(page)![1]!;
    const status = await get(`/status/${link}`, false);
    expect(status.statusCode).toBe(200);
    expect(status.body).toContain('Test Maha Vidyalaya');
    expect(status.body).toContain('✓ Installed');
    expect(status.body).toContain('noindex');
    expect(status.body).not.toContain('principal@testschool.lk');
    expect(status.body).not.toContain('Nimali');
    expect(status.body).not.toContain('letterhead');
    expect((await get('/status/not-a-real-token', false)).statusCode).toBe(404);
  });

  it('withdrawing erases contact details', async () => {
    expect((await form(`/onboarding/${id}/withdraw`, { _token: token })).statusCode).toBe(303);
    const page = (await get(`/onboarding/${id}`)).body;
    expect(page).toContain('Withdrawn');
    expect(page).not.toContain('principal@testschool.lk');
    expect(page).not.toContain('letterhead');
    expect((await form(`/onboarding/${id}/steps/admin_created`, { _token: token })).body).toContain('withdrawn');
  });
});
