/* ============================================
   SHELOVEDIAMONDS — WEBSITE FORM EMAILS
   Shared by /api/bulk-enquiry and /api/contact: checks a form, then emails
   it to ORDER_NOTIFY_EMAIL through Zoho SMTP. Replies go to the customer.
   A copy is kept as a private record for /admin. If that copy cannot be saved
   the email still counts as sent. Logs never include customer data.
   ============================================ */

const nodemailer = require('nodemailer');
const { saveEnquiry } = require('./admin-store');

const REQUIRED_ENV = ['ZOHO_SMTP_USER', 'ZOHO_SMTP_PASS', 'ORDER_NOTIFY_EMAIL'];

// Best-effort limit per visitor, as in api/reviews.js
const RATE_WINDOW_MS = 60 * 60 * 1000;
const RATE_MAX = 5;
const recent = new Map();

function tooManyRecently(ip, now = Date.now()) {
  const hits = (recent.get(ip) || []).filter((t) => now - t < RATE_WINDOW_MS);
  const over = hits.length >= RATE_MAX;
  if (!over) hits.push(now);
  recent.set(ip, hits);
  return over;
}

let mailer = null;
function getMailer() {
  if (!mailer) {
    mailer = nodemailer.createTransport({
      host: 'smtp.zoho.com',
      port: 465,
      secure: true,
      auth: { user: process.env.ZOHO_SMTP_USER, pass: process.env.ZOHO_SMTP_PASS },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
    });
  }
  return mailer;
}

function oneLine(value, max) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u001F\u007F\u2028\u2029]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function multiLine(value, max) {
  return String(value == null ? '' : value)
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);
}

function isEmail(value) {
  return /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(value);
}

function parseBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  try {
    const parsed = JSON.parse(req.body);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/* validate(input) -> { value } or { error }; value.email is the customer's.
   buildEmail(value) -> { subject, text, html }
   record(value) -> what /admin shows for it */
async function handleEnquiry(req, res, { label, validate, buildEmail, record }) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const input = parseBody(req);
  if (!input) {
    res.status(400).json({ error: 'Invalid request.' });
    return;
  }
  // Hidden field that real visitors never fill in
  if (oneLine(input.website, 200)) {
    res.status(200).json({ ok: true });
    return;
  }

  const checked = validate(input);
  if (checked.error) {
    res.status(400).json({ error: checked.error });
    return;
  }

  const ip = String((req.headers && req.headers['x-forwarded-for']) || 'unknown').split(',')[0].trim();
  if (tooManyRecently(ip)) {
    res.status(429).json({ error: 'You have sent several messages already. Please contact us on WhatsApp.' });
    return;
  }

  const failed = "We couldn't send this. Please try again, or contact us on WhatsApp.";
  const missing = REQUIRED_ENV.filter((name) => !process.env[name]);
  if (missing.length) {
    console.error(`${label}: missing environment variables: ${missing.join(', ')}`);
    res.status(500).json({ error: failed });
    return;
  }

  try {
    await getMailer().sendMail({
      from: { name: 'SheLoveDiamonds Website', address: process.env.ZOHO_SMTP_USER },
      to: process.env.ORDER_NOTIFY_EMAIL,
      replyTo: checked.value.email,
      ...buildEmail(checked.value),
    });
  } catch (err) {
    console.error(`${label}: email not sent`, (err && err.code) || '');
    res.status(502).json({ error: failed });
    return;
  }
  try {
    await saveEnquiry(record(checked.value));
  } catch (err) {
    console.error(`${label}: copy for /admin not saved`, (err && err.status) || '');
  }
  res.status(200).json({ ok: true });
}

module.exports = {
  oneLine,
  multiLine,
  isEmail,
  getMailer,
  handleEnquiry,
  setMailer: (transport) => { mailer = transport; },
  resetLimits: () => recent.clear(),
};
