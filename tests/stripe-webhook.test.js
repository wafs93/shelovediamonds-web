const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const Stripe = require('stripe');

const handler = require('../api/stripe-webhook');
const { parseOptions, buildOrderEmail } = require('../api/_lib/order-email');

const WEBHOOK_SECRET = 'whsec_test_secret_for_unit_tests';
const SESSION_ID = 'cs_test_a1B2c3D4';

const ENV = {
  STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
  STRIPE_SECRET_KEY: 'sk_test_dummy',
  SANITY_API_TOKEN: 'sanity-test-token',
  ZOHO_SMTP_USER: 'info@shelovediamonds.co.uk',
  ZOHO_SMTP_PASS: 'zoho-app-password',
  ORDER_NOTIFY_EMAIL: 'orders@example.com',
};

/* A completed session as retrieved with line items, products and discounts expanded */
function fullSession(overrides = {}) {
  return {
    id: SESSION_ID,
    object: 'checkout.session',
    livemode: true,
    created: Date.UTC(2026, 11, 4, 14, 30) / 1000,
    currency: 'gbp',
    payment_status: 'paid',
    payment_intent: 'pi_3TestPayment',
    amount_subtotal: 44300,
    amount_total: 39870,
    total_details: { amount_discount: 4430, amount_shipping: 0, amount_tax: 0 },
    discounts: [{ coupon: { id: 'co_1', name: '10% off' }, promotion_code: { id: 'promo_1', code: 'SHERRY10' } }],
    customer_details: { name: 'Amara Conteh', email: 'amara@example.com', phone: '+447700900123', address: null },
    collected_information: {
      shipping_details: {
        name: 'Amara Conteh',
        address: { line1: '12 Rose Lane', line2: 'Flat 3', city: 'London', state: '', postal_code: 'E1 6AN', country: 'GB' },
      },
    },
    line_items: {
      data: [
        {
          description: 'Abayo Infinity Bangle',
          quantity: 2,
          amount_subtotal: 35800,
          price: {
            unit_amount: 17900,
            product: { name: 'Abayo Infinity Bangle', description: 'Rose Gold · M', metadata: { productId: 'abayo-infinity', options: 'Rose Gold · M' } },
          },
        },
        {
          description: 'Personalised Name Bracelet',
          quantity: 1,
          amount_subtotal: 8500,
          price: {
            unit_amount: 8500,
            product: { name: 'Personalised Name Bracelet', description: 'White Gold — "Amara <3"', metadata: { options: 'White Gold — "Amara <3"' } },
          },
        },
      ],
    },
    ...overrides,
  };
}

/* ── fakes ── */

function fakeSanity({ failCreate = false } = {}) {
  const docs = new Map();
  let rev = 0;
  const calls = [];
  global.fetch = async (url, opts = {}) => {
    calls.push({ url, opts });
    assert.equal(opts.headers.Authorization, 'Bearer sanity-test-token');
    if (url.includes('/data/doc/')) {
      const id = decodeURIComponent(url.split('/').pop());
      const doc = docs.get(id);
      return { ok: true, status: 200, json: async () => ({ documents: doc ? [doc] : [] }) };
    }
    const { mutations } = JSON.parse(opts.body);
    for (const m of mutations) {
      if (m.create) {
        if (failCreate) return { ok: false, status: 503 };
        if (docs.has(m.create._id)) return { ok: false, status: 409 };
        docs.set(m.create._id, { ...m.create, _rev: `r${++rev}` });
      } else if (m.patch) {
        const doc = docs.get(m.patch.id);
        if (!doc) return { ok: false, status: 404 };
        if (m.patch.ifRevisionID && m.patch.ifRevisionID !== doc._rev) return { ok: false, status: 409 };
        docs.set(m.patch.id, { ...doc, ...m.patch.set, _rev: `r${++rev}` });
      } else if (m.delete) {
        docs.delete(m.delete.id);
      }
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };
  return { docs, calls };
}

function fakeStripe(session = fullSession()) {
  const retrieved = [];
  handler._setStripeClient({
    checkout: {
      sessions: {
        retrieve: async (id, params) => {
          retrieved.push({ id, params });
          return session;
        },
      },
    },
  });
  return retrieved;
}

function fakeMailer({ fail = false } = {}) {
  const sent = [];
  handler._setMailer({
    sendMail: async (msg) => {
      if (fail) throw Object.assign(new Error('Invalid login: 535 Authentication Failed'), { code: 'EAUTH' });
      sent.push(msg);
      return { messageId: '<1@test>' };
    },
  });
  return sent;
}

/* ── request helpers ── */

function event(type = 'checkout.session.completed', object = { id: SESSION_ID, object: 'checkout.session', payment_status: 'paid' }) {
  return { id: 'evt_test_1', object: 'event', type, data: { object } };
}

function signedRequest(payloadObj, { secret = WEBHOOK_SECRET, tamper = false, method = 'POST' } = {}) {
  const payload = JSON.stringify(payloadObj);
  const header = Stripe.webhooks.generateTestHeaderString({ payload, secret });
  const body = tamper ? payload.replace('"paid"', '"PAID"') : payload;
  const req = Readable.from([Buffer.from(body)]);
  req.method = method;
  req.headers = { 'stripe-signature': header, 'content-type': 'application/json' };
  return req;
}

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: undefined,
    setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}

async function deliver(req) {
  const res = mockRes();
  await handler(req, res);
  return res;
}

/* Captures console output so tests can check nothing sensitive is logged */
function captureLogs() {
  const lines = [];
  const original = { error: console.error, warn: console.warn };
  console.error = (...a) => lines.push(a.join(' '));
  console.warn = (...a) => lines.push(a.join(' '));
  return { lines, restore: () => Object.assign(console, original) };
}

const realFetch = global.fetch;
const savedEnv = {};
test.beforeEach(() => {
  for (const [k, v] of Object.entries(ENV)) {
    savedEnv[k] = process.env[k];
    process.env[k] = v;
  }
});
test.afterEach(() => {
  for (const k of Object.keys(ENV)) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  global.fetch = realFetch;
  handler._setStripeClient(null);
  handler._setMailer(null);
});

/* ── signature and event filtering ── */

test('a paid checkout.session.completed sends one email to ORDER_NOTIFY_EMAIL from the Zoho account', async () => {
  const { docs } = fakeSanity();
  const retrieved = fakeStripe();
  const sent = fakeMailer();

  const res = await deliver(signedRequest(event()));
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { received: true });

  assert.equal(retrieved.length, 1);
  assert.equal(retrieved[0].id, SESSION_ID);
  assert.deepEqual(retrieved[0].params.expand, ['line_items', 'line_items.data.price.product', 'discounts.promotion_code', 'discounts.coupon']);

  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'orders@example.com');
  assert.deepEqual(sent[0].from, { name: 'SheLoveDiamonds Orders', address: 'info@shelovediamonds.co.uk' });
  assert.equal(sent[0].replyTo, 'amara@example.com');
  assert.equal(sent[0].subject, 'New order £398.70 from Amara Conteh');

  assert.equal(docs.get(`orderNotification.${SESSION_ID}`).status, 'sent');
});

test('a bad, missing or wrong-secret signature gets 400 and nothing else happens', async () => {
  const { calls } = fakeSanity();
  const retrieved = fakeStripe();
  const sent = fakeMailer();
  const logs = captureLogs();
  try {
    assert.equal((await deliver(signedRequest(event(), { tamper: true }))).statusCode, 400);
    assert.equal((await deliver(signedRequest(event(), { secret: 'whsec_someone_else' }))).statusCode, 400);
    const unsigned = signedRequest(event());
    delete unsigned.headers['stripe-signature'];
    assert.equal((await deliver(unsigned)).statusCode, 400);
  } finally {
    logs.restore();
  }
  assert.equal(calls.length, 0);
  assert.equal(retrieved.length, 0);
  assert.equal(sent.length, 0);
});

test('other event types and unpaid sessions are acknowledged with 200 and ignored', async () => {
  const { calls } = fakeSanity();
  const retrieved = fakeStripe();
  const sent = fakeMailer();

  for (const e of [
    event('payment_intent.succeeded', { id: 'pi_1', object: 'payment_intent' }),
    event('checkout.session.expired', { id: SESSION_ID, object: 'checkout.session', payment_status: 'unpaid' }),
    event('checkout.session.async_payment_succeeded'),
    event('checkout.session.completed', { id: SESSION_ID, object: 'checkout.session', payment_status: 'unpaid' }),
  ]) {
    const res = await deliver(signedRequest(e));
    assert.equal(res.statusCode, 200, e.type);
    assert.deepEqual(res.body, { received: true });
  }
  assert.equal(calls.length, 0);
  assert.equal(retrieved.length, 0);
  assert.equal(sent.length, 0);
});

test('a fully discounted order (no_payment_required) is still emailed', async () => {
  fakeSanity();
  fakeStripe(fullSession({ payment_status: 'no_payment_required', amount_total: 0 }));
  const sent = fakeMailer();
  const res = await deliver(signedRequest(event('checkout.session.completed', { id: SESSION_ID, payment_status: 'no_payment_required' })));
  assert.equal(res.statusCode, 200);
  assert.equal(sent.length, 1);
});

test('only POST is accepted', async () => {
  const res = await deliver(signedRequest(event(), { method: 'GET' }));
  assert.equal(res.statusCode, 405);
});

test('body parsing is turned off for this route so the raw body can be verified', () => {
  assert.deepEqual(handler.config, { api: { bodyParser: false } });
});

/* ── send once ── */

test('Stripe retrying the same event sends the email only once', async () => {
  fakeSanity();
  const retrieved = fakeStripe();
  const sent = fakeMailer();

  const first = await deliver(signedRequest(event()));
  const retry = await deliver(signedRequest(event()));
  const another = await deliver(signedRequest({ ...event(), id: 'evt_test_2' })); // same session, new event id

  assert.equal(first.statusCode, 200);
  assert.equal(retry.statusCode, 200);
  assert.deepEqual(retry.body, { received: true, duplicate: true });
  assert.equal(another.statusCode, 200);
  assert.equal(sent.length, 1);
  assert.equal(retrieved.length, 1, 'a duplicate does not even fetch the session');
});

test('two deliveries arriving together send once; the second is told to retry later', async () => {
  fakeSanity();
  fakeStripe();
  const sent = [];
  let release;
  let entered;
  const gate = new Promise((r) => { release = r; });
  const sending = new Promise((r) => { entered = r; });
  handler._setMailer({ sendMail: async (msg) => { entered(); await gate; sent.push(msg); } });

  const first = deliver(signedRequest(event()));
  await sending; // the first delivery holds the marker and is mid-send
  const second = await deliver(signedRequest(event()));
  release();
  assert.equal((await first).statusCode, 200);

  assert.equal(second.statusCode, 409, 'not 2xx, so Stripe retries and then sees it was sent');
  assert.equal(sent.length, 1);
  const retry = await deliver(signedRequest(event()));
  assert.deepEqual(retry.body, { received: true, duplicate: true });
  assert.equal(sent.length, 1);
});

test('when the email fails, the marker is removed and Stripe gets a 500, so its retry sends it', async () => {
  const { docs } = fakeSanity();
  fakeStripe();
  fakeMailer({ fail: true });
  const logs = captureLogs();
  let res;
  try {
    res = await deliver(signedRequest(event()));
  } finally {
    logs.restore();
  }
  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.body, { error: 'Temporary error' }, 'no error details in the response');
  assert.equal(docs.size, 0);

  const sent = fakeMailer();
  const retry = await deliver(signedRequest(event()));
  assert.equal(retry.statusCode, 200);
  assert.equal(sent.length, 1);
});

test('a marker left "sending" by a crashed attempt is taken over after 5 minutes', async () => {
  const { docs } = fakeSanity();
  const id = `orderNotification.${SESSION_ID}`;
  docs.set(id, { _id: id, _rev: 'old', status: 'sending', claimedAt: new Date(Date.now() - 6 * 60 * 1000).toISOString() });
  fakeStripe();
  const sent = fakeMailer();

  const res = await deliver(signedRequest(event()));
  assert.equal(res.statusCode, 200);
  assert.equal(sent.length, 1);
  assert.equal(docs.get(id).status, 'sent');

  // A recent "sending" marker is left alone
  docs.set(id, { _id: id, _rev: 'new', status: 'sending', claimedAt: new Date().toISOString() });
  assert.equal(await handler._claimOrder(SESSION_ID), 'in_progress');
});

test('the send-once marker id contains a dot, so the public dataset API cannot read it', async () => {
  const { docs } = fakeSanity();
  fakeStripe();
  fakeMailer();
  await deliver(signedRequest(event()));
  const [id] = docs.keys();
  assert.equal(id, `orderNotification.${SESSION_ID}`);
  assert.deepEqual(Object.keys(docs.get(id)).sort(), ['_id', '_rev', '_type', 'claimedAt', 'sentAt', 'sessionId', 'status'], 'no customer data stored');
});

/* ── errors and configuration ── */

test('if the send-once check is unavailable, nothing is sent and Stripe is asked to retry', async () => {
  fakeSanity({ failCreate: true });
  const retrieved = fakeStripe();
  const sent = fakeMailer();
  const logs = captureLogs();
  let res;
  try {
    res = await deliver(signedRequest(event()));
  } finally {
    logs.restore();
  }
  assert.equal(res.statusCode, 500);
  assert.equal(retrieved.length, 0);
  assert.equal(sent.length, 0);
});

test('missing configuration gets a 500 that names only the missing variables in the log', async () => {
  fakeSanity();
  fakeStripe();
  const sent = fakeMailer();
  delete process.env.ZOHO_SMTP_PASS;
  delete process.env.ORDER_NOTIFY_EMAIL;
  const logs = captureLogs();
  let res;
  try {
    res = await deliver(signedRequest(event()));
  } finally {
    logs.restore();
  }
  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.body, { error: 'Webhook not configured' });
  assert.equal(sent.length, 0);
  assert.match(logs.lines.join('\n'), /missing environment variables: ZOHO_SMTP_PASS, ORDER_NOTIFY_EMAIL/);

  delete process.env.STRIPE_WEBHOOK_SECRET;
  const logs2 = captureLogs();
  try {
    assert.equal((await deliver(signedRequest(event()))).statusCode, 500);
  } finally {
    logs2.restore();
  }
});

test('logs and responses never contain customer details or credentials', async () => {
  fakeSanity();
  fakeStripe();
  fakeMailer({ fail: true });
  const logs = captureLogs();
  let res;
  try {
    res = await deliver(signedRequest(event()));
  } finally {
    logs.restore();
  }
  const out = logs.lines.join('\n') + JSON.stringify(res.body);
  assert.match(logs.lines.join('\n'), /sending order email: EAUTH/);
  for (const secret of ['amara@example.com', '+447700900123', 'Rose Lane', 'Amara Conteh', ENV.ZOHO_SMTP_PASS, ENV.SANITY_API_TOKEN, WEBHOOK_SECRET]) {
    assert.equal(out.includes(secret), false, secret);
  }
});

/* ── email content ── */

test('email body: date, payment link, every item with options, totals, promotion, customer and address', () => {
  const { text, html, subject } = buildOrderEmail(fullSession());
  assert.equal(subject, 'New order £398.70 from Amara Conteh');

  assert.match(text, /Order date: Friday,? 4 December 2026 at 14:30/);
  assert.match(text, /Stripe payment: pi_3TestPayment/);
  assert.match(text, /View in Stripe: https:\/\/dashboard\.stripe\.com\/payments\/pi_3TestPayment/);

  assert.match(text, /1\. Abayo Infinity Bangle\n   Gold tone: Rose Gold\n   Size: M\n   Engraving: -\n   Quantity: 2\n   Price: £358\.00 \(2 x £179\.00\)/);
  assert.match(text, /2\. Personalised Name Bracelet\n   Gold tone: White Gold\n   Size: -\n   Engraving: "Amara <3"\n   Quantity: 1\n   Price: £85\.00/);

  assert.match(text, /Subtotal: £443\.00\nPromotion code: SHERRY10\nDiscount: -£44\.30\nDelivery: Free\nTotal paid: £398\.70/);
  assert.match(text, /Name: Amara Conteh\nEmail: amara@example\.com\nPhone: \+447700900123/);
  assert.match(text, /DELIVERY ADDRESS\nAmara Conteh\n12 Rose Lane\nFlat 3\nLondon\nE1 6AN\nGB/);

  assert.match(html, /<a href="https:\/\/dashboard\.stripe\.com\/payments\/pi_3TestPayment">pi_3TestPayment<\/a>/);
  assert.match(html, /&ldquo;Amara &lt;3&rdquo;/, 'customer text is escaped in the HTML');
  assert.doesNotMatch(html, /Amara <3/);
});

test('email: test-mode link, older shipping_details field, no discount, no promotion', () => {
  const session = fullSession({
    livemode: false,
    discounts: [],
    total_details: { amount_discount: 0, amount_shipping: 0 },
    amount_total: 44300,
    collected_information: null,
    shipping_details: { name: 'Sia Kamara', address: { line1: '1 High St', city: 'Leeds', postal_code: 'LS1 1AA', country: 'GB' } },
  });
  const { text, subject } = buildOrderEmail(session);
  assert.equal(subject, 'New order £443.00 from Sia Kamara');
  assert.match(text, /https:\/\/dashboard\.stripe\.com\/test\/payments\/pi_3TestPayment/);
  assert.doesNotMatch(text, /Promotion code|Discount/);
  assert.match(text, /DELIVERY ADDRESS\nSia Kamara\n1 High St\nLeeds\nLS1 1AA\nGB/);
});

test('a customer name cannot add lines to the subject', () => {
  const session = fullSession({ collected_information: null, customer_details: { name: 'Eve\r\nBcc: x@evil.test', email: 'e@x.test' } });
  const { subject } = buildOrderEmail(session);
  assert.equal(subject, 'New order £398.70 from Eve Bcc: x@evil.test');
  assert.doesNotMatch(subject, /[\r\n]/);
});

test('bag option labels split into gold tone, size and engraving', () => {
  assert.deepEqual(parseOptions('Rose Gold'), { tone: 'Rose Gold', size: '', engraving: '' });
  assert.deepEqual(parseOptions('Rose Gold · M'), { tone: 'Rose Gold', size: 'M', engraving: '' });
  assert.deepEqual(parseOptions('Rose Gold · M — "Amara"'), { tone: 'Rose Gold', size: 'M', engraving: 'Amara' });
  assert.deepEqual(parseOptions('White Gold — "Mum · Always"'), { tone: 'White Gold', size: '', engraving: 'Mum · Always' });
  assert.deepEqual(parseOptions('Yellow Gold · Size 7'), { tone: 'Yellow Gold', size: '7', engraving: '' });
  assert.deepEqual(parseOptions('17cm'), { tone: '', size: '17cm', engraving: '' });
  assert.deepEqual(parseOptions('Default'), { tone: '', size: '', engraving: '' });
  assert.deepEqual(parseOptions(''), { tone: '', size: '', engraving: '' });
});

test('README documents the new environment variables', () => {
  const readme = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
  for (const name of ['STRIPE_WEBHOOK_SECRET', 'ZOHO_SMTP_USER', 'ZOHO_SMTP_PASS', 'ORDER_NOTIFY_EMAIL']) {
    assert.match(readme, new RegExp(`\\| \`${name}\` \\|`), name);
  }
});

test('email: a Nigerian order says the rider fee is not paid yet', () => {
  const session = fullSession({
    collected_information: null,
    total_details: { amount_discount: 0, amount_shipping: 0 },
    shipping_details: { name: 'Ada Obi', address: { line1: '5 Allen Avenue', city: 'Ikeja', state: 'Lagos', country: 'NG' } },
  });
  const { text, html } = buildOrderEmail(session);
  for (const body of [text, html]) {
    assert.match(body, /NOT PAID YET\. Confirm the rider fee/);
  }
  assert.doesNotMatch(text, /Delivery: Free/);
});
