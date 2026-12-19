// POST /api/checkout  { method: 'card', token, email, key? }  or  { method: 'promptpay', email, key? }
import { PRICE, json, bad, body, omise, isPaid, getSub, putSub, link, credit, newKey, validKey, validEmail, publicStatus, siteUrl, authed, putUser } from './_lib.js';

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
    const meta = { key: sub.key, email };

    if (b.method === 'card') {
      if (typeof b.token !== 'string' || !b.token.startsWith('tokn_')) return bad('Card details are missing.');
      if (sub.schedule) { try { await omise('DELETE', '/schedules/' + sub.schedule); } catch {} delete sub.schedule; }
      const cust = await omise('POST', '/customers', { email, description: 'CVBuilder ' + sub.key, card: b.token });
      Object.assign(sub, { method: 'card', customer: cust.id, autoRenew: true });
      const ch = await omise('POST', '/charges', {
        amount: PRICE, currency: 'thb', customer: cust.id, description: 'CVBuilder Pro (first week)',
        return_uri: siteUrl(req) + '/?pay=return', metadata: meta
      });
      sub.pending = ch.id; await link('charge', ch.id, sub.key); await putSub(sub);
      if (isPaid(ch)) { await credit(sub, ch); return json({ ...publicStatus(sub) }); }
      if (ch.status === 'pending' && ch.authorize_uri) return json({ key: sub.key, redirect: ch.authorize_uri });   // 3-D Secure
      delete sub.pending; await putSub(sub);
      return bad(ch.failure_message || 'The card was declined.', 402);
    }

    // PromptPay: one QR payment = 7 days of Pro, no auto-renew
    const ch = await omise('POST', '/charges', {
      amount: PRICE, currency: 'thb', description: 'CVBuilder Pro (7 days, PromptPay)',
      source: { type: 'promptpay' }, return_uri: siteUrl(req) + '/?pay=return', metadata: meta
    });
    if (sub.method !== 'card') { sub.method = 'promptpay'; sub.autoRenew = false; }
    sub.pending = ch.id; await link('charge', ch.id, sub.key); await putSub(sub);
    const qr = ch.source && ch.source.scannable_code && ch.source.scannable_code.image && ch.source.scannable_code.image.download_uri;
    if (!qr) return bad('Could not create the PromptPay QR. Please try again.', 502);
    return json({ key: sub.key, qr, expires: ch.expires_at || null });
  } catch (e) {
    console.error('checkout', e);
    return bad('Payment could not start: ' + (e.message || 'unknown error'), 502);
  }
}
