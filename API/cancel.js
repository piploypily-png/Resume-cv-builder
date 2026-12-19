// POST /api/cancel { key }  -> stops weekly card charges; Pro stays until the paid week ends
import { json, bad, body, omise, getSub, putSub, validKey, publicStatus } from './_lib.js';

export async function POST(req) {
  const { key } = await body(req);
  if (!validKey(key)) return bad('Invalid key.');
  try {
    const sub = await getSub(key);
    if (!sub) return bad('Subscription not found.', 404);
    if (sub.schedule) { try { await omise('DELETE', '/schedules/' + sub.schedule); } catch (e) { console.error('cancel', e); } }
    sub.autoRenew = false; delete sub.schedule;
    await putSub(sub);
    return json(publicStatus(sub));
  } catch (e) {
    console.error('cancel', e);
    return bad('Could not cancel. Please try again.', 502);
  }
}
