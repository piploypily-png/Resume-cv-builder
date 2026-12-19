// GET /api/config -> settings the page needs that are safe to show (the Google client ID is public by design)
import { json, googleClientId } from './_lib.js';
export async function GET() { return json({ googleClientId: googleClientId() }); }
