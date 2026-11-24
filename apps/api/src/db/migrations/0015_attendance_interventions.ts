import { sql, type Kysely } from 'kysely';

/**
 * Attendance-risk follow-up (roadmap X-2). The risk flag itself is computed from registers, never stored; staff record
 * what they did about a flagged student here. Notes are pastoral free text: they stay in this table (scoped reads)
 * and are never copied into audit metadata or logs.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  const now = sql`CURRENT_TIMESTAMP`;
  await db.schema
    .createTable('attendance_interventions')
    .addColumn('id', 'integer', (c) => c.primaryKey().autoIncrement().unsigned())
    .addColumn('student_id', 'integer', (c) => c.notNull().unsigned())
    .addColumn('action', 'varchar(32)', (c) => c.notNull())
    .addColumn('note', 'varchar(1000)')
    .addColumn('status', 'varchar(8)', (c) => c.notNull().defaultTo('open'))
    .addColumn('outcome', 'varchar(1000)')
    .addColumn('opened_by', 'integer', (c) => c.unsigned())
    .addColumn('opened_at', 'timestamp', (c) => c.notNull().defaultTo(now))
    .addColumn('closed_by', 'integer', (c) => c.unsigned())
    .addColumn('closed_at', 'timestamp')
    .addForeignKeyConstraint('fk_ai_student', ['student_id'], 'student_profiles', ['id'], (c) => c.onDelete('restrict'))
    .addForeignKeyConstraint('fk_ai_opened_by', ['opened_by'], 'users', ['id'], (c) => c.onDelete('set null'))
    .addForeignKeyConstraint('fk_ai_closed_by', ['closed_by'], 'users', ['id'], (c) => c.onDelete('set null'))
    .addCheckConstraint('chk_ai_status', sql`status IN ('open', 'closed')`)
    .execute();
  await db.schema.createIndex('idx_ai_student_status').on('attendance_interventions').columns(['student_id', 'status']).execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  // Development only.
  await db.schema.dropTable('attendance_interventions').ifExists().execute();
}
