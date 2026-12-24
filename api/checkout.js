// POST /api/checkout  { method: 'card' | 'promptpay', email, key? }
// Starts a Stripe Checkout page and returns { key, redirect } for the browser to open.
//   card      -> monthly subscription, 129 THB, renews until cancelled
//   promptpay -> one payment, 30 days of Pro, no auto-renew
import { PRICE, json, bad, body, stripe, getSub, putSub, link, newKey, validKey, validEmail, siteUrl, authed, putUser } from './_lib.js';

export async function POST(req) {
  const b = await body(req);
  const email = String(b.email || '').trim().toLowerCase();
  if (!validEmail(email)) return bad('Please enter a valid email.');
  if (!['card', 'promptpay'].includes(b.method)) return bad('Unknown payment method.');

  try {
    const user = await authed(req).catch(() => null);   // signed in: Pro belongs to the account
    const want = validKey(b.key) ? b.key : user && user.proKey;
    let sub = want ? await getSub(want) : null;
    if (!sub) sub = { key: newKey(), email, created: Date.now(), paidUntil: 0 };
    if (user && user.proKey !== sub.key) { user.proKey = sub.key; await putUser(user); }
    sub.email = email;

    const site = siteUrl(req);
    const common = {
      client_reference_id: sub.key,
      metadata: { key: sub.key },
      success_url: site + '/?pay=return',
      cancel_url: site + '/?pay=cancel',
      locale: 'auto'
    };
    if (sub.customer) common.customer = sub.customer; else common.customer_email = email;

    let cs;
    if (b.method === 'card') {
      if (sub.subscription && sub.autoRenew) return bad('Your monthly plan is already active.', 409);
      cs = await stripe('POST', '/checkout/sessions', {
        ...common,
        mode: 'subscription',
        allowed_payment_method_types: ['card'],
        line_items: [{ quantity: 1, price_data: { currency: 'thb', unit_amount: PRICE, recurring: { interval: 'month' }, product_data: { name: 'CVBuilder Pro (monthly)' } } }],
        subscription_data: { metadata: { key: sub.key } }
      });
    } else {
      cs = await stripe('POST', '/checkout/sessions', {
        ...common,
        mode: 'payment',
        allowed_payment_method_types: ['promptpay'],
        line_items: [{ quantity: 1, price_data: { currency: 'thb', unit_amount: PRICE, product_data: { name: 'CVBuilder Pro (30 days, PromptPay)' } } }],
        payment_intent_data: { metadata: { key: sub.key } }
      });
    }
    sub.pending = cs.id;
    await link('cs', cs.id, sub.key);
    await putSub(sub);
    return json({ key: sub.key, redirect: cs.url });
  } catch (e) {
    console.error('checkout', e);
    return bad('Payment could not start: ' + (e.message || 'unknown error'), 502);
  }
}
