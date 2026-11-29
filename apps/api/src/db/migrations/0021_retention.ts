import type { Kysely } from 'kysely';

/**
 * Retention review (PDPA s.9: keep personal data only as long as needed; ADR 0014). The school sets how many years it
 * keeps records of people who have left; records past that are listed for a person to anonymise. Nothing is automatic.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('schools')
    .addColumn('retention_student_years', 'smallint')
    .addColumn('retention_staff_years', 'smallint')
    .execute();
  for (const t of ['student_profiles', 'staff_profiles', 'guardian_profiles'])
    await db.schema.alterTable(t).addColumn('anonymised_at', 'datetime').execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  // Development only.
  for (const t of ['student_profiles', 'staff_profiles', 'guardian_profiles'])
    await db.schema.alterTable(t).dropColumn('anonymised_at').execute();
  await db.schema.alterTable('schools').dropColumn('retention_student_years').dropColumn('retention_staff_years').execute();
}
