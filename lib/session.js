const db = require('./db');
const { sha256, newToken, nowDb, toDb, esc } = require('./util');
const COOKIE = 'lp_sid';
function parseCookies(req) {
  const o = {}; (req.headers.cookie || '').split(';').forEach(p => { const i = p.indexOf('='); if (i > 0) o[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); });
  return o;
}
async function startSession(res, kind, userId) {
  const token = newToken(), csrf = newToken();
  const exp = toDb(new Date(Date.now() + (kind === 'super' ? 12 : 168) * 3600e3));
  await db.prepare('INSERT INTO sessions(token_hash,kind,user_id,csrf,expires_at) VALUES(?,?,?,?,?)').run(sha256(token), kind, userId, csrf, exp);
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${kind === 'super' ? 43200 : 604800}${secure}`);
}
async function endSession(req, res) {
  const t = parseCookies(req)[COOKIE];
  if (t) await db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha256(t));
  res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; Path=/; Max-Age=0`);
}
// Attach req.auth = {kind, user, agency, csrf} when a valid session exists
async function loadAuth(req, res, next) {
  req.auth = null;
  const t = parseCookies(req)[COOKIE];
  if (t) {
    const s = await db.prepare('SELECT * FROM sessions WHERE token_hash=? AND expires_at>?').get(sha256(t), nowDb());
    if (s && s.kind === 'member') {
      const user = await db.prepare('SELECT * FROM users WHERE id=? AND active=1').get(s.user_id);
      const agency = user && await db.prepare('SELECT a.*,p.name plan_name,p.max_users,p.max_leads FROM agencies a LEFT JOIN plans p ON p.id=a.plan_id WHERE a.id=?').get(user.agency_id);
      if (user && agency && agency.status !== 'suspended') req.auth = { kind: 'member', user, agency, csrf: s.csrf };
    } else if (s && s.kind === 'super') {
      const user = await db.prepare('SELECT * FROM super_admins WHERE id=?').get(s.user_id);
      if (user) req.auth = { kind: 'super', user, csrf: s.csrf };
    }
  }
  next();
}
function csrfCheck(req, res, next) {
  const open = /^\/(p|f)\//.test(req.path) || ['/login', '/signup', '/super/login', '/forgot-password', '/reset-password'].includes(req.path);
  if (req.method === 'POST' && !open && req.auth && (req.body?._csrf !== req.auth.csrf)) return res.status(403).send('Invalid form token. Go back, refresh and try again.');
  next();
}
const requireMember = (req, res, next) => req.auth?.kind === 'member' ? next() : res.redirect('/login');
const requireSuper = (req, res, next) => req.auth?.kind === 'super' ? next() : res.redirect('/super/login');
const requireRole = (...roles) => (req, res, next) => roles.includes(req.auth.user.role) ? next() : res.status(403).send('Not allowed for your role.');
function accountWritable(agency) {
  if (agency.status === 'active') return true;
  if (agency.status === 'trial') return new Date(agency.trial_ends_at) > new Date(nowDb().replace(' ', 'T') + 'Z');
  return false;
}
const requireWritable = (req, res, next) => accountWritable(req.auth.agency) ? next() : res.status(402).send('Your plan is not active (trial ended or payment due). You can still view and export data. Contact support to activate.');
module.exports = { startSession, endSession, loadAuth, csrfCheck, requireMember, requireSuper, requireRole, requireWritable, accountWritable };
