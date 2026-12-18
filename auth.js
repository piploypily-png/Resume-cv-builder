// POST /api/auth  { action: 'signup', name, email, password } | { action: 'login', email, password } | { action: 'logout' }
import { json, bad, body, validEmail, getUser, putUser, hashPw, checkPw, newSession, endSession, bearer, publicUser, limit, ip } from './_lib.js';

export async function POST(req) {
  const b = await body(req);
  try {
    if (b.action === 'logout') { const t = bearer(req); if (t) await endSession(t); return json({ ok: true }); }
    const email = String(b.email || '').trim().toLowerCase(), pw = String(b.password || '');
    if (!validEmail(email)) return bad('Please enter a valid email.');
    if (!(await limit('ip:' + ip(req), 30, 900)) || !(await limit('em:' + email, 10, 900)))
      return bad('Too many tries. Please wait 15 minutes and try again.', 429);

    if (b.action === 'signup') {
      const name = String(b.name || '').trim().slice(0, 50);
      if (!name) return bad('Please add your name.');
      if (pw.length < 8) return bad('Use at least 8 characters for your password.');
      if (pw.length > 200) return bad('That password is too long.');
      if (await getUser(email)) return bad('This email already has an account. Sign in instead.', 409);
      const ts = Number(b.trialStart);
      const u = { email, name, ...(await hashPw(pw)), created: Date.now(), trialStart: ts > 0 && ts <= Date.now() ? ts : Date.now() };
      await putUser(u);
      return json({ token: await newSession(email), user: publicUser(u) });
    }
    if (b.action === 'login') {
      const u = await getUser(email);
      if (!u || !(await checkPw(pw, u))) return bad('Email or password is not right.', 401);
      return json({ token: await newSession(email), user: publicUser(u) });
    }
    return bad('Unknown action.');
  } catch (e) {
    console.error('auth', e);
    return bad('Sign-in is not available right now. Please try again.', 502);
  }
}
