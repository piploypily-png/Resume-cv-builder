// Shared helpers for the CVBuilder payment API (Omise + Upstash Redis). No dependencies.
export const PRICE = 12900;            // 129.00 THB, in satang
export const WEEK = 7 * 864e5;
export const GRACE = 864e5;            // card renewals: keep Pro 1 extra day while the weekly charge settles

const env = k => process.env[k] || '';
const SKEY = () => env('OMISE_SECRET_KEY');
export const siteUrl = req => env('SITE_URL') || new URL(req.url).origin;

/* ---------- HTTP ---------- */
export const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
});
export const bad = (msg, status = 400) => json({ error: msg }, status);
export async function body(req) { try { return await req.json(); } catch { return {}; } }

/* ---------- Omise ---------- */
function form(obj, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) v.forEach(x => out.append(key + '[]', x));
    else if (typeof v === 'object') form(v, key, out);
    else out.append(key, String(v));
  }
  return out;
}
export async function omise(method, path, params) {
  if (!SKEY()) throw new Error('OMISE_SECRET_KEY is not set');
  const r = await fetch('https://api.omise.co' + path, {
    method,
    headers: {
      authorization: 'Basic ' + Buffer.from(SKEY() + ':').toString('base64'),
      ...(params ? { 'content-type': 'application/x-www-form-urlencoded' } : {})
    },
    body: params ? form(params) : undefined
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.object === 'error') throw new Error(d.message || `Omise ${r.status}`);
  return d;
}
export const isPaid = c => c && c.object === 'charge' && c.status === 'successful' && c.paid === true;

/* ---------- Redis (Upstash REST; Vercel Marketplace sets these env vars) ---------- */
const RURL = () => env('UPSTASH_REDIS_REST_URL') || env('KV_REST_API_URL');
const RTOK = () => env('UPSTASH_REDIS_REST_TOKEN') || env('KV_REST_API_TOKEN');
export async function redis(...cmd) {
  if (!RURL()) throw new Error('Redis is not configured');
  const r = await fetch(RURL(), { method: 'POST', headers: { authorization: 'Bearer ' + RTOK() }, body: JSON.stringify(cmd) });
  const d = await r.json();
  if (d.error) throw new Error(d.error);
  return d.result;
}
export const getSub = async key => { const v = await redis('GET', 'sub:' + key); return v ? JSON.parse(v) : null; };
export const putSub = s => redis('SET', 'sub:' + s.key, JSON.stringify(s));
export const link = (kind, id, key) => redis('SET', `${kind}:${id}`, key);
export const keyFor = (kind, id) => redis('GET', `${kind}:${id}`);

/* ---------- subscription logic ---------- */
export const newKey = () => 'cvb_' + [...crypto.getRandomValues(new Uint8Array(18))].map(b => b.toString(36).padStart(2, '0')).join('').slice(0, 28);
export const validKey = k => typeof k === 'string' && /^cvb_[a-z0-9]{20,40}$/.test(k);
export const validEmail = e => typeof e === 'string' && e.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

const bkkDate = ms => new Date(ms + 7 * 36e5).toISOString().slice(0, 10);           // YYYY-MM-DD in Asia/Bangkok
const bkkWeekday = ms => ['sunday','monday','tuesday','wednesday','thursday','friday','saturday'][new Date(ms + 7 * 36e5).getUTCDay()];

// Add one paid week for a successful charge. Each charge counts once, however often it is reported.
export async function credit(sub, charge) {
  if (!isPaid(charge)) return false;
  const first = await redis('SET', 'paid:' + charge.id, '1', 'NX');
  if (first !== 'OK') return false;
  sub.paidUntil = Math.max(Date.now(), sub.paidUntil || 0) + WEEK;
  sub.lastCharge = charge.id;
  if (sub.pending === charge.id) delete sub.pending;
  // first card payment: start the weekly auto-charge from the day the paid week ends
  if (sub.method === 'card' && sub.customer && !sub.schedule && sub.autoRenew !== false) {
    try {
      const start = sub.paidUntil;
      const sc = await omise('POST', '/schedules', {
        every: 1, period: 'week', on: { weekdays: [bkkWeekday(start)] },
        start_date: bkkDate(start), end_date: bkkDate(start + 3 * 365 * 864e5),
        charge: { customer: sub.customer, amount: PRICE, currency: 'thb', description: 'CVBuilder Pro (weekly)', metadata: { key: sub.key } }
      });
      sub.schedule = sc.id; sub.autoRenew = true;
      await link('sched', sc.id, sub.key);
    } catch (e) { sub.scheduleError = String(e.message || e); }
  }
  await putSub(sub);
  return true;
}

export function publicStatus(sub) {
  const until = sub.paidUntil || 0, grace = sub.method === 'card' && sub.autoRenew ? GRACE : 0;
  return { key: sub.key, email: sub.email, method: sub.method, pro: until + grace > Date.now(), paidUntil: until, autoRenew: !!sub.autoRenew, pending: !!sub.pending };
}

/* ---------- accounts ---------- */
import { scrypt as _scrypt, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
const scrypt = (pw, salt) => new Promise((ok, no) => _scrypt(pw, salt, 64, { N: 16384, r: 8, p: 1 }, (e, k) => e ? no(e) : ok(k)));
const sha = s => createHash('sha256').update(s).digest('hex');
export const SESSION_DAYS = 60;
export async function hashPw(pw) { const salt = randomBytes(16).toString('hex'); return { salt, hash: (await scrypt(pw, salt)).toString('hex') }; }
export async function checkPw(pw, u) {
  const a = await scrypt(pw, u.salt), b = Buffer.from(u.hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}
export const getUser = async email => { const v = await redis('GET', 'user:' + email); return v ? JSON.parse(v) : null; };
export const putUser = u => redis('SET', 'user:' + u.email, JSON.stringify(u));
export async function newSession(email) {
  const tok = randomBytes(32).toString('hex');
  await redis('SET', 'sess:' + sha(tok), email, 'EX', String(SESSION_DAYS * 864e2));
  return tok;
}
export const endSession = tok => redis('DEL', 'sess:' + sha(tok));
export const bearer = req => { const m = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.get('authorization') || ''); return m ? m[1] : null; };
// the signed-in user for this request, or null
export async function authed(req) {
  const tok = bearer(req); if (!tok) return null;
  const email = await redis('GET', 'sess:' + sha(tok)); if (!email) return null;
  return getUser(email);
}
export const publicUser = u => ({ name: u.name, email: u.email, trialStart: u.trialStart || u.created });
// simple fixed-window limiter: true while under the limit
export async function limit(name, max, seconds) {
  const k = 'rl:' + name, n = await redis('INCR', k);
  if (n === 1) await redis('EXPIRE', k, String(seconds));
  return n <= max;
}
export const ip = req => (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
