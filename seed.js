// Demo data: node seed.js  (creates "Demo Realty", login demo@leadpilot.local / demo12345)
require('dotenv').config({ path: '.env.local', quiet: true });
require('dotenv').config({ path: '.env', quiet: true });
const db = require('./lib/db'); const U = require('./lib/util'); const L = require('./lib/leads');
(async () => {
  await db.init();
  if (await db.prepare("SELECT 1 FROM users WHERE email='demo@leadpilot.local'").get()) { console.log('Demo already exists'); return; }
  const plan = await db.prepare("SELECT id,max_leads FROM plans WHERE name='Team'").get();
  const a = await db.prepare("INSERT INTO agencies(name,plan_id,status,trial_ends_at,form_key) VALUES('Demo Realty',?, 'trial',?,?)").run(plan.id, U.addDays(14), U.newToken().slice(0, 22));
  const id = Number(a.lastInsertRowid), ins = db.prepare('INSERT INTO users(agency_id,name,email,password_hash,role) VALUES(?,?,?,?,?)');
  await ins.run(id, 'Demo Owner', 'demo@leadpilot.local', U.hashPassword('demo12345'), 'master_admin');
  await ins.run(id, 'Neha (agent)', 'neha@leadpilot.local', U.hashPassword('demo12345'), 'agent');
  await ins.run(id, 'Kunal (agent)', 'kunal@leadpilot.local', U.hashPassword('demo12345'), 'agent');
  const ag = { id, max_leads: plan.max_leads };
  for (const [name, phone, source, budget_max, timeline_months] of [
    ['Rahul Shah', '9876543210', 'referral', 8000000, 2], ['Priya Patel', '9825012345', '99acres', 6500000, 6], ['Amit Joshi', '9099012345', 'facebook', null, null],
    ['Sneha Mehta', '9712345678', 'magicbricks', 12000000, 1], ['Vikram Rao', '9898123456', 'walk-in', 5000000, 12]
  ]) await L.createLead(ag, { name, phone, source, budget_max, timeline_months, consent_source: 'demo' }, 'seed');
  await db.prepare('UPDATE followups SET due_at=? WHERE agency_id=? AND id%2=0').run(U.addDays(-1), id);
  console.log('Demo ready. Login: demo@leadpilot.local / demo12345');
})().catch(error => {
  console.error('Demo seed failed:', error);
  process.exitCode = 1;
});
