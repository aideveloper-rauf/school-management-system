import { Writable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DummyDriver, Kysely, MysqlAdapter, MysqlIntrospector, MysqlQueryCompiler } from 'kysely';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { loadConfig } from '../config/env.js';
import type { Database } from '../db/types.js';
import { pathOnly, scrubLogText } from './log.js';

/** Roadmap O-9: nothing secret or personal reaches the logs. */

const PASSWORD = 'Correct-Horse-Battery-77';
const EMAIL = 'nimali.perera@example.lk';
const COOKIE = 'sessioncookievalue0123456789abcdefABCDEF';
const CSRF = 'csrftokenvalue0123456789abcdefABCDEFxyz';
const SEARCH = 'Wickramasinghe';

let app: FastifyInstance;
let lines = '';

beforeAll(async () => {
  const db = new Kysely<Database>({
    dialect: {
      createAdapter: () => new MysqlAdapter(),
      createDriver: () => new DummyDriver(),
      createIntrospector: (d) => new MysqlIntrospector(d),
      createQueryCompiler: () => new MysqlQueryCompiler(),
    },
  });
  const sink = new Writable({
    write(chunk, _enc, cb) {
      lines += chunk.toString();
      cb();
    },
  });
  const config = loadConfig({ NODE_ENV: 'test', APP_ORIGIN: 'http://localhost:5173', LOG_LEVEL: 'trace' });
  app = await buildApp({ config, db, logStream: sink });
  // Simulates a database error: mysql2 puts the value in the message and the full SQL in `sql`.
  app.get('/boom', { config: { public: true } }, async () => {
    const err = new Error(`Duplicate entry '${EMAIL}' for key 'users.identifier'`) as Error & { sql: string; code: string };
    err.code = 'ER_DUP_ENTRY';
    err.sql = `INSERT INTO users (identifier, password_hash) VALUES ('${EMAIL}', '${PASSWORD}')`;
    throw err;
  });
});
afterAll(async () => app.close());

describe('log scrubbing (O-9)', () => {
  it('keeps passwords, e-mail, cookies, CSRF tokens, search text and SQL values out of the logs', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { origin: 'http://localhost:5173' },
      payload: { identifier: EMAIL, password: PASSWORD },
    });
    await app.inject({
      method: 'GET',
      url: `/api/v1/students?q=${SEARCH}&token=${CSRF}`,
      headers: { cookie: `sms_session=${COOKIE}`, 'x-csrf-token': CSRF, authorization: `Bearer ${COOKIE}` },
    });
    const boom = await app.inject({ method: 'GET', url: '/boom' });
    expect(boom.statusCode).toBe(500);

    expect(lines).toContain('/api/v1/students'); // requests are logged…
    expect(lines).toContain('ER_DUP_ENTRY'); // …and so is the error code
    for (const secret of [PASSWORD, EMAIL, COOKIE, CSRF, SEARCH]) expect(lines).not.toContain(secret);
    expect(lines).not.toContain('INSERT INTO');
  });

  it('scrubs quoted values, e-mail addresses and long tokens from text', () => {
    expect(scrubLogText(`Duplicate entry 'a@b.lk' for key "x"`)).toBe(`Duplicate entry '…' for key '…'`);
    expect(scrubLogText('contact a.b@school.lk now')).toBe('contact [email] now');
    expect(scrubLogText(`token ${CSRF} end`)).toBe('token [token] end');
    expect(pathOnly('/api/v1/students?q=x')).toBe('/api/v1/students');
  });
});
