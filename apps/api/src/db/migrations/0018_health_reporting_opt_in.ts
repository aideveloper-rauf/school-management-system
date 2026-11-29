import type { Kysely } from 'kysely';

/**
 * School-level opt-in for health reporting to the product team (roadmap S-6, ADR 0009). Off by default. Reports need
 * BOTH the installation setting (HEALTH_REPORT_URL) and this school decision, and never contain school data.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('schools')
    .addColumn('health_reporting_enabled', 'boolean', (c) => c.notNull().defaultTo(false))
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  // Development only.
  await db.schema.alterTable('schools').dropColumn('health_reporting_enabled').execute();
}
