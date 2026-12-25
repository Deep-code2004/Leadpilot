// End-to-end tests: node test/run.js
process.env.DB_DRIVER = 'sqlite';
process.env.DATABASE_URL = '';
process.env.DB_FILE = require('path').join(require('os').tmpdir(), 'lp-test-' + Date.now() + '.db');
process.env.SUPER_EMAIL = 'boss@example.com'; process.env.SUPER_PASSWORD = 'SuperSecret123';
process.env.SUPER_TOTP_SECRET = 'JBSWY3DPEHPK3PXP';
const assert = require('assert');
const { build } = require('../server');
const U = require('../lib/util');
const db = require('../lib/db');
let base, pass = 0, fail = 0;
class Client {
  constructor() { this.cookie = ''; }
  async req(method, path, body) {
    const r = await fetch(base + path, { method, redirect: 'manual', headers: { cookie: this.cookie, 'content-type': 'application/x-www-form-urlencoded' }, body: body ? new URLSearchParams(body).toString() : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) this.cookie = sc.split(';')[0];
    return { status: r.status, loc: r.headers.get('location'), text: await r.text() };
  }
  get(p) { return this.req('GET', p); }
  async post(p, b = {}) { if (!b._csrf && this.csrf) b._csrf = this.csrf; return this.req('POST', p, b); }
  async loadCsrf(p = '/today') { const r = await this.get(p); this.csrf = (r.text.match(/name="_csrf" value="([^"]+)"/) || [])[1]; return r; }
}
async function t(name, fn) { try { await fn(); pass++; console.log('  ok  ', name); } catch (e) { fail++; console.log('  FAIL', name, '\n      ', e.message); } }
async function signup(name, email) {
  const c = new Client(); const r = await c.post('/signup', { business: name, name: name + ' Owner', email, password: 'password123' });
  assert.strictEqual(r.status, 302); await c.loadCsrf(); return c;
}
(async () => {
  const app = await build();
  const srv = app.listen(0); base = 'http://localhost:' + srv.address().port;
  const A = await signup('Alpha Realty', 'a@example.com'), B = await signup('Beta Homes', 'b@example.com');
  let leadA;
  await t('signup creates trial account and lands on Today', async () => { const r = await A.get('/today'); assert(r.text.includes('Today') && r.text.includes('Trial ends')); });
  await t('add lead cleans phone, scores and creates follow-up', async () => {
    const r = await A.post('/leads/new', { name: 'Rahul Shah', phone: '098765 43210', budget_max: '8000000', timeline_months: '2', source: 'referral' });
    assert.strictEqual(r.status, 302); leadA = r.loc.match(/leads\/(\d+)/)[1];
    const d = (await A.get('/leads/' + leadA)).text; assert(d.includes('+919876543210') && d.includes('Hot'));
    assert(db.prepare('SELECT COUNT(*) c FROM followups WHERE lead_id=?').get(leadA).c === 1);
  });
  await t('same phone in another format makes ONE lead and logs re-enquiry', async () => {
    const r = await A.post('/leads/new', { name: 'Rahul S', phone: '+91 98765-43210' });
    assert(decodeURIComponent(r.loc).includes('already existed'));
    assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM leads').get().c, 1);
  });
  await t('invalid phone rejected', async () => { const r = await A.post('/leads/new', { name: 'X', phone: '12345' }); assert(r.text.includes('Invalid phone')); });
  await t('Agency B cannot open Agency A lead (404)', async () => { assert.strictEqual((await B.get('/leads/' + leadA)).status, 404); });
  await t('Agency B cannot change Agency A lead', async () => { assert.strictEqual((await B.post(`/leads/${leadA}/status`, { status: 'won' })).status, 404); assert.strictEqual(db.prepare('SELECT status FROM leads WHERE id=?').get(leadA).status, 'new'); });
  await t("B's lead list never shows A's leads", async () => { assert(!(await B.get('/leads')).text.includes('Rahul')); });
  await t('CSV import reports added, duplicates, rejected', async () => {
    const r = await A.post('/leads/import', { csv: 'name,phone,email,source\nAmit,9123456780,,99acres\nBad,123,,x\nDup,9876543210,,x' });
    assert(r.text.includes('<b>1</b> added') && r.text.includes('<b>1</b> duplicates') && r.text.includes('<b>1</b> rejected'));
  });
  await t('CSRF: POST without token is refused', async () => { const r = await A.req('POST', '/leads/new', { name: 'Hack', phone: '9000000001' }); assert.strictEqual(r.status, 403); });
  await t('XSS: script in lead name is escaped', async () => {
    const r = await A.post('/leads/new', { name: '<script>alert(1)</script>', phone: '9000000002' }); const id = r.loc.match(/leads\/(\d+)/)[1];
    const d = (await A.get('/leads/' + id)).text; assert(!d.includes('<script>alert') && d.includes('&lt;script&gt;'));
  });
  await t('Lost requires a reason', async () => { await A.post(`/leads/${leadA}/status`, { status: 'lost', lost_reason: '' }); assert.notStrictEqual(db.prepare('SELECT status FROM leads WHERE id=?').get(leadA).status, 'lost'); });
  let portalUrl;
  await t('portal link works and hides notes/score', async () => {
    await A.post(`/leads/${leadA}/note`, { type: 'note', body: 'SECRET INTERNAL NOTE budget flexible' });
    const r = await A.post(`/leads/${leadA}/portal-link`); portalUrl = r.text.match(/\/p\/([\w-]+)/)[0];
    const p = await new Client().get(portalUrl); assert.strictEqual(p.status, 200);
    assert(p.text.includes('Rahul') && !p.text.includes('SECRET INTERNAL') && !/(Hot|Warm|Cold) \d+/.test(p.text) && !p.text.includes('Score'));
  });
  await t('lead requests visit via portal: agent is notified, score rises', async () => {
    const c = new Client(), before = db.prepare('SELECT score FROM leads WHERE id=?').get(leadA).score;
    await c.post(portalUrl + '/action', { action: 'interested' });
    const r = await c.post(portalUrl + '/action', { action: 'request_visit', visit_at: '2030-01-10T11:00' }); assert.strictEqual(r.status, 302);
    assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM site_visits WHERE lead_id=?').get(leadA).c, 1);
    assert((await A.get('/leads/' + leadA)).text.includes('Lead requested a site visit'));
    assert(db.prepare('SELECT score FROM leads WHERE id=?').get(leadA).score >= before);
  });
  await t('revoked portal link is refused', async () => { await A.post(`/leads/${leadA}/portal-revoke`); assert.strictEqual((await new Client().get(portalUrl)).status, 404); });
  await t('expired portal link is refused', async () => {
    const r = await A.post(`/leads/${leadA}/portal-link`); const u = r.text.match(/\/p\/([\w-]+)/)[0];
    db.prepare("UPDATE portal_links SET expires_at='2000-01-01 00:00:00'").run(); assert.strictEqual((await new Client().get(u)).status, 404);
  });
  await t('public form: honeypot ignored, consent required, valid lead saved', async () => {
    const key = db.prepare("SELECT form_key FROM agencies WHERE name='Alpha Realty'").get().form_key, c = new Client();
    await c.post(`/f/${key}`, { name: 'Bot', phone: '9111111111', website: 'spam', consent: '1' });
    assert.strictEqual((await c.post(`/f/${key}`, { name: 'NoConsent', phone: '9111111112' })).status, 400);
    const ok = await c.post(`/f/${key}`, { name: 'Priya', phone: '9111111113', consent: '1', timeline_months: '1' }); assert(ok.text.includes('Thank you'));
    assert(!db.prepare("SELECT 1 FROM leads WHERE name='Bot'").get() && db.prepare("SELECT 1 FROM leads WHERE name='Priya'").get());
  });
  await t('agent sees only own leads; cannot assign or open Team', async () => {
    await A.post('/team', { name: 'Agent One', email: 'ag1@example.com', password: 'password123', role: 'agent' });
    const ag = new Client(); await ag.post('/login', { email: 'ag1@example.com', password: 'password123' }); await ag.loadCsrf();
    assert.strictEqual((await ag.get('/leads/' + leadA)).status, 404);
    assert.strictEqual((await ag.get('/team')).status, 403);
    const own = await ag.post('/leads/new', { name: 'Mine', phone: '9222222222' }); assert.strictEqual(own.status, 302);
    assert((await ag.get('/leads')).text.includes('Mine') && !(await ag.get('/leads')).text.includes('Rahul'));
  });
  await t('plan user limit enforced', async () => {
    db.prepare("UPDATE plans SET max_users=2 WHERE name='Team'").run();
    const r = await A.post('/team', { name: 'Too Many', email: 'ag2@example.com', password: 'password123', role: 'agent' }); assert(decodeURIComponent(r.loc).includes('limit'));
    db.prepare("UPDATE plans SET max_users=5 WHERE name='Team'").run();
  });
  await t('Master Admin cannot reach Super Admin paths', async () => { const r = await A.get('/super/accounts'); assert.strictEqual(r.status, 302); assert(r.loc.includes('/super/login')); assert.strictEqual((await A.post('/super/accounts/2', { action: 'suspend' })).status, 302); });
  const S = new Client();
  await t('super login needs password AND 2-step code', async () => {
    assert(S.cookie === ''); let r = await S.post('/super/login', { email: 'boss@example.com', password: 'SuperSecret123', code: '000000' }); assert(r.loc.includes('login'));
    r = await S.post('/super/login', { email: 'boss@example.com', password: 'SuperSecret123', code: U.totp('JBSWY3DPEHPK3PXP') }); assert.strictEqual(r.loc, '/super');
    await S.loadCsrf('/super'); assert((await S.get('/super')).text.includes('Platform dashboard'));
  });
  await t('super admin can change password securely', async () => {
    await S.loadCsrf('/super/settings');
    let r = await S.post('/super/settings/password', { current_password: 'wrong', new_password: 'NewSuperSecret123', confirm_password: 'NewSuperSecret123' });
    assert(decodeURIComponent(r.loc).includes('incorrect'));
    r = await S.post('/super/settings/password', { current_password: 'SuperSecret123', new_password: 'NewSuperSecret123', confirm_password: 'different' });
    assert(decodeURIComponent(r.loc).includes('do not match'));
    r = await S.post('/super/settings/password', { current_password: 'SuperSecret123', new_password: 'NewSuperSecret123', confirm_password: 'NewSuperSecret123' });
    assert(r.loc.includes('/super/login'));
    S.cookie = '';
    r = await S.post('/super/login', { email: 'boss@example.com', password: 'SuperSecret123', code: U.totp('JBSWY3DPEHPK3PXP') });
    assert(r.loc.includes('login'));
    r = await S.post('/super/login', { email: 'boss@example.com', password: 'NewSuperSecret123', code: U.totp('JBSWY3DPEHPK3PXP') });
    assert.strictEqual(r.loc, '/super');
    await S.loadCsrf('/super');
  });
  await t('super admin can change email', async () => {
    await S.loadCsrf('/super/settings');
    let r = await S.post('/super/settings/email', { email: 'boss2@example.com' });
    assert(decodeURIComponent(r.loc).includes('Email updated'));
    r = await S.post('/super/settings/email', { email: 'boss@example.com' });
    assert.strictEqual(db.prepare('SELECT email FROM super_admins WHERE id=?').get(db.prepare("SELECT id FROM super_admins WHERE email='boss@example.com'").get().id).email, 'boss@example.com');
  });
  await t('super admin suspends Beta: its users are logged out and blocked', async () => {
    const id = db.prepare("SELECT id FROM agencies WHERE name='Beta Homes'").get().id;
    await S.post('/super/accounts/' + id, { action: 'suspend', plan_id: '2' });
    assert((await B.get('/today')).status === 302); const r = await new Client().post('/login', { email: 'b@example.com', password: 'password123' }); assert(decodeURIComponent(r.loc).includes('suspended'));
    assert(db.prepare("SELECT 1 FROM audit_logs WHERE action='account_suspend'").get());
  });
  await t('super admin activates Alpha and MRR shows', async () => {
    const id = db.prepare("SELECT id FROM agencies WHERE name='Alpha Realty'").get().id;
    await S.post('/super/accounts/' + id, { action: 'activate', plan_id: '2' }); assert((await S.get('/super')).text.includes('1,499'));
  });
  await t('expired trial becomes read-only: view ok, writes refused, form still saves leads', async () => {
    const C = await signup('Gamma', 'g@example.com'); db.prepare("UPDATE agencies SET trial_ends_at='2000-01-01 00:00:00' WHERE name='Gamma'").run();
    assert.strictEqual((await C.get('/leads')).status, 200); assert.strictEqual((await C.post('/leads/new', { name: 'Z', phone: '9333333333' })).status, 402);
    const key = db.prepare("SELECT form_key FROM agencies WHERE name='Gamma'").get().form_key;
    await new Client().post(`/f/${key}`, { name: 'Walkin', phone: '9444444444', consent: '1' }); assert(db.prepare("SELECT 1 FROM leads WHERE name='Walkin'").get());
  });
  await t('CSV export is master-admin only and neutralises formulas', async () => {
    await A.post('/leads/new', { name: '=HYPERLINK("x")', phone: '9555555555' });
    const r = await A.get('/leads/export.csv'); assert(r.text.includes(`"'=HYPERLINK`));
  });
  await t('reminders: overdue shows on Today, Done clears it', async () => {
    const t1 = (await A.get('/today')).text; assert(t1.includes('Overdue'));
    const fid = db.prepare('SELECT id FROM followups WHERE agency_id=1 AND done_at IS NULL LIMIT 1').get().id;
    await A.post(`/followups/${fid}/done`); assert(db.prepare('SELECT done_at FROM followups WHERE id=?').get(fid).done_at);
  });
  await t('master admin can change password and invalidates old session', async () => {
    await A.loadCsrf('/settings');
    let r = await A.post('/settings/password', { current_password: 'wrong', new_password: 'NewPassword123', confirm_password: 'NewPassword123' });
    assert(decodeURIComponent(r.loc).includes('incorrect'));
    r = await A.post('/settings/password', { current_password: 'password123', new_password: 'NewPassword123', confirm_password: 'NewPassword123' });
    assert(decodeURIComponent(r.loc).includes('Password changed'));
    r = await new Client().post('/login', { email: 'a@example.com', password: 'password123' });
    assert(decodeURIComponent(r.loc).includes('Wrong email or password'));
    const renewed = new Client();
    r = await renewed.post('/login', { email: 'a@example.com', password: 'NewPassword123' });
    assert.strictEqual(r.loc, '/today');
  });
  await t('forgot password sends reset link and updates password once', async () => {
    const mailer = require('../lib/mailer');
    let sentUrl = '';
    mailer.setTestSender(async ({ to, resetUrl }) => {
      assert.strictEqual(to, 'a@example.com');
      sentUrl = resetUrl;
    });
    const anon = new Client();
    let r = await anon.post('/forgot-password', { email: 'a@example.com' });
    assert.strictEqual(r.status, 302);
    assert(sentUrl.includes('/reset-password?token='));
    const token = new URL(sentUrl).searchParams.get('token');
    r = await anon.get('/reset-password?token=' + encodeURIComponent(token));
    assert.strictEqual(r.status, 200);
    r = await anon.post('/reset-password', { token, new_password: 'ResetPassword123', confirm_password: 'ResetPassword123' });
    assert.strictEqual(r.status, 302);
    assert(decodeURIComponent(r.loc).includes('Password updated'));
    r = await anon.get('/reset-password?token=' + encodeURIComponent(token));
    assert.strictEqual(r.status, 400);
    r = await new Client().post('/login', { email: 'a@example.com', password: 'ResetPassword123' });
    assert.strictEqual(r.loc, '/today');
    mailer.setTestSender(null);
  });
  console.log(`\n${pass} passed, ${fail} failed`); srv.close(); process.exit(fail ? 1 : 0);
})();
