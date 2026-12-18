// GET /api/status?key=cvb_...  -> { pro, paidUntil, method, autoRenew, pending, email }
import { json, bad, omise, getSub, putSub, credit, validKey, publicStatus } from './_lib.js';

export async function GET(req) {
  const key = new URL(req.url).searchParams.get('key');
  if (!validKey(key)) return bad('Invalid key.');
  try {
    const sub = await getSub(key);
    if (!sub) return bad('Subscription not found.', 404);
    if (sub.pending) {                      // check a charge that has not been confirmed yet (3-D Secure or PromptPay)
      const ch = await omise('GET', '/charges/' + sub.pending);
      if (ch.status === 'successful') await credit(sub, ch);
      else if (['failed', 'expired', 'reversed'].includes(ch.status)) { delete sub.pending; await putSub(sub); }
    }
    return json(publicStatus(sub));
  } catch (e) {
    console.error('status', e);
    return bad('Could not check the subscription.', 502);
  }
}
