// POST /api/cancel { key }  -> stops monthly card charges; Pro stays until the paid month ends
import { json, bad, body, stripe, getSub, putSub, validKey, publicStatus } from './_lib.js';

export async function POST(req) {
  const { key } = await body(req);
  if (!validKey(key)) return bad('Invalid key.');
  try {
    const sub = await getSub(key);
    if (!sub) return bad('Subscription not found.', 404);
    if (sub.subscription) await stripe('POST', '/subscriptions/' + sub.subscription, { cancel_at_period_end: true });
    sub.autoRenew = false;
    await putSub(sub);
    return json(publicStatus(sub));
  } catch (e) {
    console.error('cancel', e);
    return bad('Could not cancel. Please try again.', 502);
  }
}
