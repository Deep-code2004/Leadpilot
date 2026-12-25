const { html, raw, esc } = require('./util');
const css = `*{box-sizing:border-box}body{margin:0;font:16px/1.5 system-ui,Segoe UI,Roboto,sans-serif;background:#f4f6fa;color:#1c2430}
a{color:#1d5fd1}.wrap{max-width:980px;margin:0 auto;padding:16px}
nav{background:#12263f;padding:10px 16px;display:flex;gap:14px;flex-wrap:wrap;align-items:center}nav a{color:#dce7f7;text-decoration:none;font-weight:600}nav .brand{color:#fff;font-size:18px;margin-right:auto}
nav form{margin:0}nav button{background:none;border:0;color:#9fb6d6;cursor:pointer;font:inherit}
.card{background:#fff;border-radius:10px;padding:16px;margin:12px 0;box-shadow:0 1px 3px #0001}
h1{font-size:24px;margin:8px 0}h2{font-size:18px;margin:4px 0 8px}
label{display:block;font-weight:600;margin:10px 0 4px}input,select,textarea{width:100%;padding:10px;border:1px solid #c5cedb;border-radius:8px;font:inherit;background:#fff}
button,.btn{display:inline-block;background:#1d5fd1;color:#fff;border:0;border-radius:8px;padding:10px 16px;font:inherit;font-weight:600;cursor:pointer;text-decoration:none}
.btn.alt,button.alt{background:#e7edf7;color:#12263f}.btn.red,button.red{background:#c0392b}.btn.green,button.green{background:#1e8e5a}
.btn.sm,button.sm{padding:6px 10px;font-size:14px}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:8px;border-bottom:1px solid #e5eaf2;vertical-align:top}
.scroll{overflow-x:auto}.row{display:flex;gap:10px;flex-wrap:wrap}.row>*{flex:1;min-width:150px}
.badge{display:inline-block;padding:2px 9px;border-radius:99px;font-size:13px;font-weight:700}.Hot{background:#fde1de;color:#a32517}.Warm{background:#fff0cc;color:#8a5a00}.Cold{background:#e3ebf6;color:#3a4d6b}
.msg{background:#e8f6ee;border:1px solid #a8d9bf;padding:10px;border-radius:8px;margin:10px 0}.err{background:#fdeceb;border-color:#f2b5af}
.muted{color:#66758a;font-size:14px}.stat{font-size:28px;font-weight:800}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
.inline{display:inline}code{background:#eef2f8;padding:2px 5px;border-radius:4px;word-break:break-all}`;
function page(title, body, opts = {}) {
  const nav = opts.nav || '';
  const msg = opts.msg ? html`<div class="msg ${opts.err ? 'err' : ''}">${opts.msg}</div>` : '';
  return html`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} - LeadPilot</title><style>${raw(css)}</style></head><body>${nav}<div class="wrap">${msg}${body}</div></body></html>`.toString();
}
function memberNav(auth) {
  const r = auth.user.role, c = auth.csrf;
  const roleLabel = { master_admin: 'Master Admin', manager: 'Manager', agent: 'Agent' }[r] || '';
  const links = [['/today', 'Today'], ['/leads', 'Leads'], ['/leads/new', '+ Add']];
  if (r !== 'agent') links.push(['/reports', 'Reports']);
  if (r === 'master_admin') links.push(['/team', 'Team'], ['/settings', 'Settings']);
  return html`<nav><a class="brand" href="/today">${roleLabel ? `LeadPilot ${roleLabel}` : 'LeadPilot'}</a>${links.map(([h, t]) => html`<a href="${h}">${t}</a>`)}
<form method="post" action="/logout"><input type="hidden" name="_csrf" value="${c}"><button>Log out (${auth.user.name})</button></form></nav>`;
}
function superNav(auth) {
  return html`<nav><a class="brand" href="/super">LeadPilot Super Admin</a><a href="/super/accounts">Accounts</a><a href="/super/plans">Plans</a><a href="/super/audit">Audit</a><a href="/super/settings">Settings</a>
<form method="post" action="/logout"><input type="hidden" name="_csrf" value="${auth.csrf}"><button>Log out</button></form></nav>`;
}
const csrf = auth => html`<input type="hidden" name="_csrf" value="${auth.csrf}">`;
const badge = (label, score) => html`<span class="badge ${label}">${label} ${score}</span>`;
module.exports = { page, memberNav, superNav, csrf, badge };
