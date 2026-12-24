CREATE TABLE IF NOT EXISTS plans(
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  price_inr INTEGER NOT NULL,
  max_users INTEGER NOT NULL,
  max_leads INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS super_admins(
  id BIGSERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS agencies(
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  plan_id BIGINT REFERENCES plans(id),
  status TEXT NOT NULL DEFAULT 'trial' CHECK(status IN ('trial','active','suspended','read_only')),
  trial_ends_at TIMESTAMPTZ,
  form_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS users(
  id BIGSERIAL PRIMARY KEY,
  agency_id BIGINT NOT NULL REFERENCES agencies(id),
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('master_admin','manager','agent')),
  active INTEGER NOT NULL DEFAULT 1,
  UNIQUE(agency_id,id)
);
CREATE TABLE IF NOT EXISTS leads(
  id BIGSERIAL PRIMARY KEY,
  agency_id BIGINT NOT NULL REFERENCES agencies(id),
  assigned_to BIGINT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT,
  source TEXT NOT NULL DEFAULT 'manual',
  status TEXT NOT NULL DEFAULT 'new' CHECK(status IN
    ('new','contacted','qualified','site_visit','negotiation','won','lost')),
  budget_max INTEGER,
  location TEXT,
  property_type TEXT,
  timeline_months INTEGER,
  score INTEGER NOT NULL DEFAULT 0,
  lost_reason TEXT,
  interest TEXT,
  opted_out INTEGER NOT NULL DEFAULT 0,
  consent_source TEXT,
  last_contact_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(agency_id,phone),
  UNIQUE(agency_id,id),
  FOREIGN KEY(agency_id,assigned_to) REFERENCES users(agency_id,id)
);
CREATE TABLE IF NOT EXISTS activities(
  id BIGSERIAL PRIMARY KEY,
  agency_id BIGINT NOT NULL,
  lead_id BIGINT NOT NULL,
  actor TEXT NOT NULL,
  type TEXT NOT NULL,
  body TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY(agency_id,lead_id) REFERENCES leads(agency_id,id)
);
CREATE TABLE IF NOT EXISTS followups(
  id BIGSERIAL PRIMARY KEY,
  agency_id BIGINT NOT NULL,
  lead_id BIGINT NOT NULL,
  due_at TIMESTAMPTZ NOT NULL,
  note TEXT,
  done_at TIMESTAMPTZ,
  FOREIGN KEY(agency_id,lead_id) REFERENCES leads(agency_id,id)
);
CREATE TABLE IF NOT EXISTS portal_links(
  token_hash TEXT PRIMARY KEY,
  agency_id BIGINT NOT NULL,
  lead_id BIGINT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  FOREIGN KEY(agency_id,lead_id) REFERENCES leads(agency_id,id)
);
CREATE TABLE IF NOT EXISTS site_visits(
  id BIGSERIAL PRIMARY KEY,
  agency_id BIGINT NOT NULL,
  lead_id BIGINT NOT NULL,
  visit_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'requested',
  FOREIGN KEY(agency_id,lead_id) REFERENCES leads(agency_id,id)
);
CREATE TABLE IF NOT EXISTS sessions(
  token_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  user_id BIGINT NOT NULL,
  csrf TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_logs(
  id BIGSERIAL PRIMARY KEY,
  actor TEXT NOT NULL,
  agency_id BIGINT,
  action TEXT NOT NULL,
  detail TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS schema_migrations(
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_leads ON leads(agency_id,assigned_to,status);
CREATE INDEX IF NOT EXISTS idx_fu ON followups(agency_id,due_at) WHERE done_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_users_agency_active ON users(agency_id,active);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_agencies_status_trial ON agencies(status,trial_ends_at);
CREATE INDEX IF NOT EXISTS idx_sessions_kind_user ON sessions(kind,user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_audit_agency ON audit_logs(agency_id,id);
