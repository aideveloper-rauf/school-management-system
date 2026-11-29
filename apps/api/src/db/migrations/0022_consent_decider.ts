import { sql, type Kysely } from 'kysely';

/**
 * Who decided a consent record: a parent/guardian or the student (16+). Stored explicitly so the history stays right
 * when a guardian profile is later deleted or anonymised (guardian_id alone could become null). ADR 0013.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('consent_records')
    .addColumn('decider', 'varchar(8)', (c) => c.notNull().defaultTo('guardian'))
    .execute();
  await sql`UPDATE consent_records SET decider = 'student' WHERE guardian_id IS NULL`.execute(db);
  await sql`ALTER TABLE consent_records ADD CONSTRAINT chk_cr_decider CHECK (decider IN ('guardian', 'student'))`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  // Development only.
  await sql`ALTER TABLE consent_records DROP CHECK chk_cr_decider`.execute(db);
  await db.schema.alterTable('consent_records').dropColumn('decider').execute();
}
