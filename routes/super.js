const express = require('express');
const db = require('../lib/db');
const U = require('../lib/util');
const { html, raw } = U;
const { page, superNav, csrf } = require('../lib/ui');
const S = require('../lib/session');
const r = express.Router();
r.use('/super', (req, res, next) => (req.path === '/login' ? next() : S.requireSuper(req, res, next)));
const view = (req, res, t, body, msg) => res.send(page(t, body, { nav: superNav(req.auth), msg: msg ?? req.query.msg }));
const audit = (req, agencyId, action, detail) => db.prepare('INSERT INTO audit_logs(actor,agency_id,action,detail) VALUES(?,?,?,?)').run('super:' + req.auth.user.email, agencyId, action, detail || null);
r.get('/super', async (req, res) => {
  const q = s => db.prepare(s).get();
  const st = await db.prepare('SELECT status,COUNT(*) c FROM agencies GROUP BY status').all();
  const mrr = Number((await q("SELECT COALESCE(SUM(p.price_inr),0) v FROM agencies a JOIN plans p ON p.id=a.plan_id WHERE a.status='active'")).v);
  const leads = Number((await q('SELECT COUNT(*) v FROM leads')).v), users = Number((await q('SELECT COUNT(*) v FROM users')).v), week = Number((await db.prepare('SELECT COUNT(*) v FROM agencies WHERE created_at>?').get(U.addDays(-7))).v);
  const soon = await db.prepare("SELECT id,name,trial_ends_at FROM agencies WHERE status='trial' AND trial_ends_at<? ORDER BY trial_ends_at").all(U.addDays(3));
  view(req, res, 'Dashboard', html`<h1>Platform dashboard</h1><div class="grid"><div class="card"><div class="stat">Rs ${mrr.toLocaleString('en-IN')}</div>monthly recurring revenue</div>
<div class="card"><div class="stat">${week}</div>signups (7 days)</div><div class="card"><div class="stat">${leads}</div>leads stored</div><div class="card"><div class="stat">${users}</div>users</div></div>
<div class="card"><h2>Accounts by status</h2>${st.map(x => html`<p>${x.status}: <b>${x.c}</b></p>`)}</div>
<div class="card"><h2>Trials ending within 3 days</h2>${soon.length ? soon.map(x => html`<p>${x.name} - ${U.showIST(x.trial_ends_at)}</p>`) : html`<p class="muted">None.</p>`}</div>`);
});
r.get('/super/accounts', async (req, res) => {
  const rows = await db.prepare(`SELECT a.*,p.name plan,(SELECT email FROM users u WHERE u.agency_id=a.id AND u.role='master_admin' LIMIT 1) owner,
    (SELECT COUNT(*) FROM leads l WHERE l.agency_id=a.id) leads,(SELECT COUNT(*) FROM users u WHERE u.agency_id=a.id AND u.active=1) users FROM agencies a LEFT JOIN plans p ON p.id=a.plan_id ORDER BY a.id DESC`).all();
  const plans = await db.prepare('SELECT * FROM plans WHERE active=1').all();
  view(req, res, 'Accounts', html`<h1>Accounts</h1><div class="card scroll"><table><tr><th>Business</th><th>Owner</th><th>Plan</th><th>Status</th><th>Leads/Users</th><th>Action</th></tr>
${rows.map(a => html`<tr><td>${a.name}<br><span class="muted">${a.status === 'trial' ? 'trial ends ' + U.showIST(a.trial_ends_at) : ''}</span></td><td>${a.owner}</td><td>${a.plan || '-'}</td><td>${a.status}</td><td>${a.leads}/${a.users}</td>
<td><form method="post" action="/super/accounts/${a.id}" class="row">${csrf(req.auth)}<select name="plan_id">${plans.map(p => html`<option value="${p.id}" ${p.id === a.plan_id ? raw('selected') : ''}>${p.name}</option>`)}</select>
<select name="action"><option value="activate">Activate (paid)</option><option value="extend">Extend trial 14d</option><option value="read_only">Set read-only</option><option value="suspend">Suspend</option><option value="plan">Change plan only</option></select><button class="sm">Apply</button></form></td></tr>`)}</table></div>`);
});
r.post('/super/accounts/:id', async (req, res) => {
  const a = await db.prepare('SELECT * FROM agencies WHERE id=?').get(Number(req.params.id)); if (!a) return res.status(404).send('Not found');
  const plan = await db.prepare('SELECT id FROM plans WHERE id=?').get(Number(req.body.plan_id)), act = req.body.action;
  if (plan) await db.prepare('UPDATE agencies SET plan_id=? WHERE id=?').run(plan.id, a.id);
  if (act === 'activate') await db.prepare("UPDATE agencies SET status='active' WHERE id=?").run(a.id);
  else if (act === 'extend') await db.prepare("UPDATE agencies SET status='trial',trial_ends_at=? WHERE id=?").run(U.addDays(14), a.id);
  else if (act === 'read_only') await db.prepare("UPDATE agencies SET status='read_only' WHERE id=?").run(a.id);
  else if (act === 'suspend') { await db.prepare("UPDATE agencies SET status='suspended' WHERE id=?").run(a.id); await db.prepare("DELETE FROM sessions WHERE kind='member' AND user_id IN (SELECT id FROM users WHERE agency_id=?)").run(a.id); }
  else if (act !== 'plan') return res.status(400).send('Bad action');
  await audit(req, a.id, 'account_' + act, 'plan=' + (plan?.id ?? ''));
  res.redirect('/super/accounts?msg=' + encodeURIComponent('Updated ' + a.name));
});
r.get('/super/plans', async (req, res) => {
  const ps = await db.prepare('SELECT * FROM plans ORDER BY price_inr').all();
  const f = p => html`<form method="post" action="/super/plans" class="row">${csrf(req.auth)}<input type="hidden" name="id" value="${p?.id ?? ''}"><input name="name" placeholder="Name" value="${p?.name ?? ''}" required>
<input name="price_inr" type="number" min="0" placeholder="Price Rs/month" value="${p?.price_inr ?? ''}" required><input name="max_users" type="number" min="1" placeholder="Max users" value="${p?.max_users ?? ''}" required>
<input name="max_leads" type="number" min="1" placeholder="Max leads" value="${p?.max_leads ?? ''}" required><select name="active"><option value="1">Active</option><option value="0" ${p && !p.active ? raw('selected') : ''}>Hidden</option></select><button class="sm">${p ? 'Save' : 'Create plan'}</button></form>`;
  view(req, res, 'Plans', html`<h1>Plans</h1><div class="card">${ps.map(p => html`<div style="margin-bottom:10px">${f(p)}</div>`)}</div><div class="card"><h2>New plan</h2>${f(null)}</div>`);
});
r.post('/super/plans', async (req, res) => {
  const b = req.body, n = k => Math.max(0, parseInt(b[k], 10) || 0);
  if (!b.name?.trim() || !n('max_users') || !n('max_leads')) return res.redirect('/super/plans?msg=Check values.');
  try {
    if (b.id) await db.prepare('UPDATE plans SET name=?,price_inr=?,max_users=?,max_leads=?,active=? WHERE id=?').run(b.name.trim(), n('price_inr'), n('max_users'), n('max_leads'), b.active === '0' ? 0 : 1, Number(b.id));
    else await db.prepare('INSERT INTO plans(name,price_inr,max_users,max_leads,active) VALUES(?,?,?,?,?)').run(b.name.trim(), n('price_inr'), n('max_users'), n('max_leads'), b.active === '0' ? 0 : 1);
  } catch (error) {
    if (!['23505', 'SQLITE_CONSTRAINT_UNIQUE'].includes(error.code)) throw error;
    return res.redirect('/super/plans?msg=Plan name must be unique.');
  }
  await audit(req, null, 'plan_saved', b.name); res.redirect('/super/plans?msg=Saved.');
});
r.get('/super/settings', (req, res) => {
  view(req, res, 'Settings', html`<h1>Super Admin settings</h1><div class="card"><h2>Change password</h2>
<form method="post" action="/super/settings/password">
${csrf(req.auth)}
<label>Current password</label><input name="current_password" type="password" autocomplete="current-password" required>
<label>New password (8+ characters)</label><input name="new_password" type="password" minlength="8" autocomplete="new-password" required>
<label>Confirm new password</label><input name="confirm_password" type="password" minlength="8" autocomplete="new-password" required>
<p><button>Change password</button></p></form></div>
<div class="card"><h2>Account email</h2><form method="post" action="/super/settings/email">${csrf(req.auth)}
<label>Email</label><input name="email" type="email" maxlength="160" value="${req.auth.user.email}" required>
<p><button class="alt">Save email</button></p></form></div>`);
});
r.post('/super/settings/password', async (req, res) => {
  const current = String(req.body.current_password || '');
  const newPassword = String(req.body.new_password || '');
  const confirm = String(req.body.confirm_password || '');
  const fail = message => res.redirect('/super/settings?msg=' + encodeURIComponent(message));
  if (!U.checkPassword(current, req.auth.user.password_hash)) return fail('Current password is incorrect.');
  if (newPassword.length < 8) return fail('New password must be at least 8 characters.');
  if (newPassword !== confirm) return fail('New password and confirmation do not match.');
  if (newPassword === current) return fail('New password must be different from the current password.');

  await db.prepare('UPDATE super_admins SET password_hash=? WHERE id=?').run(U.hashPassword(newPassword), req.auth.user.id);
  await audit(req, null, 'super_password_changed', 'Password changed');
  await db.prepare('DELETE FROM sessions WHERE kind=?').run('super');
  await S.endSession(req, res);
  res.redirect('/super/login?msg=' + encodeURIComponent('Password changed. Log in with your new password.'));
});
r.post('/super/settings/email', async (req, res) => {
  const email = String(req.body.email || '').toLowerCase().trim();
  if (!/^\S+@\S+\.\S+$/.test(email) || email.length > 160) return res.redirect('/super/settings?msg=' + encodeURIComponent('Enter a valid email address.'));
  try {
    await db.prepare('UPDATE super_admins SET email=? WHERE id=?').run(email, req.auth.user.id);
  } catch (error) {
    if (!['23505', 'SQLITE_CONSTRAINT_UNIQUE'].includes(error.code)) throw error;
    return res.redirect('/super/settings?msg=' + encodeURIComponent('That email is already in use.'));
  }
  req.auth.user.email = email;
  await audit(req, null, 'super_email_changed', 'Email changed');
  res.redirect('/super/settings?msg=' + encodeURIComponent('Email updated.'));
});
r.get('/super/audit', async (req, res) => {
  const rows = await db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 150').all();
  view(req, res, 'Audit', html`<h1>Audit log</h1><div class="card scroll"><table><tr><th>When</th><th>Actor</th><th>Account</th><th>Action</th><th>Detail</th></tr>${rows.map(x => html`<tr><td>${U.showIST(x.created_at)}</td><td>${x.actor}</td><td>${x.agency_id ?? ''}</td><td>${x.action}</td><td>${x.detail || ''}</td></tr>`)}</table></div>`);
});
module.exports = r;
