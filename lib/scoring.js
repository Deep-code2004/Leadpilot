// Rule-based lead score 0-100 with human-readable reasons.
function scoreLead(l) {
  let s = 0; const why = [];
  if (l.timeline_months != null && l.timeline_months <= 3) { s += 30; why.push('buying within 3 months'); }
  if (l.budget_max) { s += 20; why.push('budget known'); }
  if (l.source === 'referral') { s += 20; why.push('referral'); }
  if (['site_visit', 'negotiation'].includes(l.status)) { s += 30; why.push('late pipeline stage'); }
  if (l.interest === 'interested') { s += 15; why.push('marked interested'); }
  if (l.visit_requested) { s += 20; why.push('asked for a site visit'); }
  if (l.days_since_contact != null && l.days_since_contact > 7) { s -= 15; why.push('no contact for 7+ days'); }
  s = Math.max(0, Math.min(100, s));
  return { score: s, label: s >= 60 ? 'Hot' : s >= 30 ? 'Warm' : 'Cold', why };
}
module.exports = { scoreLead };
