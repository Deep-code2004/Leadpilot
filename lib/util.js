const crypto = require('crypto');
// ---- safe HTML templates: values are escaped unless wrapped in raw() ----
class Raw { constructor(s){ this.s = s; } toString(){ return this.s; } }
const raw = s => new Raw(String(s));
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function html(strings, ...vals) {
  let out = strings[0];
  vals.forEach((v, i) => {
    const part = Array.isArray(v) ? v.map(x => x instanceof Raw ? x.s : esc(x)).join('') : v instanceof Raw ? v.s : esc(v);
    out += part + strings[i + 1];
  });
  return new Raw(out);
}
// ---- passwords ----
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(pw, salt, 64);
  return salt.toString('hex') + ':' + h.toString('hex');
}
function checkPassword(pw, stored) {
  const [s, h] = String(stored).split(':');
  if (!s || !h) return false;
  const calc = crypto.scryptSync(pw, Buffer.from(s, 'hex'), 64);
  const want = Buffer.from(h, 'hex');
  return want.length === calc.length && crypto.timingSafeEqual(calc, want);
}
const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
const newToken = () => crypto.randomBytes(32).toString('base64url');
// ---- phone (India) ----
function normalizePhone(input) {
  let d = String(input || '').replace(/[^\d]/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? '+91' + d : null;
}
// ---- dates (stored UTC "YYYY-MM-DD HH:MM:SS", shown in IST) ----
const toDb = d => d.toISOString().slice(0, 19).replace('T', ' ');
const nowDb = () => toDb(new Date());
const addDays = n => toDb(new Date(Date.now() + n * 864e5));
function fromLocalIST(v) { // "2026-12-25T10:30" entered in IST -> UTC db string
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v || '')) return null;
  const d = new Date(v + ':00+05:30');
  return isNaN(d) ? null : toDb(d);
}
const dateValue = value => value instanceof Date
  ? value
  : new Date(/(?:Z|[+-]\d\d:\d\d)$/.test(String(value)) ? value : String(value).replace(' ', 'T') + 'Z');
function showIST(s) {
  if (!s) return '';
  return dateValue(s).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}
// ---- tiny rate limiter ----
const hits = new Map();
function limited(key, max, windowMs) {
  const now = Date.now();
  const arr = (hits.get(key) || []).filter(t => now - t < windowMs);
  arr.push(now); hits.set(key, arr);
  return arr.length > max;
}
// ---- TOTP (RFC 6238) for super admin 2-step ----
function b32(s) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = '';
  for (const c of s.replace(/=+$/, '').toUpperCase()) bits += A.indexOf(c).toString(2).padStart(5, '0');
  const out = []; for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(out);
}
function totp(secret, t = Date.now()) {
  const ctr = Buffer.alloc(8); ctr.writeBigUInt64BE(BigInt(Math.floor(t / 30000)));
  const h = crypto.createHmac('sha1', b32(secret)).update(ctr).digest();
  const o = h[19] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, '0');
}
const verifyTotp = (secret, code) => [-1, 0, 1].some(w => totp(secret, Date.now() + w * 30000) === String(code).trim());
module.exports = { raw, esc, html, hashPassword, checkPassword, sha256, newToken, normalizePhone, toDb, nowDb, addDays, fromLocalIST, dateValue, showIST, limited, totp, verifyTotp };
