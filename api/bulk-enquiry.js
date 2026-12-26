/* ============================================
   SHELOVEDIAMONDS — BULK ORDER ENQUIRY API
   POST { name, email, phone, business?, country, neededBy?, notes?,
          pieces: [{ name, tone?, quantity }] }
     -> emails the request to ORDER_NOTIFY_EMAIL through Zoho SMTP.
   No price is given or taken here: every bulk order is quoted by hand.
   Nothing is stored, and logs never include customer data.
   ============================================ */

const nodemailer = require('nodemailer');
const { escapeHtml } = require('./_lib/order-email');

const LIMITS = { name: 80, email: 200, phone: 40, business: 120, country: 60, neededBy: 10, notes: 1500, piece: 150, tone: 60 };
const MAX_PIECES = 15;
const MAX_QUANTITY = 100000;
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

function parseBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  try {
    const parsed = JSON.parse(req.body);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/* -> { value } or { error } */
function validate(input) {
  const value = {};
  for (const field of ['name', 'email', 'phone', 'business', 'country', 'neededBy']) {
    value[field] = oneLine(input[field], LIMITS[field]);
  }
  value.notes = multiLine(input.notes, LIMITS.notes);

  if (value.name.length < 2) return { error: 'Please enter your name.' };
  if (!/^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(value.email)) return { error: 'Please enter a valid email address.' };
  if (value.phone.replace(/\D/g, '').length < 7) return { error: 'Please enter a phone or WhatsApp number.' };
  if (!value.country) return { error: 'Please tell us the delivery country.' };
  if (value.neededBy && !/^\d{4}-\d{2}-\d{2}$/.test(value.neededBy)) return { error: 'Please check the date you need the order by.' };

  if (!Array.isArray(input.pieces) || !input.pieces.length) return { error: 'Please choose at least one piece.' };
  if (input.pieces.length > MAX_PIECES) return { error: `Please list no more than ${MAX_PIECES} pieces. Add the rest in the notes.` };
  value.pieces = [];
  for (const piece of input.pieces) {
    const name = oneLine(piece && piece.name, LIMITS.piece);
    const quantity = Number(piece && piece.quantity);
    if (!name) return { error: 'Please choose a piece on every line.' };
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
      return { error: 'Please enter how many you need of each piece, as a whole number.' };
    }
    value.pieces.push({ name, tone: oneLine(piece.tone, LIMITS.tone), quantity });
  }
  return { value };
}

function buildEmail(v) {
  const total = v.pieces.reduce((sum, p) => sum + p.quantity, 0);
  const lines = v.pieces.map((p) => `${p.quantity} x ${p.name}${p.tone ? ` (${p.tone})` : ''}`);
  const details = [
    ['Name', v.name],
    ['Business', v.business || '-'],
    ['Email', v.email],
    ['Phone or WhatsApp', v.phone],
    ['Delivery country', v.country],
    ['Needed by', v.neededBy || '-'],
  ];
  return {
    subject: `Bulk order request: ${total} pieces from ${v.name}`,
    text: [
      'New bulk order request. Reply to this email to send the customer a quote.',
      '',
      'PIECES',
      ...lines,
      `Total pieces: ${total}`,
      '',
      'CUSTOMER',
      ...details.map(([label, text]) => `${label}: ${text}`),
      '',
      'NOTES',
      v.notes || '-',
    ].join('\n'),
    html: `<!DOCTYPE html>
<html><body style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#222;line-height:1.5">
  <h2 style="font-weight:normal">New bulk order request</h2>
  <p>Reply to this email to send the customer a quote.</p>
  <ul>${lines.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>
  <p><strong>Total pieces: ${total}</strong></p>
  <table>${details.map(([label, text]) => `<tr><td style="padding:4px 12px 4px 0;color:#777">${label}</td><td style="padding:4px 0">${escapeHtml(text)}</td></tr>`).join('')}</table>
  <h3 style="font-weight:normal">Notes</h3>
  <p>${escapeHtml(v.notes || '-').replace(/\n/g, '<br>')}</p>
</body></html>`,
  };
}

module.exports = async (req, res) => {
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
    res.status(429).json({ error: 'You have sent several requests already. Please message us on WhatsApp.' });
    return;
  }

  const failed = "We couldn't send your request. Please try again, or send it on WhatsApp.";
  const missing = REQUIRED_ENV.filter((name) => !process.env[name]);
  if (missing.length) {
    console.error(`bulk-enquiry: missing environment variables: ${missing.join(', ')}`);
    res.status(500).json({ error: failed });
    return;
  }

  try {
    const email = buildEmail(checked.value);
    await getMailer().sendMail({
      from: { name: 'SheLoveDiamonds Website', address: process.env.ZOHO_SMTP_USER },
      to: process.env.ORDER_NOTIFY_EMAIL,
      replyTo: checked.value.email,
      ...email,
    });
  } catch (err) {
    console.error('bulk-enquiry: email not sent', (err && err.code) || '');
    res.status(502).json({ error: failed });
    return;
  }
  res.status(200).json({ ok: true });
};

module.exports._setMailer = (transport) => { mailer = transport; };
module.exports._resetLimits = () => recent.clear();
