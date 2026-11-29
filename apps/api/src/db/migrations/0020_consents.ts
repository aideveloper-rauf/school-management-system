import { sql, type Kysely } from 'kysely';

/**
 * Consent records (PDPA Schedule I(a)/II(a), s.14; ADR 0013). Purposes are defined by the school. Records are
 * append-only: the current status for a student and purpose is the newest row.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  const now = sql`CURRENT_TIMESTAMP`;
  await db.schema
    .createTable('consent_purposes')
    .addColumn('id', 'integer', (c) => c.primaryKey().autoIncrement().unsigned())
    .addColumn('name', 'varchar(120)', (c) => c.notNull().unique())
    .addColumn('description', 'varchar(500)')
    .addColumn('is_active', 'boolean', (c) => c.notNull().defaultTo(true))
    .addColumn('created_at', 'timestamp', (c) => c.notNull().defaultTo(now))
    .execute();
  await db.schema
    .createTable('consent_records')
    .addColumn('id', 'integer', (c) => c.primaryKey().autoIncrement().unsigned())
    .addColumn('student_id', 'integer', (c) => c.notNull().unsigned())
    .addColumn('purpose_id', 'integer', (c) => c.notNull().unsigned())
    .addColumn('status', 'varchar(10)', (c) => c.notNull())
    .addColumn('method', 'varchar(16)', (c) => c.notNull())
    .addColumn('guardian_id', 'integer', (c) => c.unsigned())
    .addColumn('recorded_by', 'integer', (c) => c.unsigned())
    .addColumn('recorded_at', 'timestamp', (c) => c.notNull().defaultTo(now))
    .addForeignKeyConstraint('fk_cr_student', ['student_id'], 'student_profiles', ['id'], (c) => c.onDelete('cascade'))
    .addForeignKeyConstraint('fk_cr_purpose', ['purpose_id'], 'consent_purposes', ['id'], (c) => c.onDelete('restrict'))
    .addForeignKeyConstraint('fk_cr_guardian', ['guardian_id'], 'guardian_profiles', ['id'], (c) => c.onDelete('set null'))
    .addForeignKeyConstraint('fk_cr_recorded_by', ['recorded_by'], 'users', ['id'], (c) => c.onDelete('set null'))
    .addCheckConstraint('chk_cr_status', sql`status IN ('given', 'withdrawn')`)
    .addCheckConstraint('chk_cr_method', sql`method IN ('form', 'in_person', 'email', 'phone', 'portal')`)
    .execute();
  await db.schema.createIndex('idx_cr_student_purpose').on('consent_records').columns(['student_id', 'purpose_id', 'id']).execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  // Development only.
  await db.schema.dropTable('consent_records').ifExists().execute();
  await db.schema.dropTable('consent_purposes').ifExists().execute();
}
