// POST /api/assist  { message, cv, history? }  -> { reply, cv|null }
// The CV writing assistant. Signed-in accounts only, with a daily limit, so the AI bill cannot run away.
// Uses Vercel AI Gateway. On Vercel it signs in by itself (OIDC); elsewhere set AI_GATEWAY_API_KEY.
// AI_GATEWAY_MODEL picks the model (default below); the price per request is shown in the AI Gateway dashboard.
import { json, bad, body, authed, limit, ip } from './_lib.js';

const MODEL = () => process.env.AI_GATEWAY_MODEL || 'anthropic/claude-haiku-5.5';
const PER_DAY = () => Number(process.env.ASSIST_PER_DAY) || 40;
const MAX_CV = 40 * 1024;

const SYSTEM = `You are the writing assistant inside CVBuilder, a CV and resume builder.
The user asks you to write or improve their CV. You receive the CV as JSON.
Rules:
- Reply in the same language the user writes in (Thai or English). The CV text itself stays in the CV's current language unless the user asks to translate it.
- Keep every fact true. Never invent employers, dates, degrees, numbers, awards or skills the user did not give. If something important is missing, ask for it in your reply and leave a clear placeholder out of the CV.
- Write like a strong professional CV: short, active, specific bullet points that start with a verb, no first person ("I"), no clichés.
- Keep the JSON shape exactly the same: the same keys, arrays stay arrays, strings stay strings. You may change the text, add or remove items in arrays (for example bullets or skills), and reorder them. Do not add new keys.
- If the user only asks a question or for advice, answer it and set "cv" to null.
Answer with ONE JSON object and nothing else:
{"reply": "<a short, friendly message: what you changed, or your answer, max 80 words>", "cv": <the full edited CV JSON, or null>}`;

function gatewayToken(req) {
  return process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN || req.headers.get('x-vercel-oidc-token') || '';
}

// first complete {...} object in the text
function firstJson(t) {
  const s = String(t || '').replace(/^```(?:json)?\s*|\s*```$/g, '');
  const i = s.indexOf('{'); if (i < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let j = i; j < s.length; j++) {
    const c = s[j];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true; else if (c === '{') depth++; else if (c === '}' && --depth === 0) {
      try { return JSON.parse(s.slice(i, j + 1)); } catch { return null; }
    }
  }
  return null;
}

export async function POST(req) {
  try {
    const u = await authed(req);
    if (!u) return bad('Please sign in to use the AI assistant.', 401);
    if (!(await limit('ai:' + u.email + ':' + new Date().toISOString().slice(0, 10), PER_DAY(), 86400)))
      return bad("You've used the AI assistant a lot today. Please try again tomorrow.", 429);
    if (!(await limit('aiip:' + ip(req), 120, 3600))) return bad('Too many requests. Please wait a little.', 429);

    const b = await body(req);
    const message = String(b.message || '').trim().slice(0, 2000);
    if (message.length < 2) return bad('Tell the assistant what you would like to change.');
    const cvText = JSON.stringify(b.cv || {});
    if (cvText.length > MAX_CV) return bad('Your CV is too long for the assistant. Try a shorter version.', 413);
    const history = (Array.isArray(b.history) ? b.history : []).slice(-6)
      .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .map(m => ({ role: m.role, content: m.content.slice(0, 1500) }));

    const token = gatewayToken(req);
    if (!token) return bad('The AI assistant is not set up yet.', 503);

    const r = await fetch('https://ai-gateway.vercel.sh/v1/chat/completions', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: MODEL(),
        max_tokens: 4000,
        temperature: 0.4,
        messages: [
          { role: 'system', content: SYSTEM },
          ...history,
          { role: 'user', content: `My CV (JSON):\n${cvText}\n\nMy request: ${message}` }
        ]
      })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      console.error('assist gateway', r.status, d && d.error);
      if (r.status === 402) return bad('The AI assistant is paused right now (out of AI credit). Please try again later.', 503);
      if (r.status === 401 || r.status === 403) return bad('The AI assistant is not set up yet.', 503);
      return bad('The AI assistant is busy. Please try again in a moment.', 502);
    }
    const text = d && d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content;
    const out = firstJson(text);
    if (!out || typeof out.reply !== 'string') return json({ reply: String(text || 'Sorry, I could not do that. Please try again.').slice(0, 1500), cv: null });
    const cv = out.cv && typeof out.cv === 'object' && !Array.isArray(out.cv) ? out.cv : null;
    return json({ reply: out.reply.slice(0, 1500), cv });
  } catch (e) { console.error('assist', e); return bad('The AI assistant had a problem. Please try again.', 502); }
}
