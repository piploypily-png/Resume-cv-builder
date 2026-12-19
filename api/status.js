// GET /api/status?key=cvb_...  -> { pro, paidUntil, method, autoRenew, pending, email }
import { json, bad, stripe, getSub, putSub, applySession, validKey, publicStatus } from './_lib.js';

export async function GET(req) {
  const key = new URL(req.url).searchParams.get('key');
  if (!validKey(key)) return bad('Invalid key.');
  try {
    const sub = await getSub(key);
    if (!sub) return bad('Subscription not found.', 404);
    if (sub.pending && /^cs_/.test(sub.pending)) {   // a Checkout page that has not been confirmed yet
      const cs = await stripe('GET', '/checkout/sessions/' + sub.pending);
      if (cs.status === 'complete' && cs.payment_status === 'paid') await applySession(sub, cs);
      else if (cs.status === 'expired') { delete sub.pending; await putSub(sub); }
    } else if (sub.pending) { delete sub.pending; await putSub(sub); }   // left over from the old gateway
    return json(publicStatus(sub));
  } catch (e) {
    console.error('status', e);
    return bad('Could not check the subscription.', 502);
  }
}
