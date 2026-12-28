/* ============================================
   SHELOVEDIAMONDS — DASHBOARD LOGIN
   POST { password } -> 200 { token, expiresAt } when the password matches
   the DASHBOARD_PASSWORD env var (constant-time compare). The token is an
   HMAC signed with DASHBOARD_SECRET and expires after 12 hours; the
   dashboard sends it as x-dashboard-key to /api/settings and /api/ai-chat.
   ============================================ */

const { dashboardSecret, dashboardPassword, safeEqual, createToken } = require('./_lib/dashboard-auth');

// Slows down password guessing. Serverless instances do not share memory, so
// this is a brake, not a wall: the password itself must still be strong.
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 8;
const failures = new Map();

function recentFailures(ip, now = Date.now()) {
  const list = (failures.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  if (list.length) failures.set(ip, list);
  else failures.delete(ip);
  return list;
}

function readPassword(body) {
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      return null;
    }
  }
  return body && typeof body.password === 'string' ? body.password : null;
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const password = dashboardPassword();
  const secret = dashboardSecret();
  if (!password || !secret) {
    // Do not say which one is missing to an anonymous caller
    console.error('Dashboard login is not configured: set DASHBOARD_PASSWORD and a DASHBOARD_SECRET of at least 32 characters');
    res.status(500).json({ error: 'Dashboard login is not configured' });
    return;
  }

  const ip = String((req.headers && req.headers['x-forwarded-for']) || 'unknown').split(',')[0].trim();
  const failed = recentFailures(ip);
  if (failed.length >= MAX_FAILURES) {
    res.status(429).json({ error: 'Too many wrong passwords. Please wait 15 minutes and try again.' });
    return;
  }

  const submitted = readPassword(req.body);
  if (submitted === null || !safeEqual(submitted, password)) {
    failures.set(ip, [...failed, Date.now()]);
    res.status(401).json({ error: 'Incorrect password' });
    return;
  }

  const { token, expiresAt } = createToken(secret);
  res.status(200).json({ token, expiresAt });
};

module.exports._resetFailures = () => failures.clear();
