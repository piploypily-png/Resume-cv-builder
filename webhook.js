// POST /api/webhook  (set this URL as the webhook endpoint in the Omise dashboard)
// The event body is not trusted: the charge is fetched again from Omise with the secret key before anything changes.
import { json, body, omise, getSub, keyFor, credit, isPaid } from './_lib.js';

export async function POST(req) {
  const ev = await body(req);
  const id = ev && ev.data && ev.data.object === 'charge' && typeof ev.data.id === 'string' ? ev.data.id : null;
  if (!id || !/^chrg_/.test(id)) return json({ ok: true, ignored: true });
  try {
    const ch = await omise('GET', '/charges/' + id);
    if (!isPaid(ch)) return json({ ok: true, paid: false });
    const key = (await keyFor('charge', ch.id)) || (ch.schedule && await keyFor('sched', ch.schedule)) || (ch.metadata && ch.metadata.key);
    const sub = key && await getSub(key);
    if (!sub) return json({ ok: true, unknown: true });
    const added = await credit(sub, ch);
    return json({ ok: true, added });
  } catch (e) {
    console.error('webhook', e);
    return json({ ok: false }, 500);   // Omise retries failed deliveries
  }
}
