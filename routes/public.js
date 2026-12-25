const express = require('express');
const db = require('../lib/db');
const U = require('../lib/util');
const { html, esc } = U;
const { page, csrf } = require('../lib/ui');
const S = require('../lib/session');
const L = require('../lib/leads');
const mailer = require('../lib/mailer');
const rateLimit = require('../lib/rate-limit');
const r = express.Router();
const ip = req => req.ip || 'x';

r.get('/', (req, res) => {
  if (req.auth?.kind === 'member') return res.redirect('/today');
  res.send(page('Welcome', html`<div class="card"><h1>Never lose a potential customer again.</h1>
<p>LeadPilot helps real estate agents, agencies and dealerships capture every lead, follow up on time and close more.</p>
<p><a class="btn" href="/signup">Start 14-day free trial</a> <a class="btn alt" href="/login">Log in</a></p></div>`));
});

// ---------- signup (creates a Master Admin account on a trial) ----------
r.get('/signup', (req, res) => res.send(page('Sign up', html`<div class="card"><h1>Start your free trial</h1><form method="post">
<label>Business name</label><input name="business" required maxlength="100">
<label>Your name</label><input name="name" required maxlength="100">
<label>Email</label><input name="email" type="email" required maxlength="160">
<label>Password (8+ characters)</label><input name="password" type="password" minlength="8" required>
<p class="muted">By signing up you agree to our terms and privacy policy.</p><button>Create account</button></form></div>`)));
r.post('/signup', async (req, res) => {
  const fail = m => res.status(400).send(page('Sign up', html`<div class="card"><p>${m}</p><a href="/signup">Back</a></div>`));
  if (await rateLimit.limited('signup' + ip(req), 5, 3600e3)) return res.status(429).send('Too many attempts. Try later.');
  const { business, name, email, password } = req.body;
  if (!business?.trim() || !name?.trim() || !/^\S+@\S+\.\S+$/.test(email || '') || (password || '').length < 8) return fail('Please fill all fields correctly (password 8+ characters).');
  if (await db.prepare('SELECT 1 FROM users WHERE email=?').get(email.toLowerCase())) return fail('This email is already registered.');
  const plan = await db.prepare("SELECT id FROM plans WHERE name='Team'").get() || await db.prepare('SELECT id FROM plans ORDER BY id LIMIT 1').get();
  const uid = await db.transaction(async tx => {
    const a = await tx.prepare("INSERT INTO agencies(name,plan_id,status,trial_ends_at,form_key) VALUES(?,?, 'trial', ?, ?)").run(business.trim(), plan?.id, U.addDays(14), U.newToken().slice(0, 22));
    const u = await tx.prepare("INSERT INTO users(agency_id,name,email,password_hash,role) VALUES(?,?,?,?,'master_admin')").run(a.lastInsertRowid, name.trim(), email.toLowerCase().trim(), U.hashPassword(password));
    await tx.prepare('INSERT INTO audit_logs(actor,agency_id,action) VALUES(?,?,?)').run('system', a.lastInsertRowid, 'signup');
    return u.lastInsertRowid;
  });
  await S.startSession(res, 'member', Number(uid)); res.redirect('/today');
});

// ---------- login / logout ----------
r.get('/login', (req, res) => res.send(page('Log in', html`<div class="card"><h1>Log in</h1><form method="post">
<label>Email</label><input name="email" type="email" required><label>Password</label><input name="password" type="password" required>
<p><button>Log in</button> <a href="/forgot-password">Forgot password?</a> &middot; <a href="/signup">Create account</a></p></form></div>`, { msg: req.query.msg, err: req.query.err !== '0' })));
r.post('/login', async (req, res) => {
  const email = String(req.body.email || '').toLowerCase().trim();
  if (await rateLimit.limited('login' + ip(req) + email, 10, 900e3)) return res.status(429).send('Too many attempts. Wait 15 minutes.');
  const u = await db.prepare('SELECT * FROM users WHERE email=? AND active=1').get(email);
  if (!u || !U.checkPassword(req.body.password || '', u.password_hash)) return res.redirect('/login?msg=' + encodeURIComponent('Wrong email or password'));
  const a = await db.prepare('SELECT status FROM agencies WHERE id=?').get(u.agency_id);
  if (a.status === 'suspended') return res.redirect('/login?msg=' + encodeURIComponent('This account is suspended. Contact support.'));
  await S.startSession(res, 'member', u.id); res.redirect('/today');
});
r.post('/logout', async (req, res) => { await S.endSession(req, res); res.redirect('/'); });

// ---------- forgot / reset password ----------
function resetBaseUrl(req) {
  const configured = (process.env.BASE_URL || '').trim().replace(/\/+$/, '');
  if (configured && !configured.includes('yourdomain.com')) return configured;
  return `${req.protocol}://${req.get('host')}`;
}
r.get('/forgot-password', (req, res) => res.send(page('Forgot password', html`<div class="card"><h1>Reset your password</h1>
<p class="muted">Enter your registered email address and we will send a password reset link to your Gmail.</p>
<form method="post">
<label>Email</label><input name="email" type="email" required maxlength="160">
<p><button>Send reset link</button> <a href="/login">Back to log in</a></p>
</form></div>`, { msg: req.query.msg, err: req.query.err === '1' })));
r.post('/forgot-password', async (req, res) => {
  const email = String(req.body.email || '').toLowerCase().trim();
  if (await rateLimit.limited('forgot' + ip(req), 5, 900e3) || await rateLimit.limited('forgot:' + email, 3, 900e3)) {
    return res.status(429).send('Too many attempts. Wait 15 minutes.');
  }
  if (!/^\S+@\S+\.\S+$/.test(email)) {
    return res.redirect('/forgot-password?err=1&msg=' + encodeURIComponent('Please enter a valid email address.'));
  }
  const u = await db.prepare('SELECT id, name, email FROM users WHERE email=? AND active=1').get(email);
  if (u) {
    const token = U.newToken();
    const expiresAt = U.toDb(new Date(Date.now() + 30 * 60 * 1000));
    await db.prepare('DELETE FROM password_resets WHERE user_id=?').run(u.id);
    await db.prepare('INSERT INTO password_resets(token_hash,user_id,expires_at) VALUES(?,?,?)').run(U.sha256(token), u.id, expiresAt);
    const resetUrl = `${resetBaseUrl(req)}/reset-password?token=${encodeURIComponent(token)}`;
    try {
      await mailer.sendPasswordResetEmail({ to: u.email, name: u.name, resetUrl });
    } catch (error) {
      console.error('Password reset email failed:', error);
      return res.redirect('/forgot-password?err=1&msg=' + encodeURIComponent('Could not send reset email. Check Gmail SMTP settings in .env.'));
    }
  }
  res.redirect('/forgot-password?msg=' + encodeURIComponent('If that email is registered, a password reset link has been sent to your Gmail.'));
});
r.get('/reset-password', async (req, res) => {
  const token = String(req.query.token || '').trim();
  const row = token && await db.prepare('SELECT token_hash FROM password_resets WHERE token_hash=? AND used_at IS NULL AND expires_at>?').get(U.sha256(token), U.nowDb());
  if (!row) {
    return res.status(400).send(page('Reset link invalid', html`<div class="card"><h1>Reset link invalid or expired</h1><p>Please request a new password reset link.</p><p><a class="btn" href="/forgot-password">Request new link</a></p></div>`));
  }
  res.send(page('Set new password', html`<div class="card"><h1>Set a new password</h1>
<form method="post">
<input type="hidden" name="token" value="${token}">
<label>New password (8+ characters)</label><input name="new_password" type="password" minlength="8" required>
<label>Confirm new password</label><input name="confirm_password" type="password" minlength="8" required>
<p><button>Update password</button></p>
</form></div>`, { msg: req.query.msg, err: true }));
});
r.post('/reset-password', async (req, res) => {
  const token = String(req.body.token || '').trim();
  const newPassword = String(req.body.new_password || '');
  const confirmPassword = String(req.body.confirm_password || '');
  const row = token && await db.prepare('SELECT token_hash, user_id FROM password_resets WHERE token_hash=? AND used_at IS NULL AND expires_at>?').get(U.sha256(token), U.nowDb());
  if (!row) {
    return res.status(400).send(page('Reset link invalid', html`<div class="card"><h1>Reset link invalid or expired</h1><p>Please request a new password reset link.</p><p><a class="btn" href="/forgot-password">Request new link</a></p></div>`));
  }
  if (newPassword.length < 8) {
    return res.redirect('/reset-password?token=' + encodeURIComponent(token) + '&msg=' + encodeURIComponent('Password must be at least 8 characters.'));
  }
  if (newPassword !== confirmPassword) {
    return res.redirect('/reset-password?token=' + encodeURIComponent(token) + '&msg=' + encodeURIComponent('Passwords do not match.'));
  }
  await db.transaction(async tx => {
    await tx.prepare('UPDATE users SET password_hash=? WHERE id=?').run(U.hashPassword(newPassword), row.user_id);
    await tx.prepare('UPDATE password_resets SET used_at=? WHERE token_hash=?').run(U.nowDb(), row.token_hash);
    await tx.prepare("DELETE FROM sessions WHERE kind='member' AND user_id=?").run(row.user_id);
  });
  res.redirect('/login?err=0&msg=' + encodeURIComponent('Password updated. Please log in with your new password.'));
});

// ---------- super admin login (password + optional authenticator code) ----------
r.get('/super/login', (req, res) => res.send(page('Super Admin', html`<div class="card"><h1>Super Admin</h1><form method="post">
<label>Email</label><input name="email" type="email" required><label>Password</label><input name="password" type="password" required>
${process.env.SUPER_TOTP_SECRET ? html`<label>2-step code</label><input name="code" inputmode="numeric" autocomplete="one-time-code">` : ''}
<p><button>Log in</button></p></form></div>`, { msg: req.query.msg, err: true })));
r.post('/super/login', async (req, res) => {
  const email = String(req.body.email || '').toLowerCase().trim();
  if (await rateLimit.limited('super' + ip(req), 5, 900e3)) return res.status(429).send('Too many attempts. Wait 15 minutes.');
  const u = await db.prepare('SELECT * FROM super_admins WHERE email=?').get(email);
  const bad = () => res.redirect('/super/login?msg=' + encodeURIComponent('Login failed'));
  if (!u || !U.checkPassword(req.body.password || '', u.password_hash)) return bad();
  if (process.env.SUPER_TOTP_SECRET && !U.verifyTotp(process.env.SUPER_TOTP_SECRET, req.body.code || '')) return bad();
  await S.startSession(res, 'super', u.id);
  await db.prepare('INSERT INTO audit_logs(actor,action) VALUES(?,?)').run('super:' + u.email, 'login');
  res.redirect('/super');
});

// ---------- public enquiry form (per agency) ----------
async function formAgency(key) {
  return db.prepare('SELECT a.*,p.max_leads FROM agencies a LEFT JOIN plans p ON p.id=a.plan_id WHERE a.form_key=? AND a.status!=?').get(key, 'suspended');
}
r.get('/f/:key', async (req, res) => {
  const a = await formAgency(req.params.key); if (!a) return res.status(404).send('Form not found');
  res.send(page('Enquiry - ' + a.name, html`<div class="card"><h1>${a.name}</h1><p>Tell us what you are looking for and we will call you back.</p><form method="post">
<label>Your name</label><input name="name" required maxlength="100"><label>Phone</label><input name="phone" inputmode="tel" required>
<label>Email (optional)</label><input name="email" type="email"><label>Looking for / location</label><input name="location" maxlength="120">
<div class="row"><div><label>Budget (Rs, optional)</label><input name="budget_max" inputmode="numeric"></div>
<div><label>Buying within (months)</label><select name="timeline_months"><option value="">Not sure</option><option value="1">1</option><option value="3">3</option><option value="6">6</option><option value="12">12</option></select></div></div>
<label>Message</label><textarea name="message" rows="3" maxlength="500"></textarea>
<div style="position:absolute;left:-9999px"><input name="website" tabindex="-1" autocomplete="off"></div>
<label style="font-weight:400"><input type="checkbox" name="consent" value="1" style="width:auto" required> I agree that ${a.name} may contact me about my enquiry and store my details.</label>
<p><button>Send enquiry</button></p></form></div>`));
});
r.post('/f/:key', async (req, res) => {
  const a = await formAgency(req.params.key); if (!a) return res.status(404).send('Form not found');
  if (await rateLimit.limited('form' + ip(req), 10, 3600e3)) return res.status(429).send('Too many enquiries from your network. Try later.');
  const thanks = () => res.send(page('Thank you', html`<div class="card"><h1>Thank you!</h1><p>${a.name} will contact you soon.</p></div>`));
  if (req.body.website) return thanks();               // honeypot: pretend success
  if (!req.body.consent) return res.status(400).send('Consent is required.');
  const out = await L.createLead(a, { ...req.body, source: 'website', consent_source: 'web form ' + U.nowDb() }, 'form');
  if (out.error) return res.status(400).send(page('Check details', html`<div class="card"><p>${out.error}</p><a href="javascript:history.back()">Go back</a></div>`));
  thanks();
});

// ---------- End User portal (private link) ----------
async function portal(token) {
  const pl = await db.prepare('SELECT * FROM portal_links WHERE token_hash=? AND revoked_at IS NULL AND expires_at>?').get(U.sha256(token), U.nowDb());
  if (!pl) return null;
  const lead = await db.prepare('SELECT * FROM leads WHERE agency_id=? AND id=?').get(pl.agency_id, pl.lead_id);
  const agency = await db.prepare('SELECT * FROM agencies WHERE id=?').get(pl.agency_id);
  if (!lead || agency.status === 'suspended') return null;
  const agent = lead.assigned_to && await db.prepare('SELECT name FROM users WHERE agency_id=? AND id=?').get(lead.agency_id, lead.assigned_to);
  const visits = await db.prepare("SELECT visit_at,status FROM site_visits WHERE agency_id=? AND lead_id=? ORDER BY visit_at DESC LIMIT 5").all(lead.agency_id, lead.id);
  return { pl, lead, agency, agent, visits };
}
r.use('/p/:token', (req, res, next) => { res.setHeader('Referrer-Policy', 'no-referrer'); res.setHeader('Cache-Control', 'no-store'); next(); });
r.get('/p/:token', async (req, res) => {
  const p = await portal(req.params.token);
  if (!p) return res.status(404).send(page('Link expired', html`<div class="card"><h1>This link is not valid</h1><p>It may have expired. Please ask your contact for a new link.</p></div>`));
  const { lead, agency, agent, visits } = p;
  // Only fields the lead may see. Never score, notes, or timeline.
  res.send(page(agency.name, html`<div class="card"><h1>${agency.name}</h1><p>Hello ${lead.name.split(' ')[0]}, here is your enquiry.</p>
<p><b>Your contact:</b> ${agent ? agent.name : 'We will assign someone shortly'}</p>
<p><b>Looking for:</b> ${lead.location || '-'} ${lead.budget_max ? ' | Budget up to Rs ' + lead.budget_max.toLocaleString('en-IN') : ''}</p>
<p><b>Your interest:</b> ${lead.interest === 'interested' ? 'Interested' : lead.interest === 'not_interested' ? 'Not interested' : 'Not set'}</p>
${visits.length ? html`<h2>Site visits</h2><ul>${visits.map(v => html`<li>${U.showIST(v.visit_at)} (${v.status})</li>`)}</ul>` : ''}</div>
${lead.opted_out ? html`<div class="card"><p>You have asked us to stop messages. Thank you.</p></div>` : html`
<div class="card"><h2>What would you like to do?</h2>
<form method="post" action="/p/${req.params.token}/action" class="inline"><input type="hidden" name="action" value="interested"><button class="green">I am interested</button></form>
<form method="post" action="/p/${req.params.token}/action" class="inline"><input type="hidden" name="action" value="not_interested"><button class="alt">Not interested</button></form>
<h2 style="margin-top:16px">Request a site visit</h2>
<form method="post" action="/p/${req.params.token}/action"><input type="hidden" name="action" value="request_visit">
<label>Preferred date and time (India time)</label><input type="datetime-local" name="visit_at" required><p><button>Request visit</button></p></form></div>
<div class="card"><h2>Your data</h2><p class="muted">You can stop messages or ask us to delete your details at any time.</p>
<form method="post" action="/p/${req.params.token}/action" class="inline"><input type="hidden" name="action" value="stop_messages"><button class="alt sm">Stop messages</button></form>
<form method="post" action="/p/${req.params.token}/action" class="inline"><input type="hidden" name="action" value="delete_request"><button class="red sm">Delete my data</button></form></div>`}`, { msg: req.query.msg }));
});
r.post('/p/:token/action', async (req, res) => {
  if (await rateLimit.limited('portal' + req.params.token.slice(0, 12), 30, 3600e3)) return res.status(429).send('Too many requests.');
  const p = await portal(req.params.token); if (!p) return res.status(404).send('Link not valid');
  const { lead } = p, A = lead.agency_id, a = req.body.action, back = m => res.redirect(`/p/${req.params.token}?msg=` + encodeURIComponent(m));
  if (a === 'interested' || a === 'not_interested') {
    await db.prepare('UPDATE leads SET interest=? WHERE agency_id=? AND id=?').run(a, A, lead.id);
    await L.addActivity(A, lead.id, 'lead', 'portal', a === 'interested' ? 'Lead marked: interested' : 'Lead marked: not interested');
    if (a === 'interested') await L.addFollowup(A, lead.id, U.nowDb(), 'Lead is interested - reach out');
  } else if (a === 'request_visit') {
    const at = U.fromLocalIST(req.body.visit_at);
    if (!at || at < U.nowDb()) return back('Please choose a future date and time.');
    await db.prepare('INSERT INTO site_visits(agency_id,lead_id,visit_at) VALUES(?,?,?)').run(A, lead.id, at);
    await L.addActivity(A, lead.id, 'lead', 'portal', 'Lead requested a site visit on ' + U.showIST(at));
    await L.addFollowup(A, lead.id, U.nowDb(), 'Site visit requested - confirm with lead');
  } else if (a === 'stop_messages') {
    await db.prepare('UPDATE leads SET opted_out=1 WHERE agency_id=? AND id=?').run(A, lead.id);
    await L.addActivity(A, lead.id, 'lead', 'portal', 'Lead asked to stop messages');
  } else if (a === 'delete_request') {
    await db.prepare('UPDATE leads SET opted_out=1 WHERE agency_id=? AND id=?').run(A, lead.id);
    await L.addActivity(A, lead.id, 'lead', 'portal', 'DATA DELETION REQUESTED by lead - review and delete');
    await L.addFollowup(A, lead.id, U.nowDb(), 'Lead requested data deletion');
  } else return back('Unknown action');
  await L.rescore(A, lead.id);
  back('Done. Thank you!');
});
module.exports = r;
