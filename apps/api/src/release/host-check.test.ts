import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../config/env.js';
import {
  checkDirectory,
  checkMemory,
  checkNode,
  checkProductionConfig,
  checkTcp,
  dbVersionSupported,
  parseDbVersion,
} from './host-check.js';

const MB = 1024 * 1024;
let dir: string;
let server: Server;
let port: number;

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'sms-host-check-'));
  server = createServer((s) => s.end());
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as { port: number }).port;
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
  await new Promise((r) => server.close(r));
});

describe('host check (H-1)', () => {
  it('parses and judges database versions', () => {
    expect(parseDbVersion('8.0.36')).toEqual({ flavor: 'mysql', major: 8, minor: 0 });
    expect(parseDbVersion('10.11.6-MariaDB-log')).toEqual({ flavor: 'mariadb', major: 10, minor: 11 });
    expect(parseDbVersion('5.5.5-10.6.12-MariaDB')).toEqual({ flavor: 'mariadb', major: 10, minor: 6 });
    expect(parseDbVersion('garbage')).toBeNull();
    expect(dbVersionSupported({ flavor: 'mysql', major: 8, minor: 0 })).toBe(true);
    expect(dbVersionSupported({ flavor: 'mysql', major: 5, minor: 7 })).toBe(false);
    expect(dbVersionSupported({ flavor: 'mariadb', major: 10, minor: 5 })).toBe(false);
    expect(dbVersionSupported({ flavor: 'mariadb', major: 11, minor: 0 })).toBe(true);
  });

  it('judges Node.js and memory', () => {
    expect(checkNode('22.12.0').status).toBe('ok');
    expect(checkNode('20.18.0').status).toBe('fail');
    expect(checkMemory(128 * MB, 0, 0).status).toBe('fail');
    expect(checkMemory(224 * MB, 0, 0).status).toBe('warn');
    expect(checkMemory(2048 * MB, 0, 0).status).toBe('ok');
  });

  it('fails insecure production settings but only warns in development', () => {
    // loadConfig itself refuses insecure cookies in production; build the bad config directly.
    const base = loadConfig({});
    const prod = checkProductionConfig({ ...base, NODE_ENV: 'production', APP_ORIGIN: 'http://school.example.lk', COOKIE_SECURE: false });
    expect(prod.filter((r) => r.status === 'fail').map((r) => r.name)).toEqual(['HTTPS origin', 'Secure cookies']);
    const dev = checkProductionConfig({ ...base, NODE_ENV: 'development' });
    expect(dev.every((r) => r.status !== 'fail')).toBe(true);
    const good = checkProductionConfig({ ...base, NODE_ENV: 'production', APP_ORIGIN: 'https://s.example.lk', COOKIE_SECURE: true });
    expect(good.every((r) => r.status === 'ok')).toBe(true);
  });

  it('checks a directory is private and writable, and leaves nothing behind', async () => {
    const store = path.join(dir, 'storage');
    const r = await checkDirectory('Storage', store, 1);
    expect(r.map((x) => x.status)).toEqual(['ok', 'ok', 'ok']);
    expect(await readdir(store)).toEqual([]);
    const pub = await checkDirectory('Storage', path.join(dir, 'public_html', 'files'), 1);
    expect(pub[0]!.status).toBe('fail');
    const devPub = await checkDirectory('Storage', path.join(dir, 'public_html', 'files'), 1, false);
    expect(devPub[0]!.status).toBe('warn');
  });

  it('tests outbound TCP without sending data', async () => {
    expect((await checkTcp('local', '127.0.0.1', port)).status).toBe('ok');
    expect((await checkTcp('closed', '127.0.0.1', 1, 2000)).status).toBe('fail');
  });
});
