import type { Kysely } from 'kysely';

/**
 * Privacy notice and Data Protection Officer contact (Personal Data Protection Act No. 9 of 2022, s.11 + Schedule V
 * and s.20(4); ADR 0012). The school writes the notice; the DPO contact is published with it on a public page.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('schools')
    .addColumn('dpo_name', 'varchar(191)')
    .addColumn('dpo_email', 'varchar(191)')
    .addColumn('dpo_phone', 'varchar(40)')
    .addColumn('privacy_notice', 'text')
    .addColumn('privacy_notice_updated_at', 'datetime')
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  // Development only.
  for (const c of ['dpo_name', 'dpo_email', 'dpo_phone', 'privacy_notice', 'privacy_notice_updated_at'])
    await db.schema.alterTable('schools').dropColumn(c).execute();
}
