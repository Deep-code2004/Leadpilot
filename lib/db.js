const path = require('path');
const fs = require('fs');
const postgresConfig = require('./postgres-config');
const requestedDriver = (process.env.DB_DRIVER || '').trim().toLowerCase();
if (requestedDriver && !['sqlite', 'postgres'].includes(requestedDriver)) {
  throw new Error('DB_DRIVER must be either "sqlite" or "postgres".');
}
const postgres = requestedDriver === 'postgres' || (!requestedDriver && Boolean(process.env.DATABASE_URL));
if (postgres && !process.env.DATABASE_URL) throw new Error('DATABASE_URL is required when DB_DRIVER=postgres.');
const plans = [
  ['Solo', 499, 1, 500],
  ['Team', 1499, 5, 5000],
  ['Agency', 3999, 15, 50000]
];

let db;
let pool;

function preparePostgres(query, queryFn) {
  const statement = query.trim().replace(/;$/, '');
  const insertTable = /^INSERT\s+INTO\s+([a-z_]+)/i.exec(statement)?.[1]?.toLowerCase();
  const returnsId = insertTable && !['sessions', 'portal_links', 'password_resets'].includes(insertTable) && !/\bRETURNING\b/i.test(statement);
  let index = 0;
  const numberedSql = statement.replace(/\?/g, () => `$${++index}`);
  const executableSql = returnsId ? `${numberedSql} RETURNING id` : numberedSql;
  return {
    async get(...args) {
      return (await queryFn(executableSql, args)).rows[0];
    },
    async all(...args) {
      return (await queryFn(executableSql, args)).rows;
    },
    async run(...args) {
      const result = await queryFn(executableSql, args);
      return { changes: result.rowCount, lastInsertRowid: result.rows[0]?.id };
    }
  };
}

function asPostgresQuery(client) {
  return (sql, params = []) => {
    const values = params.map(value => typeof value === 'string' && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value)
      ? new Date(value.replace(' ', 'T') + 'Z')
      : value);
    return client.query(sql, values);
  };
}

if (postgres) {
  const { Pool } = require('pg');
  pool = new Pool({
    ...postgresConfig(process.env.DATABASE_URL),
    max: Math.max(1, Number.parseInt(process.env.DB_POOL_MAX || '10', 10))
  });
  db = {
    prepare(sql) {
      return preparePostgres(sql, asPostgresQuery(pool));
    },
    async transaction(callback) {
      const client = await pool.connect();
      const tx = {
        prepare(sql) {
          return preparePostgres(sql, asPostgresQuery(client));
        }
      };
      try {
        await client.query('BEGIN');
        const result = await callback(tx);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },
    async init() {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query("SELECT pg_advisory_xact_lock(hashtext('leadpilot_schema_migrations'))");
        await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations(
          version TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
        for (const version of ['001_initial', '002_rate_limits', '003_password_resets']) {
          const applied = await client.query('SELECT 1 FROM schema_migrations WHERE version=$1', [version]);
          if (!applied.rowCount) {
            await client.query(fs.readFileSync(path.join(__dirname, '..', 'migrations', `${version}.sql`), 'utf8'));
            await client.query('INSERT INTO schema_migrations(version) VALUES($1)', [version]);
          }
        }
        const count = await client.query('SELECT 1 FROM plans LIMIT 1');
        if (!count.rowCount) {
          for (const plan of plans) {
            await client.query('INSERT INTO plans(name,price_inr,max_users,max_leads) VALUES($1,$2,$3,$4)', plan);
          }
        }
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },
    async close() {
      await pool.end();
    },
    isPostgres: true
  };
} else {
  const Database = require('better-sqlite3');
  const file = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'leadpilot.db');
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.exec(`
  CREATE TABLE IF NOT EXISTS plans(
    id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, price_inr INTEGER NOT NULL,
    max_users INTEGER NOT NULL, max_leads INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1);
  CREATE TABLE IF NOT EXISTS super_admins(
    id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS agencies(
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, plan_id INTEGER REFERENCES plans(id),
    status TEXT NOT NULL DEFAULT 'trial' CHECK(status IN ('trial','active','suspended','read_only')),
    trial_ends_at TEXT, form_key TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL DEFAULT (datetime('now')));
  CREATE TABLE IF NOT EXISTS users(
    id INTEGER PRIMARY KEY, agency_id INTEGER NOT NULL REFERENCES agencies(id),
    name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('master_admin','manager','agent')),
    active INTEGER NOT NULL DEFAULT 1, UNIQUE(agency_id,id));
  CREATE TABLE IF NOT EXISTS leads(
    id INTEGER PRIMARY KEY, agency_id INTEGER NOT NULL REFERENCES agencies(id),
    assigned_to INTEGER, name TEXT NOT NULL, phone TEXT NOT NULL, email TEXT,
    source TEXT NOT NULL DEFAULT 'manual',
    status TEXT NOT NULL DEFAULT 'new' CHECK(status IN
      ('new','contacted','qualified','site_visit','negotiation','won','lost')),
    budget_max INTEGER, location TEXT, property_type TEXT, timeline_months INTEGER,
    score INTEGER NOT NULL DEFAULT 0, lost_reason TEXT,
    interest TEXT, opted_out INTEGER NOT NULL DEFAULT 0, consent_source TEXT,
    last_contact_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(agency_id,phone), UNIQUE(agency_id,id),
    FOREIGN KEY(agency_id,assigned_to) REFERENCES users(agency_id,id));
  CREATE TABLE IF NOT EXISTS activities(
    id INTEGER PRIMARY KEY, agency_id INTEGER NOT NULL, lead_id INTEGER NOT NULL,
    actor TEXT NOT NULL, type TEXT NOT NULL, body TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY(agency_id,lead_id) REFERENCES leads(agency_id,id));
  CREATE TABLE IF NOT EXISTS followups(
    id INTEGER PRIMARY KEY, agency_id INTEGER NOT NULL, lead_id INTEGER NOT NULL,
    due_at TEXT NOT NULL, note TEXT, done_at TEXT,
    FOREIGN KEY(agency_id,lead_id) REFERENCES leads(agency_id,id));
  CREATE TABLE IF NOT EXISTS portal_links(
    token_hash TEXT PRIMARY KEY, agency_id INTEGER NOT NULL, lead_id INTEGER NOT NULL,
    expires_at TEXT NOT NULL, revoked_at TEXT,
    FOREIGN KEY(agency_id,lead_id) REFERENCES leads(agency_id,id));
  CREATE TABLE IF NOT EXISTS site_visits(
    id INTEGER PRIMARY KEY, agency_id INTEGER NOT NULL, lead_id INTEGER NOT NULL,
    visit_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'requested',
    FOREIGN KEY(agency_id,lead_id) REFERENCES leads(agency_id,id));
  CREATE TABLE IF NOT EXISTS sessions(
    token_hash TEXT PRIMARY KEY, kind TEXT NOT NULL, user_id INTEGER NOT NULL,
    csrf TEXT NOT NULL, expires_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS audit_logs(
    id INTEGER PRIMARY KEY, actor TEXT NOT NULL, agency_id INTEGER, action TEXT NOT NULL,
    detail TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
  CREATE INDEX IF NOT EXISTS idx_leads ON leads(agency_id,assigned_to,status);
  CREATE INDEX IF NOT EXISTS idx_fu ON followups(agency_id,due_at) WHERE done_at IS NULL;
  CREATE INDEX IF NOT EXISTS idx_users_agency_active ON users(agency_id,active);
  CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
  CREATE INDEX IF NOT EXISTS idx_agencies_status_trial ON agencies(status,trial_ends_at);
  CREATE INDEX IF NOT EXISTS idx_sessions_kind_user ON sessions(kind,user_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);
  CREATE INDEX IF NOT EXISTS idx_audit_agency ON audit_logs(agency_id,id);
  CREATE TABLE IF NOT EXISTS rate_limits(
    key TEXT PRIMARY KEY, window_started_at TEXT NOT NULL, hits INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_rate_limits_window ON rate_limits(window_started_at);
  CREATE TABLE IF NOT EXISTS password_resets(
    token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL, used_at TEXT);
  CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id);
  CREATE INDEX IF NOT EXISTS idx_password_resets_expiry ON password_resets(expires_at);
  `);
  if (!db.prepare('SELECT 1 FROM plans').get()) {
    const insert = db.prepare('INSERT INTO plans(name,price_inr,max_users,max_leads) VALUES(?,?,?,?)');
    for (const plan of plans) insert.run(...plan);
  }
  db.init = async () => {};
  const closeSqlite = db.close.bind(db);
  db.close = closeSqlite;
  db.transaction = async callback => {
    const client = new Database(file);
    client.pragma('foreign_keys = ON');
    client.pragma('busy_timeout = 5000');
    client.exec('BEGIN');
    try {
      const result = await callback(client);
      client.exec('COMMIT');
      return result;
    } catch (error) {
      client.exec('ROLLBACK');
      throw error;
    } finally {
      client.close();
    }
  };
  db.isPostgres = false;
}

module.exports = db;
