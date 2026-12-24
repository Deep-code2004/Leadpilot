# LeadPilot - multi-tenant lead management SaaS

Three roles: **Super Admin** (you) -> **Master Admin** (agent / agency / dealership, with optional Manager and Agent team members) -> **End User** (a lead, via private link).

## Run locally
    npm install
    SUPER_EMAIL=you@example.com SUPER_PASSWORD='a-long-password' npm start    # http://localhost:3000
    npm run seed      # optional demo business: demo@leadpilot.local / demo12345
    npm test          # end-to-end test suite

Super Admin login: http://localhost:3000/super/login . If you do not set SUPER_PASSWORD, a random one prints once on first start.
Use Super Admin > Settings to change the super-admin email or password. Master Admins can change their password from Settings.

## Supabase PostgreSQL
The Express app uses `pg` to connect directly to Supabase PostgreSQL; the Next.js `@supabase/ssr` helpers are not used. Copy `.env.example` to `.env.local`, then set `DATABASE_URL` to the server-side PostgreSQL connection URI from Supabase (use a pooler URI for multi-instance deployments). Keep that URI private; the publishable API key is not a database connection credential. If certificate verification fails, download your project's CA certificate from Supabase Database Settings > SSL Configuration and set `PGSSLROOTCERT` to its local path. Do not disable certificate verification.

The app applies versioned schema migrations at startup. To move the existing SQLite database:
1. Stop the app and make a SQLite backup with `npm run backup`.
2. Set `DATABASE_URL` in `.env.local` and set `SQLITE_SOURCE_FILE` if your SQLite file is not `data\leadpilot.db`.
3. Run `npm run migrate:sqlite-to-postgres`. The import refuses to run if the target contains data beyond the initial plan rows.
4. Start the app with `npm start`; it will use PostgreSQL when `DATABASE_URL` is set. Keep SQLite tests isolated with `npm test`.

Use Supabase's managed backups or point-in-time recovery for PostgreSQL. `npm run backup` is for SQLite only. The existing tenant checks remain in the Express server; every tenant-owned query must keep its agency scope when adding features.

## Go live checklist
1. Set SUPER_TOTP_SECRET (base32) and add it to Google Authenticator; this makes the 2-step code compulsory for you.
2. Set BASE_URL, TRUST_PROXY=1, NODE_ENV=production; serve behind HTTPS (Caddy or nginx).
3. Configure Supabase backups/point-in-time recovery and verify a restore before production.
4. Add a privacy policy and terms page; get a lawyer to review DPDP duties before scaling.

## How a customer is onboarded
Signup (14-day trial on the Team plan) -> they share their enquiry form link -> leads arrive scored -> Today screen -> portal links to leads.
When they pay (UPI), open Super Admin > Accounts and choose Activate.

## Structure
    server.js  lib/(db, session, leads, scoring, util, ui)  routes/(public, app, super)  test/run.js  seed.js  backup.js

## Not built yet (next steps)
Razorpay billing, Meta Lead Ads, WhatsApp Cloud API, property catalogue, support (impersonation) mode, email/push reminders, password reset, migration to PostgreSQL.
