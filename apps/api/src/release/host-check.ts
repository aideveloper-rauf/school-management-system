import { randomBytes } from 'node:crypto';
import { mkdir, rm, statfs, writeFile, readFile } from 'node:fs/promises';
import { connect } from 'node:net';
import path from 'node:path';
import { getHeapStatistics } from 'node:v8';
import { freemem, totalmem } from 'node:os';
import { sql } from 'kysely';
import type { AppConfig } from '../config/env.js';
import type { Db } from '../db/client.js';
import { nodeVersionSupported } from './upgrade.js';

/**
 * Hosting compatibility gate (roadmap H-1, blueprint §11). Measures what this installation needs from a
 * cPanel plan so the results can be recorded in docs/deployment.md. Run with `cli/host-check.js`.
 *
 * The only writes are a scratch file in STORAGE_DIR / BACKUP_DIR and two scratch tables
 * (`zz_host_check_*`), all removed before the check returns. No personal data is touched or printed.
 */
export type CheckStatus = 'ok' | 'warn' | 'fail';
export interface CheckResult {
  name: string;
  status: CheckStatus;
  detail: string;
}

export interface DbVersion {
  flavor: 'mysql' | 'mariadb';
  major: number;
  minor: number;
}

/** Parse `SELECT VERSION()` output, e.g. "8.0.36", "10.11.6-MariaDB-log", "5.5.5-10.6.12-MariaDB". */
export function parseDbVersion(version: string): DbVersion | null {
  const maria = /(\d+)\.(\d+)\.\d+-MariaDB/i.exec(version.replace(/^5\.5\.5-/, ''));
  if (maria) return { flavor: 'mariadb', major: Number(maria[1]), minor: Number(maria[2]) };
  const mysql = /^(\d+)\.(\d+)/.exec(version);
  return mysql ? { flavor: 'mysql', major: Number(mysql[1]), minor: Number(mysql[2]) } : null;
}

/** MySQL 8.0+ or MariaDB 10.6+ (SKIP LOCKED for the job queue). */
export function dbVersionSupported(v: DbVersion): boolean {
  if (v.flavor === 'mysql') return v.major >= 8;
  return v.major > 10 || (v.major === 10 && v.minor >= 6);
}

const MB = 1024 * 1024;
const mb = (bytes: number) => `${Math.round(bytes / MB)} MB`;

export function checkNode(version: string): CheckResult {
  return nodeVersionSupported(version)
    ? { name: 'Node.js version', status: 'ok', detail: version }
    : { name: 'Node.js version', status: 'fail', detail: `${version}; need 22.12+ or 24+ (choose it in Setup Node.js App)` };
}

/** One API process needs roughly 150–250 MB; the V8 heap limit is the hard ceiling the host allows us. */
export function checkMemory(heapLimit: number, free: number, total: number): CheckResult {
  const detail = `heap limit ${mb(heapLimit)}, free ${mb(free)} of ${mb(total)}`;
  if (heapLimit < 192 * MB) return { name: 'Memory', status: 'fail', detail: `${detail}; need a heap limit of 192 MB or more` };
  if (heapLimit < 256 * MB) return { name: 'Memory', status: 'warn', detail: `${detail}; 256 MB or more recommended` };
  return { name: 'Memory', status: 'ok', detail };
}

/** Production settings that are easy to get wrong in the panel's environment-variable form. */
export function checkProductionConfig(cfg: AppConfig): CheckResult[] {
  const out: CheckResult[] = [];
  const prod = cfg.NODE_ENV === 'production';
  out.push({
    name: 'NODE_ENV',
    status: prod ? 'ok' : 'warn',
    detail: prod ? 'production' : `${cfg.NODE_ENV}; set NODE_ENV=production on the live site`,
  });
  const https = cfg.APP_ORIGIN.startsWith('https://');
  out.push({
    name: 'HTTPS origin',
    status: https ? 'ok' : prod ? 'fail' : 'warn',
    detail: https ? cfg.APP_ORIGIN : `APP_ORIGIN is ${cfg.APP_ORIGIN}; the live site must use https://`,
  });
  out.push({
    name: 'Secure cookies',
    status: cfg.COOKIE_SECURE ? 'ok' : prod ? 'fail' : 'warn',
    detail: cfg.COOKIE_SECURE ? 'COOKIE_SECURE=true' : 'set COOKIE_SECURE=true on the live site',
  });
  return out;
}

/** A directory must be writable, private (not under public_html) and have free space. */
export async function checkDirectory(label: string, dir: string, minFreeMb: number, production = true): Promise<CheckResult[]> {
  const full = path.resolve(dir);
  const out: CheckResult[] = [];
  const isPublic = full.split(/[\\/]/).some((part) => /^(public_html|www|htdocs)$/i.test(part));
  out.push(
    isPublic
      ? {
          name: `${label} is private`,
          status: production ? 'fail' : 'warn',
          detail: `${full} looks web-accessible; on the live site keep it outside public_html`,
        }
      : { name: `${label} is private`, status: 'ok', detail: full },
  );
  const probe = path.join(full, `.host-check-${randomBytes(6).toString('hex')}`);
  try {
    await mkdir(full, { recursive: true });
    await writeFile(probe, 'host-check', { mode: 0o600 });
    if ((await readFile(probe, 'utf8')) !== 'host-check') throw new Error('read back a different value');
    out.push({ name: `${label} is writable`, status: 'ok', detail: 'create, read and delete a file' });
  } catch (err) {
    out.push({ name: `${label} is writable`, status: 'fail', detail: (err as Error).message });
    return out;
  } finally {
    await rm(probe, { force: true });
  }
  try {
    const s = await statfs(full);
    const free = s.bavail * s.bsize;
    out.push({
      name: `${label} free space`,
      status: free < minFreeMb * MB ? 'warn' : 'ok',
      detail: `${mb(free)} free${free < minFreeMb * MB ? `; ${minFreeMb} MB or more recommended` : ''} (the account quota may be lower)`,
    });
  } catch {
    out.push({ name: `${label} free space`, status: 'warn', detail: 'could not be measured on this host' });
  }
  return out;
}

/** Can this host open an outbound TCP connection (SMTP, SMS gateway, AI provider)? Sends no data. */
export function checkTcp(name: string, host: string, port: number, timeoutMs = 5000): Promise<CheckResult> {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    const done = (r: CheckResult) => {
      socket.destroy();
      resolve(r);
    };
    socket.setTimeout(timeoutMs, () => done({ name, status: 'fail', detail: `${host}:${port} timed out (outbound blocked?)` }));
    socket.once('connect', () => done({ name, status: 'ok', detail: `${host}:${port} reachable` }));
    socket.once('error', (err) => done({ name, status: 'fail', detail: `${host}:${port}: ${err.message}` }));
  });
}

const SCRATCH_PARENT = 'zz_host_check_parent';
const SCRATCH_CHILD = 'zz_host_check_child';

async function dropScratch(db: Db): Promise<void> {
  await sql`DROP TABLE IF EXISTS ${sql.table(SCRATCH_CHILD)}`.execute(db);
  await sql`DROP TABLE IF EXISTS ${sql.table(SCRATCH_PARENT)}`.execute(db);
}

/** Database server version, engine, privileges (CREATE/ALTER/DROP/REFERENCES), FK enforcement and SKIP LOCKED. */
export async function checkDatabase(db: Db): Promise<CheckResult[]> {
  const out: CheckResult[] = [];
  let version: string;
  try {
    const { rows } = await sql<{ v: string }>`SELECT VERSION() AS v`.execute(db);
    version = String(rows[0]?.v ?? '');
  } catch (err) {
    return [{ name: 'Database connection', status: 'fail', detail: (err as Error).message }];
  }
  out.push({ name: 'Database connection', status: 'ok', detail: 'connected with the configured DB_* settings' });

  const parsed = parseDbVersion(version);
  out.push(
    parsed && dbVersionSupported(parsed)
      ? { name: 'Database version', status: 'ok', detail: version }
      : { name: 'Database version', status: 'fail', detail: `${version}; need MySQL 8.0+ or MariaDB 10.6+` },
  );

  const { rows: engines } = await sql<{ s: string }>`
    SELECT SUPPORT AS s FROM information_schema.ENGINES WHERE ENGINE = 'InnoDB'`.execute(db);
  const innodb = engines[0] && /^(YES|DEFAULT)$/i.test(engines[0].s);
  out.push({ name: 'InnoDB engine', status: innodb ? 'ok' : 'fail', detail: innodb ? 'available' : 'not available on this server' });

  const { rows: vars } = await sql<{ p: number | string }>`SELECT @@max_allowed_packet AS p`.execute(db);
  const packet = Number(vars[0]?.p ?? 0);
  out.push({
    name: 'max_allowed_packet',
    status: packet < 16 * MB ? 'warn' : 'ok',
    detail: `${mb(packet)}${packet < 16 * MB ? '; 16 MB or more recommended for imports and restores' : ''}`,
  });

  try {
    await dropScratch(db);
    await sql`CREATE TABLE ${sql.table(SCRATCH_PARENT)} (id INT PRIMARY KEY, note VARCHAR(20) NOT NULL)
      ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`.execute(db);
    await sql`CREATE TABLE ${sql.table(SCRATCH_CHILD)} (id INT PRIMARY KEY, parent_id INT NOT NULL,
      CONSTRAINT zz_host_check_fk FOREIGN KEY (parent_id) REFERENCES ${sql.table(SCRATCH_PARENT)} (id))
      ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`.execute(db);
    await sql`ALTER TABLE ${sql.table(SCRATCH_PARENT)} ADD COLUMN extra INT NULL`.execute(db);
    out.push({ name: 'Database privileges', status: 'ok', detail: 'CREATE, ALTER, DROP and REFERENCES work' });

    // Sinhala and Tamil text must round-trip unchanged.
    const sample = 'සිංහල தமிழ்';
    await sql`INSERT INTO ${sql.table(SCRATCH_PARENT)} (id, note) VALUES (1, ${sample})`.execute(db);
    const { rows: back } = await sql<{ note: string }>`SELECT note FROM ${sql.table(SCRATCH_PARENT)} WHERE id = 1`.execute(db);
    out.push(
      back[0]?.note === sample
        ? { name: 'Unicode (utf8mb4)', status: 'ok', detail: 'Sinhala and Tamil text stored and read back unchanged' }
        : { name: 'Unicode (utf8mb4)', status: 'fail', detail: 'Sinhala/Tamil text came back altered' },
    );

    let fkEnforced = false;
    try {
      await sql`INSERT INTO ${sql.table(SCRATCH_CHILD)} (id, parent_id) VALUES (1, 999)`.execute(db);
    } catch {
      fkEnforced = true;
    }
    out.push({
      name: 'Foreign keys enforced',
      status: fkEnforced ? 'ok' : 'fail',
      detail: fkEnforced ? 'a row pointing at a missing parent was rejected' : 'orphan row accepted; check engine and foreign_key_checks',
    });

    try {
      await db.transaction().execute(async (trx) => {
        await sql`SELECT id FROM ${sql.table(SCRATCH_PARENT)} FOR UPDATE SKIP LOCKED`.execute(trx);
      });
      out.push({ name: 'SKIP LOCKED (job queue)', status: 'ok', detail: 'supported' });
    } catch (err) {
      out.push({ name: 'SKIP LOCKED (job queue)', status: 'fail', detail: (err as Error).message });
    }
  } catch (err) {
    out.push({ name: 'Database privileges', status: 'fail', detail: `${(err as Error).message}; grant ALL on this database to DB_USER` });
  } finally {
    await dropScratch(db).catch(() => undefined);
  }
  return out;
}

export interface HostCheckOptions {
  nodeVersion?: string;
  /** Extra `host:port` targets to test outbound connectivity, e.g. "api.anthropic.com:443". */
  outbound?: string[];
}

export async function runHostCheck(cfg: AppConfig, db: Db, opts: HostCheckOptions = {}): Promise<CheckResult[]> {
  const results: CheckResult[] = [checkNode(opts.nodeVersion ?? process.versions.node)];
  results.push(checkMemory(getHeapStatistics().heap_size_limit, freemem(), totalmem()));
  results.push(...checkProductionConfig(cfg));
  results.push(...(await checkDatabase(db)));
  const prod = cfg.NODE_ENV === 'production';
  results.push(...(await checkDirectory('Storage (STORAGE_DIR)', cfg.STORAGE_DIR, 1024, prod)));
  results.push(...(await checkDirectory('Backups (BACKUP_DIR)', cfg.BACKUP_DIR, 1024, prod)));

  const targets: [string, string, number][] = [];
  if (cfg.MAIL_TRANSPORT === 'smtp' && cfg.SMTP_HOST) targets.push(['Outbound SMTP', cfg.SMTP_HOST, cfg.SMTP_PORT]);
  if (cfg.SMS_TRANSPORT === 'http' && cfg.SMS_HTTP_URL) {
    try {
      const u = new URL(cfg.SMS_HTTP_URL);
      targets.push(['Outbound SMS gateway', u.hostname, Number(u.port) || (u.protocol === 'http:' ? 80 : 443)]);
    } catch {
      results.push({ name: 'Outbound SMS gateway', status: 'fail', detail: 'SMS_HTTP_URL is not a valid URL' });
    }
  }
  if (cfg.FEATURE_AI) targets.push(['Outbound AI provider', 'api.anthropic.com', 443]);
  if (cfg.HEALTH_REPORT_URL) {
    const u = new URL(cfg.HEALTH_REPORT_URL);
    targets.push(['Outbound health receiver', u.hostname, Number(u.port) || (u.protocol === 'http:' ? 80 : 443)]);
  }
  if (cfg.UPDATE_FEED_URL) {
    const u = new URL(cfg.UPDATE_FEED_URL);
    targets.push(['Outbound release channel', u.hostname, Number(u.port) || (u.protocol === 'http:' ? 80 : 443)]);
  }
  for (const t of opts.outbound ?? []) {
    const [host, port] = t.split(':');
    if (host) targets.push([`Outbound ${host}`, host, Number(port) || 443]);
  }
  for (const [name, host, port] of targets) results.push(await checkTcp(name, host, port));
  return results;
}
