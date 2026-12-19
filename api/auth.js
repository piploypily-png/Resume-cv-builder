// POST /api/auth  { action: 'google', credential } | { action: 'logout' }
// Everyone signs in with Google, so every account's email is proven to be theirs.
// The old email + password sign-up is switched off.
import { json, bad, body, validEmail, getUser, putUser, hashPw, checkPw, newSession, endSession, bearer, publicUser, limit, ip, verifyGoogle, googleClientId } from './_lib.js';

export async function POST(req) {
  const b = await body(req);
  try {
    if (b.action === 'logout') { const t = bearer(req); if (t) await endSession(t); return json({ ok: true }); }
    if (b.action === 'google') {
      if (!(await limit('ip:' + ip(req), 30, 900))) return bad('Too many tries. Please wait 15 minutes and try again.', 429);
      let g;
      try { g = await verifyGoogle(b.credential); }
      catch (e) { return bad(/not set up/.test(e.message) ? 'Sign-in is being set up. Please try again soon.' : 'Could not reach Google. Please try again.', 503); }
      if (!g) return bad('Google sign-in did not work. Please try again.', 401);
      let u = await getUser(g.email);
      if (!u) u = { email: g.email, name: g.name, created: Date.now(), trialStart: Date.now() };   // the free trial starts with the account
      u.verified = true; u.google = g.sub; if (!u.name) u.name = g.name;
      await putUser(u);
      return json({ token: await newSession(g.email), user: publicUser(u) });
    }
    // once Google sign-in is set up, it is the only way in; until then the old email + password still works
    if ((b.action === 'signup' || b.action === 'login') && googleClientId()) return bad('Please use Continue with Google to sign in.', 410);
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
