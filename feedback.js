// POST /api/feedback  { message, contact? }  -> stores a request or bug report
// GET  /api/feedback?admin=ADMIN_KEY          -> the latest 500 messages, for the developer
import { json, bad, body, redis, authed, limit, ip } from './_lib.js';
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export async function POST(req) {
  try {
    const b = await body(req);
    const message = String(b.message || '').trim().slice(0, 3000), contact = String(b.contact || '').trim().slice(0, 120);
    if (message.length < 3) return bad('Please write a little more.');
    if (!(await limit('fb:' + ip(req), 10, 3600))) return bad('Thanks! You have sent a lot today. Please try again later.', 429);
    const u = await authed(req).catch(() => null);
    const item = { at: Date.now(), message, contact, user: u ? u.email : '', page: String(b.page || '').slice(0, 200), ua: (req.headers.get('user-agent') || '').slice(0, 200) };
    await redis('LPUSH', 'feedback', JSON.stringify(item));
    await redis('LTRIM', 'feedback', '0', '1999');
    return json({ ok: true });
  } catch (e) { console.error('feedback', e); return bad('Could not send. Please try again.', 502); }
}

export async function GET(req) {
  const key = process.env.ADMIN_KEY || '';
  if (!key || new URL(req.url).searchParams.get('admin') !== key) return bad('Not allowed.', 403);
  const rows = ((await redis('LRANGE', 'feedback', '0', '499')) || []).map(r => JSON.parse(r));
  const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>CVBuilder requests</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:760px;margin:24px auto;padding:0 16px;color:#1f2430}.m{border:1px solid #e6e8ef;border-radius:12px;padding:14px 16px;margin:10px 0;white-space:pre-wrap}.t{color:#6b7184;font-size:12.5px;margin-bottom:6px}</style>
<h1>Requests &amp; bug reports (${rows.length})</h1>` + rows.map(r => `<div class="m"><div class="t">${new Date(r.at).toLocaleString('en-GB', { timeZone: 'Asia/Bangkok' })} · ${esc(r.contact || r.user || 'no contact')}${r.page ? ' · ' + esc(r.page) : ''}</div>${esc(r.message)}</div>`).join('');
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}
