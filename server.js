require('dotenv').config({ path: '.env.local', quiet: true });
require('dotenv').config({ path: '.env', quiet: true });
const express = require('express');
const db = require('./lib/db');
const U = require('./lib/util');
const S = require('./lib/session');
async function ensureSuper() {
  if (await db.prepare('SELECT 1 FROM super_admins').get()) return;
  const email = (process.env.SUPER_EMAIL || 'admin@leadpilot.local').toLowerCase();
  const pw = process.env.SUPER_PASSWORD || U.newToken().slice(0, 14);
  await db.prepare('INSERT INTO super_admins(email,password_hash) VALUES(?,?)').run(email, U.hashPassword(pw));
  console.log(`\nSuper Admin created. Email: ${email}  Password: ${process.env.SUPER_PASSWORD ? '(from SUPER_PASSWORD)' : pw}\nSave it now: it will not be shown again.\n`);
}
async function build() {
  await db.init();
  await ensureSuper();
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', process.env.TRUST_PROXY ? 1 : false);
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'");
    next();
  });
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));
  app.use(S.loadAuth, S.csrfCheck);
  app.use(require('./routes/public'));
  app.use(require('./routes/super'));
  app.use(require('./routes/app'));
  app.use((req, res) => res.status(404).send('Not found'));
  app.use((err, req, res, next) => { console.error(err); res.status(500).send('Something went wrong.'); });
  setInterval(async () => {
    try {
      await db.prepare('DELETE FROM sessions WHERE expires_at<?').run(U.nowDb());
      await db.prepare('DELETE FROM rate_limits WHERE window_started_at<?').run(U.addDays(-1));
      await db.prepare('DELETE FROM password_resets WHERE expires_at<?').run(U.nowDb());
    }
    catch (error) { console.error('Session cleanup failed:', error); }
  }, 3600e3).unref();
  return app;
}
if (require.main === module) build().then(app => app.listen(process.env.PORT || 3000, () => console.log('LeadPilot running on http://localhost:' + (process.env.PORT || 3000)))).catch(error => {
  console.error('LeadPilot startup failed:', error);
  process.exitCode = 1;
});
module.exports = { build };
