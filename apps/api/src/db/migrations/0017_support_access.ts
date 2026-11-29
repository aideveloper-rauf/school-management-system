import { sql, type Kysely } from 'kysely';

/**
 * Support access grants (roadmap S-7, ADR 0007). A support account can sign in only while one of its grants is
 * active (approved, not expired, not revoked). The reason is free text: it stays here and is never copied into audit
 * metadata or logs. Rows are kept after expiry so the school has a full record of who was given access and when.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  const now = sql`CURRENT_TIMESTAMP`;
  await db.schema
    .createTable('support_grants')
    .addColumn('id', 'integer', (c) => c.primaryKey().autoIncrement().unsigned())
    .addColumn('user_id', 'integer', (c) => c.notNull().unsigned())
    .addColumn('reason', 'varchar(500)', (c) => c.notNull())
    .addColumn('granted_by', 'integer', (c) => c.unsigned())
    .addColumn('granted_at', 'timestamp', (c) => c.notNull().defaultTo(now))
    // DATETIME, not TIMESTAMP: MySQL gives a second NOT NULL TIMESTAMP column an implicit default, and values are UTC.
    .addColumn('expires_at', 'datetime', (c) => c.notNull())
    .addColumn('revoked_by', 'integer', (c) => c.unsigned())
    .addColumn('revoked_at', 'datetime')
    .addForeignKeyConstraint('fk_sg_user', ['user_id'], 'users', ['id'], (c) => c.onDelete('restrict'))
    .addForeignKeyConstraint('fk_sg_granted_by', ['granted_by'], 'users', ['id'], (c) => c.onDelete('set null'))
    .addForeignKeyConstraint('fk_sg_revoked_by', ['revoked_by'], 'users', ['id'], (c) => c.onDelete('set null'))
    .execute();
  await db.schema.createIndex('idx_sg_user_expires').on('support_grants').columns(['user_id', 'expires_at']).execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  // Development only.
  await db.schema.dropTable('support_grants').ifExists().execute();
}
