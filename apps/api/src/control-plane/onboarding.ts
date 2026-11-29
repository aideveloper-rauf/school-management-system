import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { resolveTxt } from 'node:dns/promises';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';

/**
 * School registration and onboarding (roadmap S-2, ADR 0011), in the product team's control plane.
 *
 * The team records a school that asked to join (usually from the website's demo-request email) and works through the
 * blueprint's onboarding steps in order. Each step records who completed it, when, and how; contact verification
 * must say which method was used. Domain verification is checked automatically: the school publishes a TXT record
 * `_sms-verify.<domain>` with the registration's token. The school gets a private status link that shows only its
 * name and progress, never contact details. Withdrawing a registration erases its contact details.
 */

export const STEPS = [
  { key: 'registered', label: 'Registered' },
  { key: 'contact_verified', label: 'Contact verified' },
  { key: 'domain_verified', label: 'Domain verified' },
  { key: 'deployment_chosen', label: 'Deployment chosen' },
  { key: 'hosting_checked', label: 'Hosting checked' },
  { key: 'installed', label: 'Installed' },
  { key: 'admin_created', label: 'First administrator set up' },
  { key: 'school_configured', label: 'School year and classes set up' },
  { key: 'records_imported', label: 'Records imported' },
  { key: 'backup_mail_verified', label: 'Backups and email checked' },
  { key: 'ready', label: 'Ready' },
] as const;
export type StepKey = (typeof STEPS)[number]['key'];

export interface StepRecord {
  step: StepKey;
  at: string;
  by: string;
  /** How it was done (for contact verification: the method). Free text written by the team. */
  note: string;
}

export interface Registration {
  id: string;
  /** Secret for the school's status link. */
  statusToken: string;
  /** Value the school publishes in DNS to prove it controls the domain. */
  domainToken: string;
  createdAt: string;
  schoolName: string;
  domain: string;
  /** Contact details: erased when the registration is withdrawn. */
  contact: { name: string; email: string; phone: string } | null;
  students: number | null;
  deployment: 'managed' | 'school_hosting' | null;
  installationId: string | null;
  steps: StepRecord[];
  withdrawnAt: string | null;
  withdrawnBy?: string;
}

const DOMAIN_RE = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const text = (max: number) => z.string().trim().max(max);

export const createRegistrationSchema = z.object({
  schoolName: text(191).min(2),
  domain: z
    .string()
    .trim()
    .toLowerCase()
    .transform((d) => d.replace(/^https?:\/\//, '').replace(/\/.*$/, ''))
    .pipe(z.string().regex(DOMAIN_RE, 'Enter a domain such as school.lk')),
  contactName: text(191).min(2),
  contactEmail: z.string().trim().toLowerCase().email().max(191),
  contactPhone: text(40).default(''),
  students: z.coerce
    .number()
    .int()
    .min(1)
    .max(20000)
    .optional()
    .or(z.literal('').transform(() => undefined)),
});

export const completeStepSchema = z.object({
  note: text(500).default(''),
  deployment: z.enum(['managed', 'school_hosting']).optional(),
  installationId: z
    .string()
    .uuid()
    .optional()
    .or(z.literal('').transform(() => undefined)),
});

export type TxtResolver = (name: string) => Promise<string[][]>;

export function nextStep(r: Registration): StepKey | null {
  const done = new Set(r.steps.map((s) => s.step));
  return STEPS.find((s) => !done.has(s.key))?.key ?? null;
}

export class OnboardingError extends Error {}

export class RegistrationStore {
  private readonly dir: string;
  constructor(dataDir: string) {
    this.dir = path.resolve(dataDir, 'registrations');
  }
  async init(): Promise<void> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
  }
  private file(id: string): string {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new OnboardingError('Unknown registration.');
    return path.join(this.dir, `${id}.json`);
  }
  async save(r: Registration): Promise<void> {
    const f = this.file(r.id);
    await writeFile(`${f}.tmp`, JSON.stringify(r, null, 2), { mode: 0o600 });
    await rename(`${f}.tmp`, f);
  }
  async get(id: string): Promise<Registration | null> {
    let f: string;
    try {
      f = this.file(id);
    } catch {
      return null;
    }
    if (!existsSync(f)) return null;
    return JSON.parse(await readFile(f, 'utf8')) as Registration;
  }
  async all(): Promise<Registration[]> {
    const out: Registration[] = [];
    for (const f of await readdir(this.dir)) if (f.endsWith('.json')) out.push(JSON.parse(await readFile(path.join(this.dir, f), 'utf8')));
    return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  async byStatusToken(token: string): Promise<Registration | null> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    return (await this.all()).find((r) => r.statusToken === token) ?? null;
  }

  async create(input: z.infer<typeof createRegistrationSchema>, by: string): Promise<Registration> {
    const now = new Date().toISOString();
    const r: Registration = {
      id: randomUUID(),
      statusToken: randomBytes(32).toString('base64url'),
      domainToken: `sms-verify-${randomBytes(16).toString('hex')}`,
      createdAt: now,
      schoolName: input.schoolName,
      domain: input.domain,
      contact: { name: input.contactName, email: input.contactEmail, phone: input.contactPhone },
      students: input.students ?? null,
      deployment: null,
      installationId: null,
      steps: [{ step: 'registered', at: now, by, note: '' }],
      withdrawnAt: null,
    };
    await this.save(r);
    return r;
  }

  /** Complete the next step. Steps go strictly in order; some need extra input or an automatic check. */
  async complete(
    id: string,
    step: StepKey,
    input: z.infer<typeof completeStepSchema>,
    by: string,
    resolver: TxtResolver = resolveTxt,
  ): Promise<Registration> {
    const r = await this.get(id);
    if (!r) throw new OnboardingError('Unknown registration.');
    if (r.withdrawnAt) throw new OnboardingError('This registration was withdrawn.');
    const next = nextStep(r);
    if (next !== step) throw new OnboardingError(next ? `The next step is "${label(next)}".` : 'Onboarding is complete.');

    let note = input.note;
    if (step === 'contact_verified' && note.length < 5)
      throw new OnboardingError('Say how the contact was verified (for example: phoned the number on the school letterhead).');
    if (step === 'domain_verified') {
      const name = `_sms-verify.${r.domain}`;
      let records: string[][];
      try {
        records = await resolver(name);
      } catch {
        throw new OnboardingError(`No TXT record found at ${name}. Ask the school to add it, then try again (DNS can take a few hours).`);
      }
      if (!records.some((parts) => parts.join('') === r.domainToken))
        throw new OnboardingError(`The TXT record at ${name} does not contain this registration's token.`);
      note = `DNS TXT ${name} checked automatically.${note ? ` ${note}` : ''}`;
    }
    if (step === 'deployment_chosen') {
      if (!input.deployment) throw new OnboardingError('Choose managed hosting or the school’s own hosting.');
      r.deployment = input.deployment;
    }
    if (step === 'installed' && input.installationId) r.installationId = input.installationId;

    r.steps.push({ step, at: new Date().toISOString(), by, note });
    await this.save(r);
    return r;
  }

  /** Withdraw: keep the school name and dates for the record, erase contact details. */
  async withdraw(id: string, by: string): Promise<Registration> {
    const r = await this.get(id);
    if (!r) throw new OnboardingError('Unknown registration.');
    if (r.withdrawnAt) return r;
    r.withdrawnAt = new Date().toISOString();
    r.contact = null;
    // The verification note can name the contact; erase it with the rest.
    r.steps = r.steps.map((s) => ({ ...s, note: s.step === 'contact_verified' ? '[erased]' : s.note }));
    r.withdrawnBy = by;
    await this.save(r);
    return r;
  }
}

export const label = (k: StepKey) => STEPS.find((s) => s.key === k)!.label;

// ---------------------------------------------------------------------------------------------------------------
// Web pages (server-rendered; admin pages behind the control plane's basic auth).

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const STYLE = `body{font:15px system-ui,sans-serif;margin:2rem;color:#1f2933;max-width:60rem}a{color:#1d3a8a}
table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #d9e2ec;padding:.5rem;text-align:left;vertical-align:top}
th{background:#f0f4f8}label{display:block;margin:.6rem 0 .2rem;font-weight:600}input,select,textarea{font:inherit;padding:.4rem;width:100%;max-width:28rem}
button{font:inherit;padding:.5rem 1rem;margin-top:.8rem;background:#1d3a8a;color:#fff;border:0;border-radius:4px;cursor:pointer}
.err{color:#b42318;font-weight:600}.done{color:#18794e}.todo{color:#52606d}.muted{color:#52606d}code{font-size:13px;word-break:break-all}
ol li{margin:.3rem 0}`;

function page(title: string, body: string, opts: { noindex?: boolean } = {}): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${opts.noindex ? '<meta name="robots" content="noindex">' : ''}<title>${esc(title)}</title><style>${STYLE}</style></head><body>${body}</body></html>`;
}

function send(reply: FastifyReply, html: string, status = 200) {
  return reply
    .status(status)
    .type('text/html; charset=utf-8')
    .header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'")
    .header('referrer-policy', 'no-referrer')
    .header('cache-control', 'no-store')
    .send(html);
}

export interface OnboardingRouteOptions {
  store: RegistrationStore;
  requireAdmin: preHandlerHookHandler;
  adminUser: string;
  /** Secret used to derive the form token (the admin password). */
  secret: string;
  resolver?: TxtResolver;
}

export function registerOnboarding(app: FastifyInstance, opts: OnboardingRouteOptions): void {
  const { store, requireAdmin } = opts;
  const formToken = createHmac('sha256', opts.secret).update('sms-control-forms').digest('base64url');
  const hidden = `<input type="hidden" name="_token" value="${formToken}">`;

  // HTML forms post application/x-www-form-urlencoded; parse it without another dependency.
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 8 * 1024 }, (_req, body, done) => {
    done(null, Object.fromEntries(new URLSearchParams(body as string)));
  });

  /** Basic auth is sent by the browser automatically, so state changes also need same-origin and the form token. */
  const checkForm = (req: FastifyRequest): Record<string, string> => {
    const body = (req.body ?? {}) as Record<string, string>;
    const origin = req.headers.origin;
    if (origin) {
      let host: string | null;
      try {
        host = new URL(origin).host;
      } catch {
        host = null;
      }
      if (host !== req.headers.host) throw new OnboardingError('Cross-site request refused.');
    }
    if (body._token !== formToken) throw new OnboardingError('The form expired. Reload the page and try again.');
    return body;
  };
  const by = () => opts.adminUser;

  const listPage = async (error?: string) => {
    const rows = (await store.all())
      .map((r) => {
        const next = nextStep(r);
        return `<tr><td><a href="/onboarding/${r.id}">${esc(r.schoolName)}</a><br><span class="muted">${esc(r.domain)}</span></td>
<td>${r.withdrawnAt ? 'Withdrawn' : next ? `Next: ${esc(label(next))}` : '<span class="done">Ready</span>'}</td>
<td>${esc(r.createdAt.slice(0, 10))}</td></tr>`;
      })
      .join('');
    return page(
      'Onboarding',
      `<p><a href="/">Installations</a></p><h1>School onboarding</h1>
${error ? `<p class="err">${esc(error)}</p>` : ''}
<table><thead><tr><th>School</th><th>Status</th><th>Registered</th></tr></thead><tbody>${rows || '<tr><td colspan="3">No registrations yet.</td></tr>'}</tbody></table>
<h2>Register a school</h2><form method="post" action="/onboarding">${hidden}
<label for="schoolName">School name</label><input id="schoolName" name="schoolName" required maxlength="191">
<label for="domain">Domain the system will use</label><input id="domain" name="domain" required placeholder="school.lk">
<label for="contactName">Contact name</label><input id="contactName" name="contactName" required maxlength="191">
<label for="contactEmail">Contact email</label><input id="contactEmail" name="contactEmail" type="email" required>
<label for="contactPhone">Contact phone</label><input id="contactPhone" name="contactPhone" maxlength="40">
<label for="students">Approximate number of students</label><input id="students" name="students" type="number" min="1">
<button type="submit">Register school</button></form>`,
    );
  };

  const detailPage = (r: Registration, baseUrl: string, error?: string) => {
    const next = nextStep(r);
    const done = new Map(r.steps.map((s) => [s.step, s]));
    const steps = STEPS.map((s) => {
      const d = done.get(s.key);
      return `<li>${d ? `<span class="done">✓ ${esc(s.label)}</span> <span class="muted">${esc(d.at.slice(0, 16).replace('T', ' '))} UTC, ${esc(d.by)}${d.note ? `: ${esc(d.note)}` : ''}</span>` : `<span class="todo">${esc(s.label)}</span>`}</li>`;
    }).join('');
    const extra =
      next === 'deployment_chosen'
        ? `<label for="deployment">Deployment</label><select id="deployment" name="deployment" required><option value="managed">Managed hosting (we host it)</option><option value="school_hosting">The school's own hosting</option></select>`
        : next === 'installed'
          ? `<label for="installationId">Installation id (from System status → Health reporting), if known</label><input id="installationId" name="installationId">`
          : '';
    const noteLabel =
      next === 'contact_verified'
        ? 'How was the contact verified? (required)'
        : next === 'domain_verified'
          ? 'Note (optional; the DNS record is checked automatically)'
          : 'Note (optional)';
    const form =
      r.withdrawnAt || !next
        ? ''
        : `<h2>Next step: ${esc(label(next))}</h2>
${next === 'domain_verified' ? `<p>Ask the school to add this DNS record, then complete the step:<br>TXT <code>_sms-verify.${esc(r.domain)}</code> = <code>${esc(r.domainToken)}</code></p>` : ''}
<form method="post" action="/onboarding/${r.id}/steps/${next}">${hidden}${extra}
<label for="note">${noteLabel}</label><textarea id="note" name="note" maxlength="500" rows="2" ${next === 'contact_verified' ? 'required minlength="5"' : ''}></textarea>
<button type="submit">Mark "${esc(label(next))}" done</button></form>`;
    return page(
      r.schoolName,
      `<p><a href="/onboarding">All registrations</a></p><h1>${esc(r.schoolName)}</h1>
${error ? `<p class="err">${esc(error)}</p>` : ''}
<p>${esc(r.domain)}${r.students ? `, about ${r.students} students` : ''}${r.deployment ? `, ${r.deployment === 'managed' ? 'managed hosting' : 'own hosting'}` : ''}${r.installationId ? `<br>Installation <code>${esc(r.installationId)}</code>` : ''}</p>
${r.withdrawnAt ? `<p class="err">Withdrawn ${esc(r.withdrawnAt.slice(0, 10))}. Contact details were erased.</p>` : r.contact ? `<p>Contact: ${esc(r.contact.name)}, <a href="mailto:${esc(r.contact.email)}">${esc(r.contact.email)}</a>${r.contact.phone ? `, ${esc(r.contact.phone)}` : ''}</p>` : ''}
<p>School's status link (send it to the contact): <code>${esc(baseUrl)}/status/${esc(r.statusToken)}</code></p>
<ol>${steps}</ol>${form}
${r.withdrawnAt ? '' : `<form method="post" action="/onboarding/${r.id}/withdraw">${hidden}<button type="submit" style="background:#b42318">Withdraw and erase contact details</button></form>`}`,
    );
  };

  const baseUrl = (req: FastifyRequest) => `${req.protocol}://${req.headers.host ?? 'localhost'}`;

  app.get('/onboarding', { preHandler: requireAdmin }, async (_req, reply) => send(reply, await listPage()));

  app.post('/onboarding', { preHandler: requireAdmin }, async (req, reply) => {
    try {
      const body = checkForm(req);
      const parsed = createRegistrationSchema.safeParse(body);
      if (!parsed.success) throw new OnboardingError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
      const r = await store.create(parsed.data, by());
      return reply.redirect(`/onboarding/${r.id}`, 303);
    } catch (err) {
      if (err instanceof OnboardingError) return send(reply, await listPage(err.message), 422);
      throw err;
    }
  });

  app.get('/onboarding/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const r = await store.get((req.params as { id: string }).id);
    if (!r) return send(reply, page('Not found', '<p>Unknown registration.</p>'), 404);
    return send(reply, detailPage(r, baseUrl(req)));
  });

  app.post('/onboarding/:id/steps/:step', { preHandler: requireAdmin }, async (req, reply) => {
    const { id, step } = req.params as { id: string; step: string };
    const r = await store.get(id);
    if (!r) return send(reply, page('Not found', '<p>Unknown registration.</p>'), 404);
    try {
      const body = checkForm(req);
      if (!STEPS.some((s) => s.key === step)) throw new OnboardingError('Unknown step.');
      const input = completeStepSchema.safeParse(body);
      if (!input.success) throw new OnboardingError(input.error.issues.map((i) => i.message).join('; '));
      await store.complete(id, step as StepKey, input.data, by(), opts.resolver);
      return reply.redirect(`/onboarding/${id}`, 303);
    } catch (err) {
      if (err instanceof OnboardingError) return send(reply, detailPage(r, baseUrl(req), err.message), 422);
      throw err;
    }
  });

  app.post('/onboarding/:id/withdraw', { preHandler: requireAdmin }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const r = await store.get(id);
    if (!r) return send(reply, page('Not found', '<p>Unknown registration.</p>'), 404);
    try {
      checkForm(req);
      await store.withdraw(id, by());
      return reply.redirect(`/onboarding/${id}`, 303);
    } catch (err) {
      if (err instanceof OnboardingError) return send(reply, detailPage(r, baseUrl(req), err.message), 422);
      throw err;
    }
  });

  /** Public status page for the school: name and progress only. The token is the only key. */
  app.get('/status/:token', async (req, reply) => {
    const r = await store.byStatusToken((req.params as { token: string }).token);
    if (!r) return send(reply, page('Not found', '<p>This status link is not valid.</p>', { noindex: true }), 404);
    const done = new Set(r.steps.map((s) => s.step));
    const items = STEPS.map(
      (s) => `<li class="${done.has(s.key) ? 'done' : 'todo'}">${done.has(s.key) ? '✓ ' : ''}${esc(s.label)}</li>`,
    ).join('');
    return send(
      reply,
      page(
        `Onboarding: ${r.schoolName}`,
        `<h1>${esc(r.schoolName)}</h1>${r.withdrawnAt ? '<p>This registration was withdrawn.</p>' : `<p>Setting up your school's system. Steps done so far:</p><ol>${items}</ol>`}`,
        { noindex: true },
      ),
    );
  });
}
