import type { FastifyPluginAsync } from 'fastify';
import { sql } from 'kysely';
import type { Db } from '../../db/client.js';
import { recordAudit } from '../../lib/audit.js';
import { notFound } from '../../lib/errors.js';
import { requirePermission } from '../../plugins/auth.js';
import { APP_VERSION } from '../../version.js';
import { routeId } from './common.js';

/**
 * Personal data export for one person (Personal Data Protection Act No. 9 of 2022, s.13 right of access; the school
 * must answer in writing within 21 working days, s.17; ADR 0012).
 *
 * Collects every row that refers to the person's record, found from the database's own foreign keys, so tables added
 * later are included without changing this file. If the person has a sign-in account, the account (without secrets),
 * its roles and its own audit trail are included too. Uploaded file contents are listed, not embedded.
 *
 * Who may export follows the existing separation of duties: students by the registrar or principal, guardians by the
 * registrar, staff by the school administrator. Every export is audited.
 */
const SUBJECTS = {
  students: { table: 'student_profiles', guard: requirePermission('students.manage', 'students.read.all') },
  guardians: { table: 'guardian_profiles', guard: requirePermission('guardians.link.manage') },
  staff: { table: 'staff_profiles', guard: requirePermission('staff.manage') },
} as const;

/** Never exported: secrets and transient sign-in state (same rule as the full school export). */
const SKIP_TABLES = new Set(['sessions', 'user_tokens', 'login_attempts', 'jobs', 'user_recovery_codes']);
const SECRET_COLUMNS = new Set(['password_hash', 'totp_secret', 'totp_pending_secret', 'totp_last_step', 'id_hash', 'token_hash']);

type Row = Record<string, unknown>;

function clean(row: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) {
    if (SECRET_COLUMNS.has(k)) continue;
    out[k] = v instanceof Date ? v.toISOString() : Buffer.isBuffer(v) ? `[${v.length} bytes]` : typeof v === 'bigint' ? String(v) : v;
  }
  return out;
}

/** Tables (and columns) with a foreign key to `table`.id, from information_schema. */
async function referencing(db: Db, table: string): Promise<Array<{ table: string; column: string }>> {
  const { rows } = await sql<{ t: string; c: string }>`
    SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.KEY_COLUMN_USAGE
    WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME = ${table} AND REFERENCED_COLUMN_NAME = 'id'
    ORDER BY TABLE_NAME, COLUMN_NAME`.execute(db);
  return rows.filter((r) => !SKIP_TABLES.has(r.t)).map((r) => ({ table: r.t, column: r.c }));
}

async function rowsWhere(db: Db, table: string, column: string, id: number): Promise<Row[]> {
  const { rows } = await sql<Row>`SELECT * FROM ${sql.table(table)} WHERE ${sql.ref(column)} = ${id} LIMIT 10000`.execute(db);
  return rows.map(clean);
}

export async function buildSubjectExport(db: Db, subject: keyof typeof SUBJECTS, id: number) {
  const base = SUBJECTS[subject].table;
  const { rows: found } = await sql<Row>`SELECT * FROM ${sql.table(base)} WHERE id = ${id}`.execute(db);
  const record = found[0];
  if (!record) return null;

  const tables: Record<string, Row[]> = { [base]: [clean(record)] };
  const add = (name: string, rows: Row[]) => {
    if (rows.length) tables[name] = [...(tables[name] ?? []), ...rows];
  };
  for (const ref of await referencing(db, base)) add(ref.table, await rowsWhere(db, ref.table, ref.column, id));

  // The linked sign-in account: the account itself, its roles and what it did (its own audit trail).
  const userId = typeof record.user_id === 'number' ? record.user_id : null;
  if (userId !== null) {
    add('users', await rowsWhere(db, 'users', 'id', userId));
    add('user_roles', await rowsWhere(db, 'user_roles', 'user_id', userId));
    add('audit_events (actions by this account)', await rowsWhere(db, 'audit_events', 'actor_user_id', userId));
  }
  // Changes made to this record by others.
  const { rows: history } = await sql<Row>`
    SELECT * FROM audit_events WHERE entity_type = ${subject === 'students' ? 'student' : subject === 'guardians' ? 'guardian' : 'staff'}
      AND entity_id = ${String(id)} ORDER BY id LIMIT 10000`.execute(db);
  add('audit_events (changes to this record)', history.map(clean));

  const school = await db.selectFrom('schools').select('name').executeTakeFirst();
  return {
    format: 1,
    kind: 'personal-data-export',
    law: 'Personal Data Protection Act, No. 9 of 2022, section 13',
    school: school?.name ?? null,
    subject: { type: subject, id },
    generatedAt: new Date().toISOString(),
    appVersion: APP_VERSION,
    notes: [
      'Every record in this school system that refers to this person, as stored. Ids refer to other records in the same system.',
      'Uploaded files are listed by name and size; the school can provide copies on request.',
      'Passwords, two-step sign-in secrets and sign-in sessions are never exported.',
    ],
    tables,
  };
}

export const subjectExportRoutes: FastifyPluginAsync<{ db: Db }> = async (app, { db }) => {
  for (const [subject, { guard }] of Object.entries(SUBJECTS) as Array<[keyof typeof SUBJECTS, (typeof SUBJECTS)[keyof typeof SUBJECTS]]>) {
    app.get(`/${subject}/:id/personal-data`, { preHandler: guard }, async (req, reply) => {
      const id = routeId(req);
      const doc = await buildSubjectExport(db, subject, id);
      if (!doc) throw notFound();
      await recordAudit(db, req, {
        action: 'privacy.personal_data_exported',
        entityType: subject === 'students' ? 'student' : subject === 'guardians' ? 'guardian' : 'staff',
        entityId: id,
        metadata: { tables: Object.keys(doc.tables).length },
      });
      return reply
        .header('content-disposition', `attachment; filename="personal-data-${subject}-${id}.json"`)
        .header('cache-control', 'no-store')
        .send(doc);
    });
  }
};
