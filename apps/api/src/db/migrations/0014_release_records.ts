import { sql, type Kysely } from 'kysely';

/**
 * Installed-release history (roadmap O-7). The upgrade CLI writes one row per finished install/upgrade:
 * which version, from which version, the database changes it applied, and when. Never edited afterwards.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('release_records')
    .addColumn('id', 'integer', (c) => c.primaryKey().autoIncrement().unsigned())
    .addColumn('version', 'varchar(32)', (c) => c.notNull())
    .addColumn('previous_version', 'varchar(32)')
    .addColumn('git_commit', 'varchar(64)')
    .addColumn('migrations_applied', 'text', (c) => c.notNull())
    .addColumn('started_at', 'timestamp', (c) => c.notNull().defaultTo(sql`CURRENT_TIMESTAMP`))
    .addColumn('finished_at', 'timestamp', (c) => c.notNull().defaultTo(sql`CURRENT_TIMESTAMP`))
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  // Development only.
  await db.schema.dropTable('release_records').ifExists().execute();
}
