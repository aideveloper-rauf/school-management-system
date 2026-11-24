import { sql, type Kysely } from 'kysely';

/**
 * Two-step sign-in with an authenticator app (roadmap U-8). Optional per user; recommended for administrators and
 * principals. `totp_secret` is set once the user has proved their app works; `totp_pending_secret` holds a secret
 * during setup. `totp_last_step` blocks replaying a code. Recovery codes are stored as SHA-256 only and used once.
 * Secrets are protected like the rest of the database (and encrypted in backups); they are never logged or audited.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('users')
    .addColumn('totp_secret', 'varchar(64)')
    .addColumn('totp_pending_secret', 'varchar(64)')
    .addColumn('totp_enabled_at', 'timestamp')
    .addColumn('totp_last_step', 'bigint')
    .execute();
  await db.schema
    .createTable('user_recovery_codes')
    .addColumn('id', 'integer', (c) => c.primaryKey().autoIncrement().unsigned())
    .addColumn('user_id', 'integer', (c) => c.notNull().unsigned())
    .addColumn('code_hash', 'char(64)', (c) => c.notNull())
    .addColumn('used_at', 'timestamp')
    .addColumn('created_at', 'timestamp', (c) => c.notNull().defaultTo(sql`CURRENT_TIMESTAMP`))
    .addForeignKeyConstraint('fk_urc_user', ['user_id'], 'users', ['id'], (c) => c.onDelete('cascade'))
    .addUniqueConstraint('uq_urc_code', ['user_id', 'code_hash'])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  // Development only.
  await db.schema.dropTable('user_recovery_codes').ifExists().execute();
  await db.schema
    .alterTable('users')
    .dropColumn('totp_secret')
    .dropColumn('totp_pending_secret')
    .dropColumn('totp_enabled_at')
    .dropColumn('totp_last_step')
    .execute();
}
