import { timingSafeEqual, createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { healthReportSchema, type HealthReport } from '../release/health-report.js';
import { compareVersions } from '../release/updates.js';
import { RegistrationStore, registerOnboarding, type TxtResolver } from './onboarding.js';

/**
 * Minimal health-report receiver for the product team (roadmap S-6, ADR 0009). NOT part of a school's installation:
 * it is never registered in the school API and never bundled into a release.
 *
 *   POST /v1/health-reports   Bearer <ingest token>; body = HealthReport (strict schema, 16 KB max)
 *   GET  /                    dashboard (HTTP basic auth): latest report per installation, with what needs attention
 *   GET  /v1/installations    the same as JSON (basic auth)
 *
 * Storage is one JSON file per installation (latest report only) in DATA_DIR, plus DATA_DIR/labels.json, which the
 * team edits by hand to name installations ({"<installationId>": "School name"}) once a school has told them its id.
 * Reports carry no school data; the receiver stores nothing else (no IP addresses).
 */
export interface ControlPlaneOptions {
  dataDir: string;
  ingestToken: string;
  adminUser: string;
  adminPassword: string;
  logger?: boolean;
  /** DNS TXT lookup for domain verification (tests pass a fake). */
  resolver?: TxtResolver;
}

interface Stored {
  receivedAt: string;
  report: HealthReport;
}

const ID_RE = /^[0-9a-f-]{36}$/;
const BACKUP_STALE_HOURS = 26;
const SILENT_HOURS = 48;

const sameSecret = (given: string, expected: string): boolean => {
  // Hash first so lengths match and timing does not reveal the length.
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
};

function basicAuthOk(req: FastifyRequest, user: string, password: string): boolean {
  const h = req.headers.authorization ?? '';
  if (!h.startsWith('Basic ')) return false;
  const decoded = Buffer.from(h.slice(6), 'base64').toString('utf8');
  const i = decoded.indexOf(':');
  if (i < 0) return false;
  return sameSecret(decoded.slice(0, i), user) && sameSecret(decoded.slice(i + 1), password);
}

function isNewer(a: string, b: string): boolean {
  try {
    return compareVersions(a, b) > 0;
  } catch {
    return false;
  }
}

/** What needs the product team's attention for one installation. */
export function attentionOf(s: Stored, newestKnown: string | null, now = Date.now()): string[] {
  const r = s.report;
  const out: string[] = [];
  if (now - new Date(s.receivedAt).getTime() > SILENT_HOURS * 3600_000) out.push('No report for 2 days');
  if (r.lastBackupAgeHours === null) out.push('Never backed up');
  else if (r.lastBackupAgeHours > BACKUP_STALE_HOURS) out.push(`Last backup ${r.lastBackupAgeHours} h ago`);
  if (r.jobs.overdue > 0) out.push(`${r.jobs.overdue} jobs overdue (cron?)`);
  if (r.jobs.failed > 0) out.push(`${r.jobs.failed} failed jobs`);
  if (r.deliveryFailures24h > 0) out.push(`${r.deliveryFailures24h} failed deliveries`);
  if (r.securityUpdatePending) out.push('Security update not installed');
  else if (newestKnown && isNewer(newestKnown, r.appVersion)) out.push(`Behind (${newestKnown} exists)`);
  if (r.maintenance) out.push('In maintenance mode');
  if (r.environment !== 'production') out.push(`Environment: ${r.environment}`);
  return out;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export async function buildControlPlane(opts: ControlPlaneOptions): Promise<FastifyInstance> {
  if (opts.ingestToken.length < 24) throw new Error('The ingest token must be at least 24 characters.');
  if (opts.adminPassword.length < 12) throw new Error('The admin password must be at least 12 characters.');
  const dir = path.resolve(opts.dataDir, 'installations');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const labelsFile = path.resolve(opts.dataDir, 'labels.json');

  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 16 * 1024, trustProxy: 'loopback' });

  const loadAll = async (): Promise<Stored[]> => {
    const out: Stored[] = [];
    for (const f of await readdir(dir)) {
      if (!f.endsWith('.json')) continue;
      try {
        out.push(JSON.parse(await readFile(path.join(dir, f), 'utf8')) as Stored);
      } catch {
        /* skip a damaged file */
      }
    }
    return out;
  };
  const labels = async (): Promise<Record<string, string>> => {
    if (!existsSync(labelsFile)) return {};
    try {
      return JSON.parse(await readFile(labelsFile, 'utf8')) as Record<string, string>;
    } catch {
      return {};
    }
  };
  const overview = async () => {
    const [all, names] = await Promise.all([loadAll(), labels()]);
    // Reports are validated on arrival; still, one odd file must never break the page for every school.
    const newer = (a: string, b: string) => {
      try {
        return compareVersions(a, b) > 0;
      } catch {
        return false;
      }
    };
    const newest = all.map((s) => s.report.appVersion).reduce<string | null>((m, v) => (!m || newer(v, m) ? v : m), null);
    return all
      .map((s) => ({
        installationId: s.report.installationId,
        label: names[s.report.installationId] ?? null,
        receivedAt: s.receivedAt,
        report: s.report,
        attention: attentionOf(s, newest),
      }))
      .sort((a, b) => b.attention.length - a.attention.length || a.installationId.localeCompare(b.installationId));
  };
  const requireAdmin = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!basicAuthOk(req, opts.adminUser, opts.adminPassword)) {
      return reply.status(401).header('www-authenticate', 'Basic realm="SMS control plane"').send({ error: 'unauthorized' });
    }
  };

  const store = new RegistrationStore(opts.dataDir);
  await store.init();
  registerOnboarding(app, { store, requireAdmin, adminUser: opts.adminUser, secret: opts.adminPassword, resolver: opts.resolver });

  app.post('/v1/health-reports', async (req, reply) => {
    const auth = req.headers.authorization ?? '';
    if (!auth.startsWith('Bearer ') || !sameSecret(auth.slice(7), opts.ingestToken))
      return reply.status(401).send({ error: 'unauthorized' });
    const parsed = healthReportSchema.safeParse(req.body);
    if (!parsed.success || !ID_RE.test(parsed.data.installationId)) return reply.status(422).send({ error: 'invalid report' });
    const stored: Stored = { receivedAt: new Date().toISOString(), report: parsed.data };
    const file = path.join(dir, `${parsed.data.installationId}.json`);
    await writeFile(`${file}.tmp`, JSON.stringify(stored), { mode: 0o600 });
    await rename(`${file}.tmp`, file);
    return reply.status(202).send({ ok: true });
  });

  app.get('/v1/installations', { preHandler: requireAdmin }, async () => ({ items: await overview() }));

  app.get('/', { preHandler: requireAdmin }, async (_req, reply) => {
    const rows = await overview();
    const body = rows
      .map((r) => {
        const rep = r.report;
        const flags = r.attention.length ? r.attention.map((a) => `<li>${esc(a)}</li>`).join('') : '<li class="ok">OK</li>';
        return `<tr><td>${r.label ? `<b>${esc(r.label)}</b><br>` : ''}<code>${esc(r.installationId)}</code></td>
<td>${esc(rep.appVersion)}${rep.updateChannel ? ` <small>(${esc(rep.updateChannel)})</small>` : ''}<br><small>Node ${esc(rep.nodeVersion)}</small></td>
<td>${rep.lastBackupAgeHours === null ? 'never' : `${rep.lastBackupAgeHours} h`}</td>
<td>${rep.jobs.pending} / ${rep.jobs.failed} / ${rep.jobs.overdue}</td>
<td>${esc(r.receivedAt.replace('T', ' ').slice(0, 16))} UTC</td>
<td><ul>${flags}</ul></td></tr>`;
      })
      .join('\n');
    return reply.type('text/html; charset=utf-8').header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'")
      .send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Installations</title><style>
body{font:14px system-ui,sans-serif;margin:2rem;color:#1f2933}table{border-collapse:collapse;width:100%}
th,td{border-bottom:1px solid #d9e2ec;padding:.5rem;text-align:left;vertical-align:top}th{background:#f0f4f8}
ul{margin:0;padding-left:1rem;color:#b42318}li.ok{color:#18794e;list-style:none;margin-left:-1rem}code{font-size:12px}
</style></head><body><p><a href="/onboarding">School onboarding</a></p><h1>Installations (${rows.length})</h1>
<p>Latest health report per installation. Reports contain no school data; names come from labels.json.</p>
<table><thead><tr><th>Installation</th><th>Release</th><th>Last backup</th><th>Jobs pending / failed / overdue</th><th>Last report</th><th>Needs attention</th></tr></thead>
<tbody>${body || '<tr><td colspan="6">No reports yet.</td></tr>'}</tbody></table></body></html>`);
  });

  return app;
}
