import { createServer, type Server } from 'node:http';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { CSRF_HEADER } from '@sms/shared';
import { buildApp } from '../app.js';
import type { AppConfig } from '../config/env.js';
import type { Db } from '../db/client.js';
import { drainQueue, enqueue } from '../jobs/queue.js';
import { SESSION_COOKIE } from '../plugins/auth.js';
import { generateSigningKeyPair, signBytes, type ReleaseManifest } from '../release/release.js';
import {
  UPDATE_DOWNLOAD_JOB,
  checkForUpdates,
  readUpdateState,
  stageUpdate,
  updateDownloadHandler,
  updatesDir,
  type ReleaseChannel,
} from '../release/updates.js';
import { APP_VERSION } from '../version.js';
import { createUser, freshDb, testConfig } from './test-db.js';

/** Release channel and update check (roadmap S-3, S-4; ADR 0008), against a local static file server. */

const key = generateSigningKeyPair();
const trusted = [{ keyId: key.keyId, label: 'test', publicKeyPem: key.publicKeyPem }];
const NEXT = '99.0.0';
const PASSWORD = 'correct-horse-battery';

let db: Db;
let cfg: AppConfig;
let feedDir: string;
let storage: string;
let server: Server;
let requests: { url: string; cookie?: string }[] = [];

async function publishRelease(version: string, opts: { security?: boolean; publishedAt?: string } = {}) {
  const archiveName = `sms-${version}.tar.gz`;
  const archive = randomBytes(4096);
  await writeFile(path.join(feedDir, archiveName), archive);
  const manifest: ReleaseManifest = {
    format: 1,
    product: 'school-management-system',
    version,
    createdAt: new Date().toISOString(),
    gitCommit: null,
    node: '>=22.12',
    migrations: [],
    archive: { file: archiveName, bytes: archive.length, sha256: createHash('sha256').update(archive).digest('hex') },
    files: {},
    keyId: key.keyId,
  };
  const mBytes = Buffer.from(JSON.stringify(manifest));
  await writeFile(path.join(feedDir, `sms-${version}.manifest.json`), mBytes);
  await writeFile(path.join(feedDir, `sms-${version}.manifest.json.sig`), signBytes(mBytes, key.privateKeyPem));
  const channel: ReleaseChannel = {
    format: 1,
    product: 'school-management-system',
    channel: 'stable',
    publishedAt: opts.publishedAt ?? new Date().toISOString(),
    keyId: key.keyId,
    releases: [
      {
        version,
        publishedAt: new Date().toISOString(),
        manifest: `sms-${version}.manifest.json`,
        security: !!opts.security,
        notes: 'Faster imports',
      },
    ],
  };
  const cBytes = Buffer.from(JSON.stringify(channel));
  await writeFile(path.join(feedDir, 'channel-stable.json'), cBytes);
  await writeFile(path.join(feedDir, 'channel-stable.json.sig'), signBytes(cBytes, key.privateKeyPem));
}

beforeAll(async () => {
  feedDir = await mkdtemp(path.join(os.tmpdir(), 'sms-feed-'));
  storage = await mkdtemp(path.join(os.tmpdir(), 'sms-storage-'));
  server = createServer(async (req, res) => {
    requests.push({ url: req.url ?? '', cookie: req.headers.cookie });
    const file = path.join(feedDir, path.basename(req.url ?? ''));
    if (!existsSync(file)) return void res.writeHead(404).end();
    res.writeHead(200).end(await readFile(file));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  ({ db } = await freshDb());
  cfg = { ...testConfig(), UPDATE_FEED_URL: `http://127.0.0.1:${port}/sms`, STORAGE_DIR: storage };
});
afterAll(async () => {
  await db?.destroy();
  await new Promise((r) => server.close(r));
  await rm(feedDir, { recursive: true, force: true });
  await rm(storage, { recursive: true, force: true });
});

describe('update check and staging', () => {
  it('finds a newer signed release and records it', async () => {
    await publishRelease(NEXT, { security: true });
    requests = [];
    const state = await checkForUpdates(db, cfg, { trusted });
    expect(state).toMatchObject({ enabled: true, currentVersion: APP_VERSION, error: null });
    expect(state.latest).toEqual({ version: NEXT, security: true, notes: 'Faster imports' });
    // Static files only, nothing about the school.
    expect(requests.map((r) => r.url)).toEqual(expect.arrayContaining(['/sms/channel-stable.json', '/sms/channel-stable.json.sig']));
    expect(requests.every((r) => !r.cookie && !r.url.includes('?'))).toBe(true);
  });

  it('records, and does not trust, a channel signed with an unknown key', async () => {
    await expect(checkForUpdates(db, cfg, { trusted: [] })).rejects.toThrow(/unknown key/);
    expect((await readUpdateState(db, cfg)).error).toMatch(/unknown key/);
    await checkForUpdates(db, cfg, { trusted }); // clears the error
  });

  it('refuses a channel older than one already seen', async () => {
    await publishRelease(NEXT, { publishedAt: '2020-01-01T00:00:00.000Z' });
    await expect(checkForUpdates(db, cfg, { trusted })).rejects.toThrow(/older than one/);
    await publishRelease(NEXT, { security: true });
    await checkForUpdates(db, cfg, { trusted });
  });

  it('downloads and verifies the package into private storage, and nothing else', async () => {
    const m = await stageUpdate(db, cfg, NEXT, { trusted });
    expect(m.version).toBe(NEXT);
    expect((await readdir(updatesDir(cfg))).sort()).toEqual(
      [`sms-${NEXT}.manifest.json`, `sms-${NEXT}.manifest.json.sig`, `sms-${NEXT}.tar.gz`].sort(),
    );
  });

  it('rejects a package that does not match its signed manifest and leaves no partial file', async () => {
    await rm(updatesDir(cfg), { recursive: true, force: true });
    await writeFile(path.join(feedDir, `sms-${NEXT}.tar.gz`), randomBytes(4096));
    await expect(stageUpdate(db, cfg, NEXT, { trusted })).rejects.toThrow(/does not match/);
    expect(await readdir(updatesDir(cfg))).toEqual([]);
    await publishRelease(NEXT, { security: true });
  });

  it('the download job records success or failure for System status', async () => {
    await enqueue(db, UPDATE_DOWNLOAD_JOB, { version: NEXT }, { maxAttempts: 1 });
    await drainQueue(db, { [UPDATE_DOWNLOAD_JOB]: updateDownloadHandler({ config: cfg, trusted }) });
    expect((await readUpdateState(db, cfg)).download).toMatchObject({ state: 'done', version: NEXT, error: null });

    await updateDownloadHandler({ config: cfg, trusted: [] })({ version: NEXT }, { db });
    expect((await readUpdateState(db, cfg)).download).toMatchObject({ state: 'failed', error: expect.stringMatching(/unknown key/) });
  });
});

describe('update routes', () => {
  let app: FastifyInstance;
  let off: FastifyInstance;
  type Client = (method: 'GET' | 'POST', url: string, payload?: unknown) => Promise<LightMyRequestResponse>;
  const signIn = async (a: FastifyInstance, identifier: string): Promise<Client> => {
    const res = await a.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { identifier, password: PASSWORD } });
    expect(res.statusCode, res.body).toBe(200);
    const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE)!.value;
    const csrf = res.json().csrfToken as string;
    return (method, url, payload) =>
      a.inject({
        method,
        url: `/api/v1${url}`,
        cookies: { [SESSION_COOKIE]: cookie },
        headers: { [CSRF_HEADER]: csrf },
        ...(payload !== undefined && { payload: payload as object }),
      });
  };

  beforeAll(async () => {
    app = await buildApp({ config: cfg, db, logger: false });
    off = await buildApp({ config: { ...cfg, UPDATE_FEED_URL: '' }, db, logger: false });
    await createUser(db, { identifier: 'admin@test.lk', password: PASSWORD, roles: ['school_admin'] });
    await createUser(db, { identifier: 'principal@test.lk', password: PASSWORD, roles: ['principal'] });
  });
  afterAll(async () => {
    await app?.close();
    await off?.close();
  });

  it('shows the state; only the administrator can check and download', async () => {
    const admin = await signIn(app, 'admin@test.lk');
    const principal = await signIn(app, 'principal@test.lk');
    const state = (await admin('GET', '/ops/updates')).json();
    expect(state).toMatchObject({ enabled: true, latest: { version: NEXT } });
    expect((await principal('GET', '/ops/updates')).statusCode).toBe(200);
    expect((await principal('POST', '/ops/updates/check')).statusCode).toBe(403);
    expect((await principal('POST', '/ops/updates/download', { version: NEXT })).statusCode).toBe(403);
  });

  it('a check with the built-in keys records why the test channel is not trusted', async () => {
    const admin = await signIn(app, 'admin@test.lk');
    const r = await admin('POST', '/ops/updates/check');
    expect(r.statusCode).toBe(200);
    expect(r.json().error).toMatch(/unknown key/);
    await checkForUpdates(db, cfg, { trusted }); // back to a good state
  });

  it('queues a download only for the latest release, once', async () => {
    const admin = await signIn(app, 'admin@test.lk');
    expect((await admin('POST', '/ops/updates/download', { version: '98.0.0' })).statusCode).toBe(422);
    const r = await admin('POST', '/ops/updates/download', { version: NEXT });
    expect(r.statusCode, r.body).toBe(202);
    expect(r.json().download).toMatchObject({ state: 'queued', version: NEXT });
    expect((await admin('POST', '/ops/updates/download', { version: NEXT })).statusCode).toBe(409);
    const job = await db
      .selectFrom('jobs')
      .select(['type', 'payload'])
      .where('type', '=', UPDATE_DOWNLOAD_JOB)
      .where('status', '=', 'pending')
      .executeTakeFirst();
    expect(job).toBeDefined();
    const audit = await db.selectFrom('audit_events').select('action').where('action', 'like', 'release.update_%').execute();
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['release.update_checked', 'release.update_download_requested']));
  });

  it('is switched off without UPDATE_FEED_URL', async () => {
    const admin = await signIn(off, 'admin@test.lk');
    expect((await admin('GET', '/ops/updates')).json().enabled).toBe(false);
    expect((await admin('POST', '/ops/updates/check')).statusCode).toBe(409);
  });
});
