require('dotenv').config({ path: '.env.local', quiet: true });
require('dotenv').config({ path: '.env', quiet: true });
const path = require('path');
const Database = require('better-sqlite3');
const { Pool } = require('pg');
const db = require('../lib/db');
const postgresConfig = require('../lib/postgres-config');

const tables = ['plans', 'super_admins', 'agencies', 'users', 'leads', 'activities', 'followups', 'portal_links', 'site_visits', 'sessions', 'audit_logs'];
const identityTables = ['plans', 'super_admins', 'agencies', 'users', 'leads', 'activities', 'followups', 'site_visits', 'audit_logs'];

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL to your Supabase PostgreSQL connection URI.');
  if (!db.isPostgres) throw new Error('Set DB_DRIVER=postgres before running the import command.');
  const sourceFile = process.env.SQLITE_SOURCE_FILE || path.join(__dirname, '..', 'data', 'leadpilot.db');
  const source = new Database(sourceFile, { readonly: true, fileMustExist: true });
  const target = new Pool(postgresConfig(process.env.DATABASE_URL));
  let client;
  let transactionOpen = false;
  try {
    await db.init();
    client = await target.connect();
    const defaultPlans = await client.query('SELECT id,name FROM plans ORDER BY id');
    const isDefaultPlans = defaultPlans.rows.length === 3 &&
      defaultPlans.rows.map(row => row.name).join(',') === 'Solo,Team,Agency';
    if (!isDefaultPlans) throw new Error('Target database already contains plan data; migration stopped without changing it.');
    for (const table of tables.filter(name => name !== 'plans')) {
      const count = await client.query(`SELECT COUNT(*)::int AS count FROM ${table}`);
      if (count.rows[0].count !== 0) throw new Error(`Target table "${table}" is not empty; migration stopped without changing it.`);
    }

    await client.query('BEGIN');
    transactionOpen = true;
    await client.query('DELETE FROM plans');
    for (const table of tables) {
      const rows = source.prepare(`SELECT * FROM ${table}`).all();
      if (!rows.length) continue;
      const columns = source.prepare(`PRAGMA table_info(${table})`).all().map(column => column.name);
      const columnSql = columns.map(column => `"${column}"`).join(',');
      const placeholders = columns.map((_, index) => `$${index + 1}`).join(',');
      const insert = `INSERT INTO ${table} (${columnSql}) VALUES (${placeholders})`;
      for (const row of rows) {
        await client.query(insert, columns.map(column => row[column]));
      }
    }
    for (const table of identityTables) {
      await client.query(`SELECT setval(pg_get_serial_sequence('${table}', 'id'), COALESCE(MAX(id), 1), MAX(id) IS NOT NULL) FROM ${table}`);
    }
    await client.query('COMMIT');
    transactionOpen = false;
    console.log(`Migrated data from ${sourceFile} to Supabase PostgreSQL.`);
  } catch (error) {
    if (transactionOpen && client) await client.query('ROLLBACK');
    throw error;
  } finally {
    if (client) client.release();
    source.close();
    await target.end();
    await db.close();
  }
}

main().catch(error => {
  if (['SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'].includes(error.code)) {
    console.error('Supabase TLS verification failed. Download the project CA certificate from Database Settings > SSL Configuration, set PGSSLROOTCERT to its local file path, and retry. No SQLite data was imported.');
  } else {
    console.error('SQLite to PostgreSQL migration failed:', error.message);
  }
  process.exitCode = 1;
});
