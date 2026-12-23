# LeadPilot - multi-tenant lead management SaaS

Three roles: **Super Admin** (you) -> **Master Admin** (agent / agency / dealership, with optional Manager and Agent team members) -> **End User** (a lead, via private link).

## Run locally
    npm install
    SUPER_EMAIL=you@example.com SUPER_PASSWORD='a-long-password' npm start    # http://localhost:3000
    npm run seed      # optional demo business: demo@leadpilot.local / demo12345
    npm test          # end-to-end test suite

Super Admin login: http://localhost:3000/super/login . If you do not set SUPER_PASSWORD, a random one prints once on first start.
Use Super Admin > Settings to change the super-admin email or password. Master Admins can change their password from Settings.

## Go live checklist
1. Set SUPER_TOTP_SECRET (base32) and add it to Google Authenticator; this makes the 2-step code compulsory for you.
2. Set BASE_URL, TRUST_PROXY=1, NODE_ENV=production; serve behind HTTPS (Caddy or nginx).
3. Mount a persistent volume for DB_FILE; run `npm run backup` daily from cron and copy backups off the server.
4. Add a privacy policy and terms page; get a lawyer to review DPDP duties before scaling.

## How a customer is onboarded
Signup (14-day trial on the Team plan) -> they share their enquiry form link -> leads arrive scored -> Today screen -> portal links to leads.
When they pay (UPI), open Super Admin > Accounts and choose Activate.

## Structure
    server.js  lib/(db, session, leads, scoring, util, ui)  routes/(public, app, super)  test/run.js  seed.js  backup.js

## Not built yet (next steps)
Razorpay billing, Meta Lead Ads, WhatsApp Cloud API, property catalogue, support (impersonation) mode, email/push reminders, password reset, migration to PostgreSQL.
