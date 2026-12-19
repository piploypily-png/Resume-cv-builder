// POST /api/webhook  (Stripe Dashboard -> Developers -> Webhooks -> add this URL)
// Events: checkout.session.completed, checkout.session.async_payment_succeeded,
//         invoice.paid, customer.subscription.updated, customer.subscription.deleted
// Every request is checked against STRIPE_WEBHOOK_SECRET before anything changes.
import { json, verifyStripe, getSub, putSub, keyFor, credit, applySession, invoiceSub, invoiceEnd } from './_lib.js';

const subKey = async (subId, meta) => (subId && await keyFor('stsub', subId)) || (meta && meta.key) || null;

export async function POST(req) {
  const raw = await req.text();
  if (!verifyStripe(raw, req.headers.get('stripe-signature'))) return json({ error: 'Bad signature' }, 400);
  let ev; try { ev = JSON.parse(raw); } catch { return json({ error: 'Bad body' }, 400); }
  const o = ev.data && ev.data.object || {};
  try {
    if (ev.type === 'checkout.session.completed' || ev.type === 'checkout.session.async_payment_succeeded') {
      const key = (o.metadata && o.metadata.key) || await keyFor('cs', o.id) || o.client_reference_id;
      const sub = key && await getSub(key);
      if (!sub) return json({ ok: true, unknown: true });
      return json({ ok: true, added: await applySession(sub, o) });
    }
    if (ev.type === 'invoice.paid') {
      const subId = invoiceSub(o);
      const meta = o.parent && o.parent.subscription_details && o.parent.subscription_details.metadata || o.subscription_details && o.subscription_details.metadata;
      const key = await subKey(subId, meta);
      const sub = key && await getSub(key);
      if (!sub) return json({ ok: true, unknown: true });
      return json({ ok: true, added: await credit(sub, o.id, invoiceEnd(o) || undefined) });
    }
    if (ev.type === 'customer.subscription.updated' || ev.type === 'customer.subscription.deleted') {
      const key = await subKey(o.id, o.metadata);
      const sub = key && await getSub(key);
      if (!sub || (sub.subscription && sub.subscription !== o.id)) return json({ ok: true, unknown: true });
      sub.autoRenew = ev.type === 'customer.subscription.updated' && !o.cancel_at_period_end && o.status === 'active';
      if (ev.type === 'customer.subscription.deleted') delete sub.subscription;
      await putSub(sub);
      return json({ ok: true });
    }
    return json({ ok: true, ignored: ev.type });
  } catch (e) {
    console.error('webhook', e);
    return json({ ok: false }, 500);   // Stripe retries failed deliveries
  }
}
