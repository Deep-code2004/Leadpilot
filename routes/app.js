const express = require('express');
const db = require('../lib/db');
const U = require('../lib/util');
const { html, raw, esc } = U;
const { page, memberNav, csrf, badge } = require('../lib/ui');
const S = require('../lib/session');
const L = require('../lib/leads');
const { scoreLead } = require('../lib/scoring');
const r = express.Router();
const STATUSES = ['new', 'contacted', 'qualified', 'site_visit', 'negotiation', 'won', 'lost'];
const label = s => s.replace('_', ' ').replace(/^./, c => c.toUpperCase());
const label2 = sc => (sc >= 60 ? 'Hot' : sc >= 30 ? 'Warm' : 'Cold');
r.use(S.requireMember);
const view = (req, res, title, body, o = {}) => res.send(page(title, body, { nav: memberNav(req.auth), msg: o.msg ?? req.query.msg, err: o.err }));
const A = req => req.auth.agency.id, me = req => req.auth.user;
const isAgent = req => me(req).role === 'agent';
// Tenant isolation lives here: agency always comes from the session; agents only see their own leads.
function leadScope(req) { return isAgent(req) ? { sql: 'l.agency_id=? AND l.assigned_to=?', args: [A(req), me(req).id] } : { sql: 'l.agency_id=?', args: [A(req)] }; }
async function getLead(req, id) {
  const s = leadScope(req);
  return db.prepare(`SELECT l.* FROM leads l WHERE ${s.sql} AND l.id=?`).get(...s.args, Number(id));
}
const base = req => process.env.BASE_URL || `${req.protocol}://${req.get('host')}`;
const banner = req => {
  const a = req.auth.agency;
  if (a.status === 'trial') return S.accountWritable(a) ? `Trial ends ${U.showIST(a.trial_ends_at)}` : 'Trial ended: read-only. Contact support to activate.';
  if (a.status === 'read_only') return 'Account is read-only. Contact support to activate.';
  return null;
};

// ---------- Today ----------
r.get('/today', async (req, res) => {
  const s = leadScope(req), now = U.nowDb();
  const istNow = new Date(Date.now() + 5.5 * 3600e3), eod = new Date(Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate() + 1) - 5.5 * 3600e3);
  const q = `SELECT f.id fid,f.due_at,f.note,l.id,l.name,l.phone,l.score,l.status FROM followups f JOIN leads l ON l.agency_id=f.agency_id AND l.id=f.lead_id
    WHERE f.done_at IS NULL AND ${s.sql} AND l.status NOT IN ('won','lost') `;
  const overdue = await db.prepare(q + 'AND f.due_at<=? ORDER BY f.due_at LIMIT 200').all(...s.args, now);
  const today = await db.prepare(q + 'AND f.due_at>? AND f.due_at<? ORDER BY f.due_at').all(...s.args, now, U.toDb(eod));
  const fresh = await db.prepare(`SELECT l.id,l.name,l.phone,l.score FROM leads l WHERE ${s.sql} AND l.status='new' AND NOT EXISTS (SELECT 1 FROM followups f WHERE f.agency_id=l.agency_id AND f.lead_id=l.id AND f.done_at IS NULL) LIMIT 50`).all(...s.args);
  const row = x => html`<tr><td><a href="/leads/${x.id}"><b>${x.name}</b></a><br><span class="muted">${x.note || ''}</span></td><td>${badge(label2(x.score), x.score)}</td><td>${U.showIST(x.due_at)}</td>
<td><a class="btn sm green" href="tel:${x.phone}">Call</a> <a class="btn sm alt" target="_blank" rel="noopener" href="https://wa.me/${x.phone.replace('+', '')}">WhatsApp</a>
<form method="post" action="/followups/${x.fid}/done" class="inline">${csrf(req.auth)}<button class="sm alt">Done</button></form></td></tr>`;
  const tbl = (t, rows, empty) => html`<div class="card"><h2>${t} (${rows.length})</h2>${rows.length ? html`<div class="scroll"><table><tr><th>Lead</th><th>Score</th><th>Due</th><th></th></tr>${rows.map(row)}</table></div>` : html`<p class="muted">${empty}</p>`}</div>`;
  const b = banner(req);
  view(req, res, 'Today', html`<h1>Today</h1>${b ? html`<div class="msg">${b}</div>` : ''}${tbl('Overdue', overdue, 'Nothing overdue. Great!')}${tbl('Due today', today, 'No more follow-ups today.')}
<div class="card"><h2>New leads with no follow-up (${fresh.length})</h2>${fresh.length ? fresh.map(x => html`<p><a href="/leads/${x.id}">${x.name}</a> ${x.phone}</p>`) : html`<p class="muted">None.</p>`}</div>`);
});
r.post('/followups/:id/done', S.requireWritable, async (req, res) => {
  const f = await db.prepare('SELECT * FROM followups WHERE agency_id=? AND id=?').get(A(req), Number(req.params.id));
  if (!f || !await getLead(req, f.lead_id)) return res.status(404).send('Not found');
  await db.prepare('UPDATE followups SET done_at=? WHERE id=?').run(U.nowDb(), f.id);
  res.redirect(req.get('referer')?.includes('/leads/') ? '/leads/' + f.lead_id : '/today');
});

// ---------- Leads list ----------
r.get('/leads', async (req, res) => {
  const s = leadScope(req); const args = [...s.args]; let w = s.sql;
  const st = STATUSES.includes(req.query.status) ? req.query.status : null, qq = String(req.query.q || '').trim().slice(0, 60);
  if (st) { w += ' AND l.status=?'; args.push(st); }
  if (qq) { w += ' AND (l.name LIKE ? OR l.phone LIKE ?)'; args.push('%' + qq + '%', '%' + qq + '%'); }
  const rows = await db.prepare(`SELECT l.*,u.name agent FROM leads l LEFT JOIN users u ON u.agency_id=l.agency_id AND u.id=l.assigned_to WHERE ${w} ORDER BY l.score DESC,l.id DESC LIMIT 300`).all(...args);
  view(req, res, 'Leads', html`<h1>Leads</h1><div class="card"><form method="get" class="row"><input name="q" placeholder="Search name or phone" value="${qq}">
<select name="status"><option value="">All statuses</option>${STATUSES.map(x => html`<option value="${x}" ${x === st ? raw('selected') : ''}>${label(x)}</option>`)}</select><button>Filter</button></form></div>
<div class="card scroll"><table><tr><th>Name</th><th>Phone</th><th>Status</th><th>Score</th><th>Agent</th></tr>
${rows.map(l => html`<tr><td><a href="/leads/${l.id}">${l.name}</a></td><td>${l.phone}</td><td>${label(l.status)}</td><td>${badge(label2(l.score), l.score)}</td><td>${l.agent || '-'}</td></tr>`)}</table>
${rows.length ? '' : html`<p class="muted">No leads yet. <a href="/leads/new">Add your first lead</a>.</p>`}</div>
${me(req).role === 'master_admin' ? html`<p><a class="btn alt sm" href="/leads/export.csv">Export CSV</a></p>` : ''}`);
});
const csvCell = v => { let t = String(v ?? ''); if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; return '"' + t.replace(/"/g, '""') + '"'; };
r.get('/leads/export.csv', S.requireRole('master_admin'), async (req, res) => {
  const rows = await db.prepare('SELECT name,phone,email,source,status,score,location,budget_max,created_at FROM leads WHERE agency_id=? ORDER BY id').all(A(req));
  const head = ['name', 'phone', 'email', 'source', 'status', 'score', 'location', 'budget_max', 'created_at'];
  res.setHeader('Content-Type', 'text/csv'); res.setHeader('Content-Disposition', 'attachment; filename=leads.csv');
  res.send([head.join(','), ...rows.map(x => head.map(h => csvCell(x[h])).join(','))].join('\n'));
});

// ---------- Add lead + CSV import ----------
async function teamOptions(req, sel) {
  const us = await db.prepare('SELECT id,name,role FROM users WHERE agency_id=? AND active=1 ORDER BY name').all(A(req));
  return us.map(u => html`<option value="${u.id}" ${u.id === sel ? raw('selected') : ''}>${u.name} (${u.role.replace('_', ' ')})</option>`);
}
r.get('/leads/new', async (req, res) => {
  const options = isAgent(req) ? [] : await teamOptions(req);
  view(req, res, 'Add lead', html`<h1>Add lead</h1><div class="card"><form method="post">${csrf(req.auth)}
<div class="row"><div><label>Name *</label><input name="name" required></div><div><label>Phone *</label><input name="phone" inputmode="tel" required></div></div>
<div class="row"><div><label>Email</label><input name="email" type="email"></div><div><label>Source</label><select name="source">${['manual', 'referral', 'walk-in', 'facebook', 'instagram', 'google', '99acres', 'magicbricks', 'housing', 'olx', 'other'].map(x => html`<option>${x}</option>`)}</select></div></div>
<div class="row"><div><label>Budget (Rs)</label><input name="budget_max" inputmode="numeric"></div><div><label>Buying within (months)</label><input name="timeline_months" inputmode="numeric"></div></div>
<label>Location / requirement</label><input name="location">
${isAgent(req) ? '' : html`<label>Assign to</label><select name="assigned_to"><option value="">Auto (least busy)</option>${options}</select>`}
<p><button ${S.accountWritable(req.auth.agency) ? '' : raw('disabled')}>Save lead</button></p></form></div>
${isAgent(req) ? '' : html`<div class="card"><h2>Import from CSV</h2><p class="muted">Paste rows as: name,phone,email,source (one lead per line, max 1000).</p>
<form method="post" action="/leads/import">${csrf(req.auth)}<textarea name="csv" rows="6" placeholder="Rahul Shah,9876543210,rahul@example.com,99acres"></textarea><p><button class="alt">Import</button></p></form></div>`}`);
});
r.post('/leads/new', S.requireWritable, async (req, res) => {
  const d = { ...req.body, consent_source: 'added by ' + me(req).name };
  if (isAgent(req)) d.assigned_to = me(req).id; else d.assigned_to = Number(d.assigned_to) || null;
  const out = await L.createLead(req.auth.agency, d, me(req).name);
  if (out.error) return view(req, res, 'Add lead', html`<div class="card"><p>${out.error}</p><a href="/leads/new">Back</a></div>`, { err: true });
  res.redirect(`/leads/${out.id}?msg=` + encodeURIComponent(out.duplicate ? 'Lead already existed: marked as enquired again.' : 'Lead added.'));
});
function parseCsvLine(line) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) { const c = line[i];
    if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true; else if (c === ',') { out.push(cur); cur = ''; } else cur += c; }
  out.push(cur); return out.map(x => x.trim());
}
r.post('/leads/import', S.requireWritable, S.requireRole('master_admin', 'manager'), async (req, res) => {
  const lines = String(req.body.csv || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean).slice(0, 1000);
  let added = 0, dup = 0; const bad = [];
  for (const [i, ln] of lines.entries()) {
    const [name, phone, email, source] = parseCsvLine(ln);
    if (i === 0 && /^name$/i.test(name)) continue;
    const o = await L.createLead(req.auth.agency, { name, phone, email, source: source || 'import', consent_source: 'imported by ' + me(req).name }, me(req).name);
    if (o.error) bad.push(`Line ${i + 1}: ${o.error}`); else if (o.duplicate) dup++; else added++;
  }
  view(req, res, 'Import result', html`<div class="card"><h1>Import result</h1><p><b>${added}</b> added, <b>${dup}</b> duplicates, <b>${bad.length}</b> rejected.</p>
${bad.slice(0, 30).map(b => html`<p class="muted">${b}</p>`)}<a class="btn" href="/leads">View leads</a></div>`);
});

// ---------- Lead detail ----------
async function detail(req, res, lead, extra) {
  const A_ = A(req), acts = await db.prepare('SELECT * FROM activities WHERE agency_id=? AND lead_id=? ORDER BY id DESC LIMIT 100').all(A_, lead.id);
  const fus = await db.prepare('SELECT * FROM followups WHERE agency_id=? AND lead_id=? AND done_at IS NULL ORDER BY due_at').all(A_, lead.id);
  const vis = await db.prepare('SELECT * FROM site_visits WHERE agency_id=? AND lead_id=? ORDER BY visit_at DESC').all(A_, lead.id);
  const options = isAgent(req) ? [] : await teamOptions(req, lead.assigned_to);
  const sc = scoreLead({ ...lead, visit_requested: vis.some(v => v.status === 'requested'), days_since_contact: (Date.now() - U.dateValue(lead.last_contact_at || lead.created_at)) / 864e5 });
  const wa = 'https://wa.me/' + lead.phone.replace('+', '') + '?text=' + encodeURIComponent('Hello ' + lead.name.split(' ')[0] + ', this is ' + me(req).name + ' from ' + req.auth.agency.name + '.');
  const canAssign = !isAgent(req);
  view(req, res, lead.name, html`<h1>${lead.name} ${badge(sc.label, sc.score)}</h1>
<div class="card"><p><b>${lead.phone}</b> ${lead.email ? ' | ' + lead.email : ''}</p><p class="muted">Source: ${lead.source} | ${lead.location || 'no location'} | ${lead.budget_max ? 'Budget Rs ' + lead.budget_max.toLocaleString('en-IN') : 'no budget'} | ${lead.timeline_months != null ? 'within ' + lead.timeline_months + ' months' : 'no timeline'}</p>
<p class="muted">Why this score: ${sc.why.join(', ') || 'no signals yet'}</p>${lead.opted_out ? html`<p class="msg err">This lead opted out of messages. Do not message them.</p>` : ''}
<a class="btn green" href="tel:${lead.phone}">Call</a> <a class="btn alt" target="_blank" rel="noopener" href="${wa}">WhatsApp</a></div>
<div class="card"><h2>Status</h2><form method="post" action="/leads/${lead.id}/status" class="row">${csrf(req.auth)}<select name="status">${STATUSES.map(x => html`<option value="${x}" ${x === lead.status ? raw('selected') : ''}>${label(x)}</option>`)}</select>
<input name="lost_reason" placeholder="Reason (required if Lost)" value="${lead.lost_reason || ''}"><button>Update</button></form>
${canAssign ? html`<form method="post" action="/leads/${lead.id}/assign" class="row" style="margin-top:8px">${csrf(req.auth)}<select name="assigned_to">${options}</select><button class="alt">Assign</button></form>` : ''}</div>
<div class="card"><h2>Follow-ups</h2>${fus.map(f => html`<p>${U.showIST(f.due_at)} - ${f.note || ''} <form method="post" action="/followups/${f.id}/done" class="inline">${csrf(req.auth)}<button class="sm alt">Done</button></form></p>`)}${fus.length ? '' : html`<p class="muted">No open follow-up. Every open lead should have one.</p>`}
<form method="post" action="/leads/${lead.id}/followup" class="row">${csrf(req.auth)}<input type="datetime-local" name="due" required><input name="note" placeholder="What to do"><button>Add follow-up</button></form></div>
<div class="card"><h2>Log activity</h2><form method="post" action="/leads/${lead.id}/note">${csrf(req.auth)}<div class="row"><select name="type"><option value="note">Note</option><option value="call">Call</option><option value="whatsapp">WhatsApp</option></select></div>
<textarea name="body" rows="2" required maxlength="1000" placeholder="What happened?"></textarea><p><button>Save</button></p></form></div>
<div class="card"><h2>Customer portal link</h2>${extra?.link ? html`<div class="msg">Share this link (shown once): <br><code>${extra.link}</code><br><a target="_blank" rel="noopener" href="https://wa.me/${lead.phone.replace('+', '')}?text=${encodeURIComponent('Hello ' + lead.name.split(' ')[0] + ', track your enquiry and book a site visit here: ' + extra.link)}">Send on WhatsApp</a></div>` : ''}
<form method="post" action="/leads/${lead.id}/portal-link" class="inline">${csrf(req.auth)}<button class="alt sm">Create new link (30 days)</button></form>
<form method="post" action="/leads/${lead.id}/portal-revoke" class="inline">${csrf(req.auth)}<button class="red sm">Revoke links</button></form>
${vis.length ? html`<h2 style="margin-top:12px">Site visits</h2>${vis.map(v => html`<p>${U.showIST(v.visit_at)} - ${v.status}</p>`)}` : ''}</div>
<div class="card"><h2>Timeline</h2>${acts.map(a => html`<p><span class="muted">${U.showIST(a.created_at)} | ${a.actor} | ${a.type}</span><br>${a.body || ''}</p>`)}</div>`);
}
r.get('/leads/:id', async (req, res) => { const l = await getLead(req, req.params.id); if (!l) return res.status(404).send(page('Not found', html`<div class="card">Lead not found.</div>`, { nav: memberNav(req.auth) })); await detail(req, res, l); });
const mutate = fn => [S.requireWritable, async (req, res) => { const l = await getLead(req, req.params.id); if (!l) return res.status(404).send('Not found'); await fn(req, res, l); }];
r.post('/leads/:id/status', ...mutate(async (req, res, l) => {
  const st = req.body.status; if (!STATUSES.includes(st)) return res.status(400).send('Bad status');
  const reason = String(req.body.lost_reason || '').trim().slice(0, 200);
  if (st === 'lost' && !reason) return res.redirect(`/leads/${l.id}?msg=` + encodeURIComponent('Lost needs a reason'));
  await db.prepare('UPDATE leads SET status=?,lost_reason=?,last_contact_at=? WHERE agency_id=? AND id=?').run(st, st === 'lost' ? reason : null, U.nowDb(), A(req), l.id);
  await L.addActivity(A(req), l.id, me(req).name, 'status', `Status: ${l.status} -> ${st}` + (reason && st === 'lost' ? ' (' + reason + ')' : ''));
  if (['won', 'lost'].includes(st)) await db.prepare('UPDATE followups SET done_at=? WHERE agency_id=? AND lead_id=? AND done_at IS NULL').run(U.nowDb(), A(req), l.id);
  await L.rescore(A(req), l.id); res.redirect(`/leads/${l.id}?msg=Status updated.`);
}));
r.post('/leads/:id/assign', S.requireRole('master_admin', 'manager'), ...mutate(async (req, res, l) => {
  const u = await db.prepare('SELECT id,name FROM users WHERE agency_id=? AND id=? AND active=1').get(A(req), Number(req.body.assigned_to));
  if (!u) return res.status(400).send('Invalid user');
  await db.prepare('UPDATE leads SET assigned_to=? WHERE agency_id=? AND id=?').run(u.id, A(req), l.id);
  await L.addActivity(A(req), l.id, me(req).name, 'assign', 'Assigned to ' + u.name); res.redirect(`/leads/${l.id}?msg=Assigned.`);
}));
r.post('/leads/:id/followup', ...mutate(async (req, res, l) => {
  const due = U.fromLocalIST(req.body.due); if (!due) return res.status(400).send('Invalid date');
  await L.addFollowup(A(req), l.id, due, String(req.body.note || '').slice(0, 200)); res.redirect(`/leads/${l.id}?msg=Follow-up added.`);
}));
r.post('/leads/:id/note', ...mutate(async (req, res, l) => {
  const type = ['note', 'call', 'whatsapp'].includes(req.body.type) ? req.body.type : 'note';
  await L.addActivity(A(req), l.id, me(req).name, type, String(req.body.body || '').slice(0, 1000));
  if (type !== 'note') await db.prepare('UPDATE leads SET last_contact_at=?, status=CASE WHEN status=\'new\' THEN \'contacted\' ELSE status END WHERE agency_id=? AND id=?').run(U.nowDb(), A(req), l.id);
  await L.rescore(A(req), l.id); res.redirect(`/leads/${l.id}?msg=Saved.`);
}));
r.post('/leads/:id/portal-link', ...mutate(async (req, res, l) => {
  await db.prepare('UPDATE portal_links SET revoked_at=? WHERE agency_id=? AND lead_id=? AND revoked_at IS NULL').run(U.nowDb(), A(req), l.id);
  const token = U.newToken();
  await db.prepare('INSERT INTO portal_links(token_hash,agency_id,lead_id,expires_at) VALUES(?,?,?,?)').run(U.sha256(token), A(req), l.id, U.addDays(30));
  await L.addActivity(A(req), l.id, me(req).name, 'portal', 'Portal link created');
  await detail(req, res, l, { link: `${base(req)}/p/${token}` });
}));
r.post('/leads/:id/portal-revoke', ...mutate(async (req, res, l) => {
  await db.prepare('UPDATE portal_links SET revoked_at=? WHERE agency_id=? AND lead_id=? AND revoked_at IS NULL').run(U.nowDb(), A(req), l.id);
  res.redirect(`/leads/${l.id}?msg=Links revoked.`);
}));

// ---------- Team ----------
r.get('/team', S.requireRole('master_admin'), async (req, res) => {
  const us = await db.prepare('SELECT * FROM users WHERE agency_id=? ORDER BY id').all(A(req)), ag = req.auth.agency;
  view(req, res, 'Team', html`<h1>Team</h1><p class="muted">Plan: ${ag.plan_name || '-'} (${us.filter(u => u.active).length} of ${ag.max_users} users)</p>
<div class="card"><table><tr><th>Name</th><th>Email</th><th>Role</th><th></th></tr>${us.map(u => html`<tr><td>${u.name}</td><td>${u.email}</td><td>${u.role.replace('_', ' ')}</td><td>${u.role !== 'master_admin' ? html`<form method="post" action="/team/${u.id}/toggle" class="inline">${csrf(req.auth)}<button class="sm alt">${u.active ? 'Deactivate' : 'Activate'}</button></form>` : ''}</td></tr>`)}</table></div>
<div class="card"><h2>Add team member</h2><form method="post">${csrf(req.auth)}<div class="row"><input name="name" placeholder="Name" required><input name="email" type="email" placeholder="Email" required></div>
<div class="row" style="margin-top:8px"><input name="password" type="password" minlength="8" placeholder="Temporary password (8+)" required><select name="role"><option value="agent">Agent</option><option value="manager">Manager</option></select></div><p><button>Add member</button></p></form></div>`);
});
r.post('/team', S.requireRole('master_admin'), S.requireWritable, async (req, res) => {
  const { name, email, password, role } = req.body, ag = req.auth.agency;
  const active = Number((await db.prepare('SELECT COUNT(*) c FROM users WHERE agency_id=? AND active=1').get(A(req))).c);
  const fail = m => res.redirect('/team?msg=' + encodeURIComponent(m));
  if (!['agent', 'manager'].includes(role) || !name?.trim() || !/^\S+@\S+\.\S+$/.test(email || '') || (password || '').length < 8) return fail('Check the details (password 8+).');
  if (active >= ag.max_users) return fail('User limit of your plan reached. Ask support to upgrade.');
  if (await db.prepare('SELECT 1 FROM users WHERE email=?').get(email.toLowerCase())) return fail('Email already in use.');
  await db.prepare('INSERT INTO users(agency_id,name,email,password_hash,role) VALUES(?,?,?,?,?)').run(A(req), name.trim(), email.toLowerCase().trim(), U.hashPassword(password), role);
  res.redirect('/team?msg=Member added.');
});
r.post('/team/:id/toggle', S.requireRole('master_admin'), async (req, res) => {
  const u = await db.prepare('SELECT * FROM users WHERE agency_id=? AND id=?').get(A(req), Number(req.params.id));
  if (!u || u.role === 'master_admin') return res.status(404).send('Not found');
  if (!u.active) { const c = Number((await db.prepare('SELECT COUNT(*) c FROM users WHERE agency_id=? AND active=1').get(A(req))).c); if (c >= req.auth.agency.max_users) return res.redirect('/team?msg=User limit reached.'); }
  await db.prepare('UPDATE users SET active=? WHERE id=?').run(u.active ? 0 : 1, u.id);
  if (u.active) await db.prepare('DELETE FROM sessions WHERE kind=\'member\' AND user_id=?').run(u.id);
  res.redirect('/team?msg=Updated.');
});

// ---------- Settings & Reports ----------
r.get('/settings', S.requireRole('master_admin'), (req, res) => {
  const ag = req.auth.agency, link = `${base(req)}/f/${ag.form_key}`;
  view(req, res, 'Settings', html`<h1>Settings</h1><div class="card"><h2>Your enquiry form</h2><p>Share this link on ads, Instagram, WhatsApp status or your website. Every enquiry becomes a scored lead automatically.</p><p><code>${link}</code></p></div>
<div class="card"><h2>Subscription</h2><p>Plan: <b>${ag.plan_name || '-'}</b> | Status: <b>${ag.status}</b> ${ag.status === 'trial' ? '| ends ' + U.showIST(ag.trial_ends_at) : ''}</p><p class="muted">To activate or change plan, contact support. Your data stays safe and exportable.</p></div>
<div class="card"><h2>Change password</h2><form method="post" action="/settings/password">${csrf(req.auth)}
<label>Current password</label><input name="current_password" type="password" autocomplete="current-password" required>
<label>New password (8+ characters)</label><input name="new_password" type="password" minlength="8" autocomplete="new-password" required>
<label>Confirm new password</label><input name="confirm_password" type="password" minlength="8" autocomplete="new-password" required>
<p><button>Change password</button></p></form></div>`);
});
r.post('/settings/password', S.requireRole('master_admin'), async (req, res) => {
  const current = String(req.body.current_password || '');
  const newPassword = String(req.body.new_password || '');
  const confirm = String(req.body.confirm_password || '');
  const fail = message => res.redirect('/settings?msg=' + encodeURIComponent(message));
  if (!U.checkPassword(current, me(req).password_hash)) return fail('Current password is incorrect.');
  if (newPassword.length < 8) return fail('New password must be at least 8 characters.');
  if (newPassword !== confirm) return fail('New password and confirmation do not match.');
  if (newPassword === current) return fail('New password must be different from the current password.');
  await db.prepare('UPDATE users SET password_hash=? WHERE agency_id=? AND id=?').run(U.hashPassword(newPassword), A(req), me(req).id);
  await db.prepare('DELETE FROM sessions WHERE kind=? AND user_id=?').run('member', me(req).id);
  await S.endSession(req, res);
  res.redirect('/login?msg=' + encodeURIComponent('Password changed. Log in with your new password.'));
});
r.get('/reports', S.requireRole('master_admin', 'manager'), async (req, res) => {
  const by = await db.prepare('SELECT status,COUNT(*) c FROM leads WHERE agency_id=? GROUP BY status').all(A(req)), src = await db.prepare("SELECT source,COUNT(*) c,SUM(CASE WHEN status='won' THEN 1 ELSE 0 END) won FROM leads WHERE agency_id=? GROUP BY source ORDER BY c DESC").all(A(req));
  const ag = await db.prepare(`SELECT u.name,COUNT(l.id) leads,COALESCE(SUM(CASE WHEN l.status='won' THEN 1 ELSE 0 END),0) won,
    (SELECT COUNT(*) FROM followups f JOIN leads l2 ON l2.agency_id=f.agency_id AND l2.id=f.lead_id WHERE l2.agency_id=u.agency_id AND l2.assigned_to=u.id AND f.done_at IS NULL AND f.due_at<?) overdue
    FROM users u LEFT JOIN leads l ON l.agency_id=u.agency_id AND l.assigned_to=u.id WHERE u.agency_id=? AND u.active=1 GROUP BY u.id`).all(U.nowDb(), A(req));
  const total = by.reduce((s, x) => s + Number(x.c), 0), won = Number(by.find(x => x.status === 'won')?.c || 0);
  view(req, res, 'Reports', html`<h1>Reports</h1><div class="grid"><div class="card"><div class="stat">${total}</div>leads</div><div class="card"><div class="stat">${won}</div>won</div><div class="card"><div class="stat">${total ? Math.round(100 * won / total) : 0}%</div>conversion</div></div>
<div class="card scroll"><h2>By agent</h2><table><tr><th>Agent</th><th>Leads</th><th>Won</th><th>Overdue follow-ups</th></tr>${ag.map(x => html`<tr><td>${x.name}</td><td>${x.leads}</td><td>${x.won}</td><td>${x.overdue}</td></tr>`)}</table></div>
<div class="card scroll"><h2>By source</h2><table><tr><th>Source</th><th>Leads</th><th>Won</th></tr>${src.map(x => html`<tr><td>${x.source}</td><td>${x.c}</td><td>${x.won || 0}</td></tr>`)}</table></div>
<div class="card"><h2>Pipeline</h2>${STATUSES.map(s => html`<p>${label(s)}: <b>${by.find(x => x.status === s)?.c || 0}</b></p>`)}</div>`);
});
module.exports = r;
