const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const file = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'leadpilot.db');
fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
const db = new Database(file);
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
`);
if (!db.prepare('SELECT 1 FROM plans').get()) {
  const ins = db.prepare('INSERT INTO plans(name,price_inr,max_users,max_leads) VALUES(?,?,?,?)');
  ins.run('Solo', 499, 1, 500); ins.run('Team', 1499, 5, 5000); ins.run('Agency', 3999, 15, 50000);
}
module.exports = db;
