/* ============================================
   SHELOVEDIAMONDS — DASHBOARD SESSION TOKENS
   /api/dashboard-login checks the password and issues a token;
   /api/settings (POST) and /api/ai-chat accept only a valid, unexpired
   token in the x-dashboard-key header.

   Token: base64url(JSON {exp}) + "." + base64url(HMAC-SHA256(payload))
   signed with DASHBOARD_SECRET. Nothing secret is stored in the browser
   apart from the token itself, which stops working after 12 hours.
   ============================================ */

const crypto = require('node:crypto');

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
// A short or guessable signing secret would let anyone forge tokens
const MIN_SECRET_LENGTH = 32;

function dashboardSecret() {
  const secret = process.env.DASHBOARD_SECRET || '';
  return secret.length >= MIN_SECRET_LENGTH ? secret : null;
}

function dashboardPassword() {
  return process.env.DASHBOARD_PASSWORD || null;
}

function base64url(buf) {
  return Buffer.from(buf).toString('base64url');
}

function sign(payload, secret) {
  return crypto.createHmac('sha256', secret).update(payload).digest();
}

/* Constant-time string compare. Both sides are hashed first so the
   compared buffers always have the same length, and the time taken does
   not reveal the length of the expected value. */
function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function createToken(secret, now = Date.now(), ttlMs = TOKEN_TTL_MS) {
  const exp = now + ttlMs;
  const payload = base64url(JSON.stringify({ exp }));
  return { token: `${payload}.${base64url(sign(payload, secret))}`, expiresAt: exp };
}

/* True only for a well-formed token signed with `secret` whose exp is in the future */
function verifyToken(token, secret, now = Date.now()) {
  if (!secret || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return false;
  const [payload, sig] = parts;

  const expected = sign(payload, secret);
  let given;
  try {
    given = Buffer.from(sig, 'base64url');
  } catch {
    return false;
  }
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return false;

  let data;
  try {
    data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return false;
  }
  return Boolean(data) && Number.isFinite(data.exp) && data.exp > now;
}

/* For protected endpoints: is this request carrying a valid dashboard token? */
function hasValidDashboardToken(req, now = Date.now()) {
  const header = req && req.headers ? req.headers['x-dashboard-key'] : undefined;
  return verifyToken(header, dashboardSecret(), now);
}

module.exports = {
  TOKEN_TTL_MS,
  MIN_SECRET_LENGTH,
  dashboardSecret,
  dashboardPassword,
  safeEqual,
  createToken,
  verifyToken,
  hasValidDashboardToken,
};
