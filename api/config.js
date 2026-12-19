// GET /api/config -> settings the page needs that are safe to show (the Google client ID is public by design).
// accountsReady: the database works, so everyone must sign up on the welcome page first.
// signInReady is true only when Google sign-in AND the database both work, so the sign-in screen
// never locks people out while the site is still being set up.
import { json, googleClientId, redis } from './_lib.js';
export async function GET() {
  const cid = googleClientId();
  let db = false; try { db = (await redis('PING')) === 'PONG'; } catch { db = false; }
  return json({ googleClientId: cid, signInReady: !!cid && db, accountsReady: db });
}
