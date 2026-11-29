import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { z } from 'zod';
import type { AppConfig } from '../config/env.js';
import type { Db } from '../db/client.js';
import { currentSchemaVersion } from '../db/migrator.js';
import { maintenanceMessage } from '../lib/maintenance.js';
import { APP_VERSION } from '../version.js';
import { readUpdateState, VERSION_RE } from './updates.js';

/**
 * Opt-in health reporting to the product team (roadmap S-6, ADR 0009).
 *
 * Sent once a day from cron only when BOTH the installation sets HEALTH_REPORT_URL and the school has turned it on
 * in School settings. The report is the fixed, strict shape below: release, database version, backup age, job and
 * delivery counts. It has no school name, no people, no records, no free text and no configuration values. The
 * installation is identified by a random id created here, which the school can read on System status and choose to
 * tell the product team. The exact report is shown on System status before anything is sent.
 */
export const healthReportSchema = z
  .object({
    format: z.literal(1),
    installationId: z.string().uuid(),
    reportedAt: z.string().datetime(),
    appVersion: z.string().max(40).regex(VERSION_RE),
    schemaVersion: z.string().max(100).nullable(),
    nodeVersion: z.string().max(40),
    environment: z.enum(['development', 'test', 'production']),
    updateChannel: z.enum(['stable', 'beta']).nullable(),
    latestAvailable: z.string().max(40).regex(VERSION_RE).nullable(),
    securityUpdatePending: z.boolean(),
    lastBackupAgeHours: z.number().int().min(0).nullable(),
    jobs: z.object({ pending: z.number().int().min(0), failed: z.number().int().min(0), overdue: z.number().int().min(0) }).strict(),
    deliveryFailures24h: z.number().int().min(0),
    maintenance: z.boolean(),
  })
  .strict();
export type HealthReport = z.infer<typeof healthReportSchema>;

const META = {
  id: 'installation_id',
  sentAt: 'health_report_sent_at',
  attemptAt: 'health_report_attempt_at',
  error: 'health_report_error',
} as const;
const OVERDUE_MINUTES = 15;

async function getMeta(db: Db, key: string): Promise<string | undefined> {
  return (await db.selectFrom('app_meta').select('meta_value').where('meta_key', '=', key).executeTakeFirst())?.meta_value;
}
async function setMeta(db: Db, key: string, value: string | null): Promise<void> {
  if (value === null) await db.deleteFrom('app_meta').where('meta_key', '=', key).execute();
  else
    await db
      .insertInto('app_meta')
      .values({ meta_key: key, meta_value: value.slice(0, 255) })
      .onDuplicateKeyUpdate({ meta_value: value.slice(0, 255) })
      .execute();
}

/** Random, stable id for this installation (not derived from anything about the school). */
export async function installationId(db: Db): Promise<string> {
  const existing = await getMeta(db, META.id);
  if (existing) return existing;
  await db
    .insertInto('app_meta')
    .values({ meta_key: META.id, meta_value: randomUUID() })
    .onDuplicateKeyUpdate({ meta_key: sql`meta_key` })
    .execute();
  return (await getMeta(db, META.id))!;
}

export async function buildHealthReport(db: Db, cfg: AppConfig): Promise<HealthReport> {
  const [id, schemaVersion, lastBackup, queue, overdue, failures, maintenance, updates] = await Promise.all([
    installationId(db),
    currentSchemaVersion(db),
    getMeta(db, 'last_backup_at'),
    db
      .selectFrom('jobs')
      .select(['status', db.fn.countAll<number>().as('n')])
      .where('status', 'in', ['pending', 'failed'])
      .groupBy('status')
      .execute(),
    sql<{ n: number }>`SELECT COUNT(*) AS n FROM jobs
      WHERE status = 'pending' AND run_after < CURRENT_TIMESTAMP - INTERVAL ${sql.lit(OVERDUE_MINUTES)} MINUTE`.execute(db),
    db
      .selectFrom('notification_deliveries')
      .select(db.fn.countAll<number>().as('n'))
      .where('status', '=', 'failed')
      .where('created_at', '>', sql<Date>`CURRENT_TIMESTAMP - INTERVAL 1 DAY`)
      .executeTakeFirstOrThrow(),
    maintenanceMessage(db),
    readUpdateState(db, cfg),
  ]);
  const count = (s: string) => Number(queue.find((q) => q.status === s)?.n ?? 0);
  return healthReportSchema.parse({
    format: 1,
    installationId: id,
    reportedAt: new Date().toISOString(),
    appVersion: APP_VERSION,
    schemaVersion,
    nodeVersion: process.versions.node,
    environment: cfg.NODE_ENV,
    updateChannel: cfg.UPDATE_FEED_URL ? cfg.UPDATE_CHANNEL : null,
    latestAvailable: updates.latest?.version ?? null,
    securityUpdatePending: updates.latest?.security ?? false,
    lastBackupAgeHours: lastBackup ? Math.max(0, Math.floor((Date.now() - new Date(lastBackup).getTime()) / 3600_000)) : null,
    jobs: { pending: count('pending'), failed: count('failed'), overdue: Number(overdue.rows[0]?.n ?? 0) },
    deliveryFailures24h: Number(failures.n),
    maintenance: maintenance !== null,
  });
}

export interface HealthReportingState {
  /** The installation has a receiver configured (HEALTH_REPORT_URL). */
  available: boolean;
  /** The school turned reporting on in School settings. */
  schoolEnabled: boolean;
  installationId: string;
  lastSentAt: string | null;
  error: string | null;
}

export async function healthReportingState(db: Db, cfg: AppConfig): Promise<HealthReportingState> {
  const [school, id, sentAt, error] = await Promise.all([
    db.selectFrom('schools').select('health_reporting_enabled').executeTakeFirst(),
    installationId(db),
    getMeta(db, META.sentAt),
    getMeta(db, META.error),
  ]);
  return {
    available: Boolean(cfg.HEALTH_REPORT_URL),
    schoolEnabled: Boolean(school?.health_reporting_enabled),
    installationId: id,
    lastSentAt: sentAt ?? null,
    error: error ?? null,
  };
}

/** Send one report now. Returns false (and sends nothing) unless both switches are on. Records the outcome. */
export async function sendHealthReport(db: Db, cfg: AppConfig): Promise<boolean> {
  const state = await healthReportingState(db, cfg);
  if (!state.available || !state.schoolEnabled) return false;
  const report = await buildHealthReport(db, cfg);
  await setMeta(db, META.attemptAt, report.reportedAt);
  try {
    const res = await fetch(cfg.HEALTH_REPORT_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': 'sms-health-report',
        ...(cfg.HEALTH_REPORT_TOKEN && { authorization: `Bearer ${cfg.HEALTH_REPORT_TOKEN}` }),
      },
      body: JSON.stringify(report),
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`The receiver answered ${res.status}.`);
    await setMeta(db, META.sentAt, report.reportedAt);
    await setMeta(db, META.error, null);
    return true;
  } catch (err) {
    const e = err as Error & { cause?: { code?: string } };
    const msg = e.message.startsWith('The receiver')
      ? e.message
      : `Could not reach the receiver (${e.name === 'TimeoutError' ? 'timed out' : (e.cause?.code ?? e.message)}).`;
    await setMeta(db, META.error, msg);
    throw new Error(msg, { cause: err });
  }
}

/** Daily report from cron. Never throws; the outcome is on System status. */
export async function sendHealthReportIfDue(db: Db, cfg: AppConfig, everyHours = 24): Promise<void> {
  if (!cfg.HEALTH_REPORT_URL) return;
  const [last, attempt] = await Promise.all([getMeta(db, META.sentAt), getMeta(db, META.attemptAt)]);
  const ago = (iso: string | undefined) => (iso ? Date.now() - new Date(iso).getTime() : Infinity);
  // Daily after a success; after a failure, at most once an hour (cron runs every few minutes).
  if (ago(last) < everyHours * 3600_000 || ago(attempt) < 3600_000) return;
  await sendHealthReport(db, cfg).catch(() => undefined);
}
