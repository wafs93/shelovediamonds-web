/* ============================================
   SHELOVEDIAMONDS — STRIPE WEBHOOK: ORDER NOTIFICATION EMAILS
   Stripe -> POST /api/stripe-webhook

   - Verifies the Stripe-Signature header against the raw request body
     with STRIPE_WEBHOOK_SECRET (body parsing is turned off below).
   - Acts only on checkout.session.completed with a paid session; every
     other event type is acknowledged with 200 and ignored.
   - Retrieves the session (line items, products, discounts), then emails
     the order to ORDER_NOTIFY_EMAIL through Zoho SMTP.
   - Sends each order once: before sending, it creates a Sanity document
     whose id is built from the Checkout Session id. Sanity refuses a
     second create with the same id, so a retried or duplicated delivery
     cannot send again. The id contains a dot, which keeps it out of the
     public dataset API.
   - If the marker cannot be written (Sanity down, token not allowed to write),
     the email is sent anyway.
   - If the email cannot be sent, the marker is removed and Stripe gets a
     500, so Stripe's own retry sends it later.
   - Responses never include error details; logs never include customer data.
   ============================================ */

const Stripe = require('stripe');
const nodemailer = require('nodemailer');
const { buildOrderEmail } = require('./_lib/order-email');

const SANITY_PROJECT_ID = process.env.SANITY_PROJECT_ID || 'suyafnjq';
const SANITY_DATASET = process.env.SANITY_DATASET || 'production';
const SANITY_API_VERSION = '2025-01-01';

const SMTP_HOST = 'smtp.zoho.com';
const SMTP_PORT = 465;

const PAID_STATUSES = new Set(['paid', 'no_payment_required']);
// A marker left in "sending" this long is from an attempt that died part way
const STALE_LOCK_MS = 5 * 60 * 1000;
const MAX_BODY_BYTES = 1024 * 1024;

const REQUIRED_ENV = ['STRIPE_SECRET_KEY', 'ZOHO_SMTP_USER', 'ZOHO_SMTP_PASS', 'ORDER_NOTIFY_EMAIL'];

/* ── clients (replaceable in tests) ── */

let stripeClient = null;
function getStripe() {
  if (!stripeClient) stripeClient = Stripe(process.env.STRIPE_SECRET_KEY);
  return stripeClient;
}

let mailer = null;
function getMailer() {
  if (!mailer) {
    mailer = nodemailer.createTransport({
      host: SMTP_HOST,
      port: SMTP_PORT,
      secure: true, // SSL from the first byte on port 465
      auth: { user: process.env.ZOHO_SMTP_USER, pass: process.env.ZOHO_SMTP_PASS },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
    });
  }
  return mailer;
}

/* ── raw body ── */

/* Signature checks need the exact bytes Stripe sent, so the body is read
   from the request stream, not from a parsed object */
async function readRawBody(req) {
  if (Buffer.isBuffer(req.rawBody)) return req.rawBody;

  if (typeof req.on === 'function' && !req.readableEnded) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buf.length;
      if (size > MAX_BODY_BYTES) throw new Error('Request body too large');
      chunks.push(buf);
    }
    if (chunks.length) return Buffer.concat(chunks);
  }

  // Only usable if the platform left the body unparsed
  if (Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string') return Buffer.from(req.body, 'utf8');
  return null;
}

/* ── send-once marker in Sanity ── */

function sanityUrl(path) {
  return `https://${SANITY_PROJECT_ID}.api.sanity.io/v${SANITY_API_VERSION}/data/${path}/${SANITY_DATASET}`;
}

function markerId(sessionId) {
  return `orderNotification.${sessionId}`;
}

async function sanityMutate(mutations) {
  return fetch(sanityUrl('mutate'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.SANITY_API_TOKEN}`,
    },
    body: JSON.stringify({ mutations }),
  });
}

async function fetchMarker(id) {
  const res = await fetch(`${sanityUrl('doc')}/${encodeURIComponent(id)}`, {
    headers: { Accept: 'application/json', Authorization: `Bearer ${process.env.SANITY_API_TOKEN}` },
  });
  if (!res.ok) throw new Error(`Sanity read failed: ${res.status}`);
  const data = await res.json();
  return (data.documents && data.documents[0]) || null;
}

/* -> 'acquired' (this call sends), 'sent' (already emailed),
      'in_progress' (another delivery is sending it right now) */
async function claimOrder(sessionId, now = Date.now()) {
  const id = markerId(sessionId);
  const created = await sanityMutate([{
    create: { _id: id, _type: 'orderNotification', sessionId, status: 'sending', claimedAt: new Date(now).toISOString() },
  }]);
  if (created.ok) return 'acquired';
  if (created.status !== 409) throw new Error(`Sanity create failed: ${created.status}`);

  const marker = await fetchMarker(id);
  if (!marker) return claimOrder(sessionId, now); // removed in between: try again
  if (marker.status === 'sent') return 'sent';

  const claimedAt = Date.parse(marker.claimedAt);
  if (Number.isFinite(claimedAt) && now - claimedAt < STALE_LOCK_MS) return 'in_progress';

  // Left behind by an attempt that died: take it over, unless someone else just did
  const takeover = await sanityMutate([{
    patch: { id, ifRevisionID: marker._rev, set: { status: 'sending', claimedAt: new Date(now).toISOString() } },
  }]);
  if (takeover.ok) return 'acquired';
  if (takeover.status === 409) return 'in_progress';
  throw new Error(`Sanity takeover failed: ${takeover.status}`);
}

async function markSent(sessionId) {
  const res = await sanityMutate([{
    patch: { id: markerId(sessionId), set: { status: 'sent', sentAt: new Date().toISOString() } },
  }]);
  if (!res.ok) throw new Error(`Sanity patch failed: ${res.status}`);
}

async function releaseClaim(sessionId) {
  const res = await sanityMutate([{ delete: { id: markerId(sessionId) } }]);
  if (!res.ok) throw new Error(`Sanity delete failed: ${res.status}`);
}

/* ── Stripe ── */

async function retrieveSession(sessionId) {
  return getStripe().checkout.sessions.retrieve(sessionId, {
    expand: ['line_items', 'line_items.data.price.product', 'discounts.promotion_code', 'discounts.coupon'],
  });
}

function logError(step, err) {
  // Type and message only: never the session, customer or credentials
  console.error(`stripe-webhook: ${step}:`, (err && (err.code || err.type || err.name)) || 'Error', err && err.message ? err.message : '');
}

/* ── handler ── */

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) {
    console.error('stripe-webhook: STRIPE_WEBHOOK_SECRET is not set');
    res.status(500).json({ error: 'Webhook not configured' });
    return;
  }

  const signature = req.headers && req.headers['stripe-signature'];
  if (!signature) {
    res.status(400).json({ error: 'Invalid request' });
    return;
  }

  let rawBody;
  try {
    rawBody = await readRawBody(req);
  } catch (err) {
    logError('reading body', err);
    res.status(400).json({ error: 'Invalid request' });
    return;
  }
  if (!rawBody || !rawBody.length) {
    console.error('stripe-webhook: raw request body was not available (is body parsing turned off?)');
    res.status(400).json({ error: 'Invalid request' });
    return;
  }

  let event;
  try {
    event = Stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
  } catch (err) {
    console.warn('stripe-webhook: signature check failed');
    res.status(400).json({ error: 'Invalid signature' });
    return;
  }

  if (event.type !== 'checkout.session.completed') {
    res.status(200).json({ received: true });
    return;
  }

  const eventSession = (event.data && event.data.object) || {};
  if (!PAID_STATUSES.has(eventSession.payment_status)) {
    res.status(200).json({ received: true });
    return;
  }

  const sessionId = eventSession.id;
  if (typeof sessionId !== 'string' || !/^cs_[A-Za-z0-9_]+$/.test(sessionId)) {
    console.error('stripe-webhook: event has no usable Checkout Session id');
    res.status(200).json({ received: true });
    return;
  }

  const missing = REQUIRED_ENV.filter((name) => !process.env[name]);
  if (missing.length) {
    // Stripe retries a 500, so the order is still emailed once this is fixed
    console.error(`stripe-webhook: missing environment variables: ${missing.join(', ')}`);
    res.status(500).json({ error: 'Webhook not configured' });
    return;
  }

  // The marker only prevents a second copy. If Sanity is down or refuses the
  // token, the order is still emailed: a repeat email is better than none.
  let claim;
  try {
    claim = await claimOrder(sessionId);
  } catch (err) {
    logError('send-once check (emailing anyway)', err);
    claim = 'unmarked';
  }
  if (claim === 'sent') {
    res.status(200).json({ received: true, duplicate: true });
    return;
  }
  if (claim === 'in_progress') {
    // Not 2xx, so Stripe asks again later and finds it sent (or abandoned)
    res.status(409).json({ error: 'Already being processed' });
    return;
  }

  try {
    const session = await retrieveSession(sessionId);
    const email = buildOrderEmail(session);
    await getMailer().sendMail({
      from: { name: 'SheLoveDiamonds Orders', address: process.env.ZOHO_SMTP_USER },
      to: process.env.ORDER_NOTIFY_EMAIL,
      replyTo: email.replyTo,
      subject: email.subject,
      text: email.text,
      html: email.html,
    });
  } catch (err) {
    logError('sending order email', err);
    if (claim === 'acquired') {
      try {
        await releaseClaim(sessionId);
      } catch (releaseErr) {
        logError('releasing send-once marker', releaseErr);
      }
    }
    res.status(500).json({ error: 'Temporary error' });
    return;
  }

  if (claim === 'acquired') try {
    await markSent(sessionId);
  } catch (err) {
    // The email went out, so Stripe gets a 200. The marker stays "sending":
    // a duplicate delivery within 5 minutes is refused, a later one could resend.
    logError('marking order as sent', err);
  }
  res.status(200).json({ received: true });
};

// Stripe signs the exact bytes it sends, so Vercel must not parse the body
module.exports.config = { api: { bodyParser: false } };

module.exports._setStripeClient = (client) => { stripeClient = client; };
module.exports._setMailer = (transport) => { mailer = transport; };
module.exports._claimOrder = claimOrder;
