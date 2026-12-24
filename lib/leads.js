const db = require('./db');
const { normalizePhone, nowDb, dateValue } = require('./util');
const { scoreLead } = require('./scoring');
const days = s => s ? (Date.now() - dateValue(s)) / 864e5 : null;
async function rescore(agencyId, leadId) {
  const l = await db.prepare('SELECT * FROM leads WHERE agency_id=? AND id=?').get(agencyId, leadId);
  if (!l) return null;
  const v = await db.prepare("SELECT 1 FROM site_visits WHERE agency_id=? AND lead_id=? AND status='requested'").get(agencyId, leadId);
  const r = scoreLead({ ...l, visit_requested: !!v, days_since_contact: days(l.last_contact_at || l.created_at) });
  await db.prepare('UPDATE leads SET score=? WHERE agency_id=? AND id=?').run(r.score, agencyId, leadId);
  return r;
}
async function pickAssignee(agencyId) {
  const r = await db.prepare(`SELECT u.id FROM users u WHERE u.agency_id=? AND u.active=1 AND u.role IN ('agent','manager')
    ORDER BY (SELECT COUNT(*) FROM leads l WHERE l.agency_id=u.agency_id AND l.assigned_to=u.id AND l.status NOT IN ('won','lost')), u.id LIMIT 1`).get(agencyId);
  if (r) return r.id;
  return (await db.prepare("SELECT id FROM users WHERE agency_id=? AND role='master_admin' AND active=1 ORDER BY id LIMIT 1").get(agencyId))?.id ?? null;
}
async function addActivity(agencyId, leadId, actor, type, body) {
  await db.prepare('INSERT INTO activities(agency_id,lead_id,actor,type,body) VALUES(?,?,?,?,?)').run(agencyId, leadId, actor, type, body || null);
}
async function addFollowup(agencyId, leadId, dueAt, note) {
  await db.prepare('INSERT INTO followups(agency_id,lead_id,due_at,note) VALUES(?,?,?,?)').run(agencyId, leadId, dueAt, note || null);
}
// Create a lead, or log "enquired again" if the phone already exists. Plan limit enforced.
async function createLead(agency, d, actor) {
  const phone = normalizePhone(d.phone);
  const name = String(d.name || '').trim().slice(0, 120);
  if (!name) return { error: 'Name is required' };
  if (!phone) return { error: 'Invalid phone number' };
  const ex = await db.prepare('SELECT id,assigned_to FROM leads WHERE agency_id=? AND phone=?').get(agency.id, phone);
  if (ex) {
    await addActivity(agency.id, ex.id, actor, 'enquiry', 'Enquired again via ' + (d.source || 'manual'));
    await addFollowup(agency.id, ex.id, nowDb(), 'Enquired again - call now');
    await rescore(agency.id, ex.id);
    return { duplicate: true, id: ex.id };
  }
  const cnt = Number((await db.prepare('SELECT COUNT(*) c FROM leads WHERE agency_id=?').get(agency.id)).c);
  if (agency.max_leads && cnt >= agency.max_leads) return { error: 'Lead limit of your plan reached' };
  const num = v => { const n = parseInt(String(v ?? '').replace(/[^\d]/g, ''), 10); return Number.isFinite(n) ? n : null; };
  const assigned = d.assigned_to || await pickAssignee(agency.id);
  const info = db.prepare(`INSERT INTO leads(agency_id,assigned_to,name,phone,email,source,budget_max,location,property_type,timeline_months,consent_source)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`);
  const inserted = await info.run(agency.id, assigned, name, phone, (d.email || '').trim().slice(0, 160) || null,
    (d.source || 'manual').slice(0, 40), num(d.budget_max), (d.location || '').slice(0, 120) || null,
    (d.property_type || '').slice(0, 60) || null, num(d.timeline_months), d.consent_source || null);
  const id = Number(inserted.lastInsertRowid);
  await addActivity(agency.id, id, actor, 'enquiry', 'Lead created via ' + (d.source || 'manual') + (d.message ? ': ' + String(d.message).slice(0, 500) : ''));
  await addFollowup(agency.id, id, nowDb(), 'New lead - make first contact');
  await rescore(agency.id, id);
  return { id };
}
module.exports = { rescore, pickAssignee, addActivity, addFollowup, createLead };
