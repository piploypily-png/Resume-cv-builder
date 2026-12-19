// Shared helpers for the CVBuilder API (Stripe + Upstash Redis). No dependencies.
import { createHmac, timingSafeEqual as tse } from 'node:crypto';
export const PRICE = 12900;            // 129.00 THB, in satang
export const WEEK = 7 * 864e5;
export const GRACE = 864e5;            // card renewals: keep Pro 1 extra day while the weekly charge settles

const env = k => process.env[k] || '';
const SKEY = () => env('STRIPE_SECRET_KEY');
export const siteUrl = req => env('SITE_URL') || new URL(req.url).origin;

/* ---------- HTTP ---------- */
export const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
});
export const bad = (msg, status = 400) => json({ error: msg }, status);
export async function body(req) { try { return await req.json(); } catch { return {}; } }

/* ---------- Stripe (REST, form-encoded) ---------- */
function form(obj, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) v.forEach((x, i) => (x && typeof x === 'object') ? form(x, `${key}[${i}]`, out) : out.append(`${key}[${i}]`, String(x)));
    else if (typeof v === 'object') form(v, key, out);
    else out.append(key, String(v));
  }
  return out;
}
export async function stripe(method, path, params) {
  if (!SKEY()) throw new Error('STRIPE_SECRET_KEY is not set');
  const get = method === 'GET';
  const q = get && params ? '?' + form(params) : '';
  const r = await fetch('https://api.stripe.com/v1' + path + q, {
    method,
    headers: { authorization: 'Bearer ' + SKEY(), ...(!get && params ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) },
    body: !get && params ? form(params) : undefined
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.error) throw new Error((d.error && d.error.message) || `Stripe ${r.status}`);
  return d;
}
// Check the Stripe-Signature header against the raw request body (STRIPE_WEBHOOK_SECRET = whsec_...)
export function verifyStripe(raw, header, toleranceSec = 300) {
  const secret = env('STRIPE_WEBHOOK_SECRET'); if (!secret || !header) return false;
  const pairs = header.split(',').map(x => { const i = x.indexOf('='); return [x.slice(0, i).trim(), x.slice(i + 1)]; });
  const t = Number((pairs.find(([k]) => k === 't') || [])[1]);
  if (!t || Math.abs(Date.now() / 1000 - t) > toleranceSec) return false;
  const want = createHmac('sha256', secret).update(`${t}.${raw}`).digest();
  return pairs.some(([k, v]) => { if (k !== 'v1' || !/^[0-9a-f]+$/.test(v || '')) return false; const got = Buffer.from(v, 'hex'); return got.length === want.length && tse(got, want); });
}
// end of a subscription's paid period in ms (older and newer Stripe API shapes)
export const periodEnd = s => 1000 * ((s && (s.current_period_end || (s.items && s.items.data && s.items.data[0] && s.items.data[0].current_period_end))) || 0);
// subscription id and period end from an invoice (older and newer Stripe API shapes)
export const invoiceSub = inv => (inv && (inv.subscription || (inv.parent && inv.parent.subscription_details && inv.parent.subscription_details.subscription))) || null;
export const invoiceEnd = inv => { const l = inv && inv.lines && inv.lines.data && inv.lines.data[0]; return 1000 * ((l && l.period && l.period.end) || 0); };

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

// Record a payment once. Card plan: Pro runs to the end of the paid Stripe period.
// PromptPay: one payment adds 7 days. Each payment id counts once, however often it is reported.
export async function credit(sub, payId, until) {
  if (!payId) return false;
  const first = await redis('SET', 'paid:' + payId, '1', 'NX');
  if (first !== 'OK') {                     // already counted: still let a later period end move Pro forward
    if (until && until > (sub.paidUntil || 0)) { sub.paidUntil = until; await putSub(sub); }
    return false;
  }
  sub.paidUntil = until ? Math.max(sub.paidUntil || 0, until) : Math.max(Date.now(), sub.paidUntil || 0) + WEEK;
  sub.lastPayment = payId;
  delete sub.pending;
  await putSub(sub);
  return true;
}

// Apply a finished Checkout Session (from the webhook or from a status check). Safe to run more than once.
export async function applySession(sub, cs) {
  if (!cs || cs.status !== 'complete' || cs.payment_status !== 'paid') return false;
  if (cs.customer && typeof cs.customer === 'string') sub.customer = cs.customer;
  if (cs.mode === 'subscription') {
    const subId = typeof cs.subscription === 'string' ? cs.subscription : cs.subscription && cs.subscription.id;
    const s = subId ? await stripe('GET', '/subscriptions/' + subId) : null;
    sub.method = 'card'; sub.subscription = subId; sub.autoRenew = !!s && !s.cancel_at_period_end && s.status !== 'canceled';
    if (subId) await link('stsub', subId, sub.key);
    const done = await credit(sub, cs.id, periodEnd(s) || Date.now() + WEEK);
    if (!done) await putSub(sub);
    return done;
  }
  if (!(sub.method === 'card' && sub.autoRenew)) sub.method = 'promptpay';
  return credit(sub, cs.id);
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
