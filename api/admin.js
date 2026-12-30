/* ============================================
   SHELOVEDIAMONDS — BUSINESS DASHBOARD API (/admin)
   POST { action, ... } with a valid token from /api/dashboard-login in the
   x-dashboard-key header. Every action is refused without one.
   - Orders and customers are read from Stripe, where payments happen.
   - Statuses, notes, tracking and enquiries are kept in private Sanity
     records (_lib/admin-store.js).
   One file on purpose: Vercel Hobby allows 12 functions per site.
   Logs never include customer data.
   ============================================ */

const Stripe = require('stripe');
const { hasValidDashboardToken } = require('./_lib/dashboard-auth');
const { shippingDetails, addressLines, parseOptions } = require('./_lib/order-email');
const { oneLine, multiLine, isEmail, getMailer, setMailer } = require('./_lib/enquiry');
const { buildStatusEmail, NOTIFY_STATUSES } = require('./_lib/status-email');
const store = require('./_lib/admin-store');

const ORDER_STATUSES = ['New Order', 'Payment Pending', 'Processing', 'Personalisation', 'Quality Check', 'Shipped', 'Delivered', 'Cancelled', 'Refunded'];
const ENQUIRY_STATUSES = ['New', 'In Progress', 'Resolved', 'Archived'];
const MAX_ORDERS = 1000;

let stripeClient = null;
function getStripe() {
  if (!stripeClient) stripeClient = Stripe(process.env.STRIPE_SECRET_KEY);
  return stripeClient;
}

class BadRequest extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

/* ── orders from Stripe ── */

const idOf = (value) => (typeof value === 'string' ? value : (value && value.id) || '');
const orderNumber = (session) => `SLD-${idOf(session.payment_intent || session.id).slice(-6).toUpperCase()}`;

function toOrder(session, productsById) {
  const customer = session.customer_details || {};
  const shipping = shippingDetails(session);
  const intent = session.payment_intent && typeof session.payment_intent === 'object' ? session.payment_intent : null;
  const charge = intent && typeof intent.latest_charge === 'object' ? intent.latest_charge : null;
  const refunded = (charge && charge.amount_refunded) || 0;
  const total = session.amount_total || 0;
  const paid = session.payment_status === 'paid' || session.payment_status === 'no_payment_required';
  const payment = !paid ? 'Pending' : refunded && refunded >= total ? 'Refunded' : refunded ? 'Part refunded' : 'Paid';
  const lines = (session.line_items && session.line_items.data) || [];
  return {
    id: session.id,
    number: orderNumber(session),
    createdAt: new Date(session.created * 1000).toISOString(),
    currency: session.currency || 'gbp',
    total,
    refunded,
    discount: (session.total_details && session.total_details.amount_discount) || 0,
    payment,
    paymentId: idOf(session.payment_intent),
    name: oneLine((shipping && shipping.name) || customer.name, 120),
    email: oneLine(customer.email, 200).toLowerCase(),
    phone: oneLine(customer.phone, 40),
    address: addressLines((shipping && shipping.address) || customer.address),
    toNigeria: Boolean(shipping && shipping.address && shipping.address.country === 'NG'),
    items: lines.map((line) => {
      const product = productsById.get(idOf(line.price && line.price.product));
      const options = oneLine((product && ((product.metadata && product.metadata.options) || product.description)) || '', 500);
      return {
        name: oneLine((product && product.name) || line.description || 'Item', 200),
        options,
        ...parseOptions(options),
        quantity: line.quantity || 1,
        amount: line.amount_total || 0,
      };
    }),
  };
}

async function stripeProducts(sessions) {
  const ids = [...new Set(sessions.flatMap((s) => ((s.line_items && s.line_items.data) || []).map((l) => idOf(l.price && l.price.product))))].filter(Boolean);
  const byId = new Map();
  for (let i = 0; i < ids.length; i += 100) {
    const page = await getStripe().products.list({ ids: ids.slice(i, i + 100), limit: 100 });
    for (const p of page.data) byId.set(p.id, p);
  }
  return byId;
}

async function listOrders() {
  const sessions = [];
  let more = true;
  let after;
  while (more && sessions.length < MAX_ORDERS) {
    const page = await getStripe().checkout.sessions.list({
      status: 'complete', limit: 100, ...(after ? { starting_after: after } : {}),
      expand: ['data.line_items', 'data.payment_intent.latest_charge'],
    });
    sessions.push(...page.data);
    more = page.has_more && page.data.length > 0;
    after = page.data.length ? page.data[page.data.length - 1].id : undefined;
  }
  const products = await stripeProducts(sessions);
  return { orders: sessions.map((s) => toOrder(s, products)), truncated: more };
}

async function getOrder(id) {
  if (typeof id !== 'string' || !/^cs_[A-Za-z0-9_]{5,100}$/.test(id)) throw new BadRequest('That order could not be found.');
  let session;
  try {
    session = await getStripe().checkout.sessions.retrieve(id, { expand: ['line_items', 'payment_intent.latest_charge'] });
  } catch (err) {
    if (err && err.code === 'resource_missing') throw new BadRequest('That order could not be found.', 404);
    throw err;
  }
  if (session.status !== 'complete') throw new BadRequest('That order was never completed.');
  return toOrder(session, await stripeProducts([session]));
}

/* ── actions ── */

const cleanNotes = (list) => (Array.isArray(list) ? list : []).map((n) => ({ text: n.text || '', at: n.at }));
const cleanHistory = (list) => (Array.isArray(list) ? list : []).map((h) => ({ what: h.what || '', at: h.at }));

async function load() {
  const [stripe, records, writable] = await Promise.all([
    listOrders(),
    store.readAll().catch((err) => { logError('reading records', err); return null; }),
    store.canWrite(),
  ]);
  const saved = new Map(((records && records.orders) || []).map((r) => [r.sessionId, r]));
  return {
    canSave: Boolean(writable && records),
    truncated: stripe.truncated,
    statuses: { order: ORDER_STATUSES, enquiry: ENQUIRY_STATUSES, notify: NOTIFY_STATUSES },
    orders: stripe.orders.map((o) => {
      const r = saved.get(o.id) || {};
      const automatic = o.payment === 'Pending' ? 'Payment Pending' : o.payment === 'Refunded' ? 'Refunded' : 'New Order';
      return {
        ...o,
        status: r.status || automatic,
        carrier: r.carrier || '',
        trackingNumber: r.trackingNumber || '',
        trackingLink: r.trackingLink || '',
        notes: cleanNotes(r.notes),
        history: cleanHistory(r.history),
      };
    }),
    customerNotes: ((records && records.customers) || []).map((c) => ({ email: c.email, notes: cleanNotes(c.notes) })),
    enquiries: ((records && records.enquiries) || []).map((e) => ({
      id: e._id, kind: e.kind, type: e.type, name: e.name, email: e.email, phone: e.phone || '', message: e.message || '',
      status: e.status || 'New', receivedAt: e.receivedAt, notes: cleanNotes(e.notes), history: cleanHistory(e.history),
    })),
  };
}

function noteText(input) {
  const text = multiLine(input.text, 2000);
  if (!text) throw new BadRequest('Please write a note first.');
  return text;
}

/* A pasted tracking page. Only https is kept, because it becomes a link in an email. */
function trackingUrl(value) {
  const text = oneLine(value, 500);
  if (!text) return '';
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
    if (url.protocol === 'https:' && url.hostname.includes('.') && !url.username) return url.href;
  } catch { /* refused below */ }
  throw new BadRequest('That tracking link does not look right. It should start with https://');
}

async function updateOrder(input) {
  const order = await getOrder(input.id);
  if (!ORDER_STATUSES.includes(input.status)) throw new BadRequest('Please choose a status.');
  const carrier = oneLine(input.carrier, 60);
  const trackingNumber = oneLine(input.trackingNumber, 80);
  const trackingLink = trackingUrl(input.trackingLink);
  const notify = input.notify === true;
  if (notify && !NOTIFY_STATUSES.includes(input.status)) throw new BadRequest('There is no customer email for that status.');
  if (notify && !isEmail(order.email)) throw new BadRequest('This order has no customer email address.');

  let saved = true;
  try {
    await store.save({ _id: store.orderId(order.id), _type: store.TYPES.order, sessionId: order.id }, {
      set: { status: input.status, carrier, trackingNumber, trackingLink },
      history: [{ what: `Status: ${input.status}${trackingNumber ? `. Tracking: ${trackingNumber}` : ''}` }],
    });
  } catch (err) {
    // A key that may not save must not stop an email the owner asked for
    if (!notify || !isKeyRefused(err)) throw err;
    logError('order.update not saved', err);
    saved = false;
  }
  if (!notify) return { notified: false };

  try {
    await getMailer().sendMail({
      from: { name: 'SheLoveDiamonds', address: process.env.ZOHO_SMTP_USER },
      to: order.email,
      ...buildStatusEmail({ status: input.status, name: order.name, orderNumber: order.number, items: order.items, carrier, trackingNumber, trackingLink }),
    });
  } catch (err) {
    logError('customer email', err);
    return { notified: false, warning: saved ? 'Saved, but the email to the customer could not be sent.' : 'The email could not be sent and nothing was saved.' };
  }
  if (!saved) return { notified: true, warning: 'The customer has been emailed, but the change could not be saved here.' };
  await store.save({ _id: store.orderId(order.id), _type: store.TYPES.order, sessionId: order.id }, { history: [{ what: `Customer emailed: ${input.status}` }] })
    .catch((err) => logError('recording customer email', err));
  return { notified: true };
}

async function addOrderNote(input) {
  const text = noteText(input);
  const order = await getOrder(input.id);
  await store.save({ _id: store.orderId(order.id), _type: store.TYPES.order, sessionId: order.id }, { notes: [{ text }] });
  return {};
}

async function addCustomerNote(input) {
  const text = noteText(input);
  const email = oneLine(input.email, 200).toLowerCase();
  if (!isEmail(email)) throw new BadRequest('That customer could not be found.');
  await store.save({ _id: store.customerId(email), _type: store.TYPES.customer, email }, { notes: [{ text }] });
  return {};
}

function enquiryId(id) {
  if (typeof id !== 'string' || !/^admin\.enquiry\.[a-f0-9-]{36}$/.test(id)) throw new BadRequest('That enquiry could not be found.');
  return id;
}

async function updateEnquiry(input) {
  const id = enquiryId(input.id);
  if (!ENQUIRY_STATUSES.includes(input.status)) throw new BadRequest('Please choose a status.');
  await store.saveExisting(id, { set: { status: input.status }, history: [{ what: `Status: ${input.status}` }] });
  return {};
}

async function addEnquiryNote(input) {
  const id = enquiryId(input.id);
  await store.saveExisting(id, { notes: [{ text: noteText(input) }] });
  return {};
}

const ACTIONS = {
  load,
  'order.update': updateOrder,
  'order.note': addOrderNote,
  'customer.note': addCustomerNote,
  'enquiry.update': updateEnquiry,
  'enquiry.note': addEnquiryNote,
};

const isKeyRefused = (err) => err instanceof store.StoreError && (err.status === 401 || err.status === 403);

function logError(step, err) {
  console.error(`admin: ${step}:`, (err && (err.code || err.type || err.name)) || 'Error', (err && err.status) || '');
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  if (!hasValidDashboardToken(req)) {
    res.status(401).json({ error: 'Please sign in again.' });
    return;
  }
  const input = req.body && typeof req.body === 'object' ? req.body : {};
  if (typeof input.action !== 'string' || !Object.prototype.hasOwnProperty.call(ACTIONS, input.action)) {
    res.status(400).json({ error: 'Unknown action.' });
    return;
  }
  try {
    res.status(200).json(await ACTIONS[input.action](input));
  } catch (err) {
    if (err instanceof BadRequest) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    logError(input.action, err);
    if (isKeyRefused(err)) {
      res.status(503).json({ error: 'Not saved. The website key for Sanity is not allowed to save yet.' });
      return;
    }
    res.status(502).json({ error: 'Something went wrong. Please try again in a moment.' });
  }
};

module.exports._setStripeClient = (client) => { stripeClient = client; };
module.exports._setMailer = setMailer;
