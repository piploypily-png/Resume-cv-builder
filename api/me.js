// GET  /api/me                      -> { user, pro, data }
// PUT  /api/me  { data }            -> save this account's CVs (current CV + Library)
// POST /api/me  { action:'claim', key } -> link a member key bought before signing in
import { json, bad, body, authed, putUser, publicUser, getSub, validKey, publicStatus, redis } from './_lib.js';
const MAX = 900 * 1024;   // keep each save under Upstash's 1 MB request limit

async function pro(u) { if (!u.proKey) return null; const s = await getSub(u.proKey); return s ? publicStatus(s) : null; }

export async function GET(req) {
  try {
    const u = await authed(req); if (!u) return bad('Please sign in again.', 401);
    const d = await redis('GET', 'data:' + u.email);
    return json({ user: publicUser(u), pro: await pro(u), data: d ? JSON.parse(d) : null });
  } catch (e) { console.error('me', e); return bad('Could not load your account.', 502); }
}

export async function PUT(req) {
  try {
    const u = await authed(req); if (!u) return bad('Please sign in again.', 401);
    const text = await req.text();
    if (text.length > MAX) return bad('Your CVs are too large to sync. Try smaller photos or fewer saved CVs.', 413);
    let b; try { b = JSON.parse(text); } catch { return bad('Bad data.'); }
    if (!b || typeof b.data !== 'object' || !b.data) return bad('Bad data.');
    await redis('SET', 'data:' + u.email, JSON.stringify({ ...b.data, savedAt: Date.now() }));
    return json({ ok: true, savedAt: Date.now() });
  } catch (e) { console.error('me put', e); return bad('Could not save to your account.', 502); }
}

export async function POST(req) {
  try {
    const u = await authed(req); if (!u) return bad('Please sign in again.', 401);
    const b = await body(req);
    if (b.action !== 'claim' || !validKey(b.key)) return bad('Unknown action.');
    const s = await getSub(b.key); if (!s) return bad('Member key not found.', 404);
    const cur = u.proKey ? await getSub(u.proKey) : null;
    // keep the key that gives the most Pro time
    if (!cur || (s.paidUntil || 0) > (cur.paidUntil || 0)) { u.proKey = b.key; await putUser(u); }
    return json({ user: publicUser(u), pro: await pro(u) });
  } catch (e) { console.error('me claim', e); return bad('Could not link the member key.', 502); }
}
