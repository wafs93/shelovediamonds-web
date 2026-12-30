const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.DASHBOARD_SECRET = 'test-dashboard-secret-0123456789abcdef';
const { createToken } = require('../api/_lib/dashboard-auth');
const handler = require('../api/admin');
const store = require('../api/_lib/admin-store');
const { buildStatusEmail } = require('../api/_lib/status-email');

const ID = 'cs_live_abc123';
const session = (over = {}) => ({
  id: ID, status: 'complete', payment_status: 'paid', created: 1798464897, currency: 'gbp', amount_total: 4500,
  payment_intent: { id: 'pi_3Test99abcd', latest_charge: { amount_refunded: 0 } },
  customer_details: { name: 'Ada Obi', email: 'Ada@Example.com', phone: '+447700900123' },
  collected_information: { shipping_details: { name: 'Ada Obi', address: { line1: '1 High St', city: 'London', postal_code: 'E1 6AN', country: 'GB' } } },
  line_items: { data: [{ description: 'Necklace', quantity: 1, amount_total: 4500, price: { product: 'prod_1' } }] },
  ...over,
});

async function call(body, { token = createToken(process.env.DASHBOARD_SECRET).token, sessions = [session()], sanity = 200, records = {}, mailFails = false, method = 'POST' } = {}) {
  process.env.SANITY_API_TOKEN = 'tok';
  process.env.ZOHO_SMTP_USER = 'info@shelovediamonds.co.uk';
  const mutations = []; const sent = []; const stripeCalls = [];
  handler._setStripeClient({
    checkout: { sessions: {
      list: async (p) => { stripeCalls.push(p); return { data: sessions, has_more: false }; },
      retrieve: async (id) => { stripeCalls.push(id); const s = sessions.find((x) => x.id === id); if (!s) throw Object.assign(new Error('x'), { code: 'resource_missing' }); return s; },
    } },
    products: { list: async () => ({ data: [{ id: 'prod_1', name: 'ABAYO Infinity Necklace', metadata: { options: 'White Gold · M — "Ada"' } }] }) },
  });
  handler._setMailer({ sendMail: async (m) => { if (mailFails) throw new Error('smtp'); sent.push(m); } });
  const realFetch = global.fetch;
  global.fetch = async (url, opts = {}) => {
    assert.equal(opts.headers.Authorization, 'Bearer tok');
    if (sanity !== 200) return { ok: false, status: sanity };
    if (url.includes('/mutate/') && !url.includes('dryRun')) mutations.push(...JSON.parse(opts.body).mutations);
    return { ok: true, status: 200, json: async () => ({ result: records }) };
  };
  const realError = console.error; const logs = [];
  console.error = (...a) => logs.push(a.join(' '));
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  try { await handler({ method, headers: token ? { 'x-dashboard-key': token } : {}, body }, res); } finally { global.fetch = realFetch; console.error = realError; }
  return { res, mutations, sent, stripeCalls, logs };
}

test('admin: every action is refused without a valid, unexpired token, before anything is read', async () => {
  const expired = createToken(process.env.DASHBOARD_SECRET, Date.now() - 13 * 3600e3).token;
  const forged = createToken('another-secret-another-secret-another').token;
  for (const token of [null, 'nonsense', expired, forged]) {
    for (const action of ['load', 'order.update', 'order.note', 'customer.note', 'enquiry.update', 'enquiry.note', 'nope']) {
      const r = await call({ action, id: ID, status: 'Shipped', text: 'x' }, { token });
      assert.equal(r.res.code, 401);
      assert.equal(r.stripeCalls.length + r.mutations.length + r.sent.length, 0);
    }
  }
  assert.equal((await call({}, { method: 'GET' })).res.code, 405);
  assert.equal((await call({ action: 'constructor' })).res.code, 400);
});

test('admin: orders come from Stripe with options, engraving, address and saved status', async () => {
  const { res, stripeCalls } = await call({ action: 'load' }, { records: { orders: [{ sessionId: ID, status: 'Shipped', trackingNumber: 'RM1', notes: [{ text: 'hi', at: 't' }] }], customers: [], enquiries: [] } });
  const o = res.body.orders[0];
  assert.equal(stripeCalls[0].status, 'complete');
  assert.equal(res.headers['Cache-Control'], 'no-store');
  assert.equal(o.items[0].name, 'ABAYO Infinity Necklace');
  assert.deepEqual([o.items[0].tone, o.items[0].size, o.items[0].engraving], ['White Gold', 'M', 'Ada']);
  assert.deepEqual([o.email, o.status, o.payment, o.trackingNumber, o.total], ['ada@example.com', 'Shipped', 'Paid', 'RM1', 4500]);
  assert.ok(o.address.includes('E1 6AN'));
  assert.equal(res.body.canSave, true);
});

test('admin: with a key that cannot save, orders still load and saving says why', async () => {
  const { res } = await call({ action: 'load' }, { sanity: 403 });
  assert.equal(res.code, 200);
  assert.equal(res.body.canSave, false);
  assert.equal(res.body.orders[0].status, 'New Order');
  const save = await call({ action: 'order.update', id: ID, status: 'Shipped', notify: true }, { sanity: 403 });
  assert.equal(save.res.code, 200);
  assert.equal(save.sent.length, 1, 'an email the owner asked for still goes out');
  assert.match(save.res.body.warning, /emailed, but the change could not be saved/);
  const quiet = await call({ action: 'order.update', id: ID, status: 'Shipped' }, { sanity: 403 });
  assert.equal(quiet.res.code, 503);
  assert.equal(quiet.sent.length, 0);
  const outage = await call({ action: 'order.update', id: ID, status: 'Shipped', notify: true }, { sanity: 500 });
  assert.equal(outage.res.code, 502);
  assert.equal(outage.sent.length, 0, 'a passing fault is retried, not half done');
});

test('admin: refunds and unpaid orders set the starting status', async () => {
  const load = async (over) => (await call({ action: 'load' }, { sessions: [session(over)] })).res.body.orders[0];
  assert.equal((await load({ payment_status: 'unpaid' })).status, 'Payment Pending');
  const refunded = await load({ payment_intent: { id: 'pi_1', latest_charge: { amount_refunded: 4500 } } });
  assert.deepEqual([refunded.payment, refunded.status], ['Refunded', 'Refunded']);
});

test('admin: the customer is emailed only when asked', async () => {
  const quiet = await call({ action: 'order.update', id: ID, status: 'Shipped', trackingNumber: 'RM1' });
  assert.equal(quiet.res.code, 200);
  assert.equal(quiet.sent.length, 0);
  assert.equal(quiet.mutations[1].patch.set.status, 'Shipped');
  assert.equal(quiet.mutations[0].createIfNotExists._id, `admin.order.${ID}`);
  const loud = await call({ action: 'order.update', id: ID, status: 'Shipped', carrier: 'Royal Mail', trackingNumber: 'RM1', notify: true });
  assert.equal(loud.sent[0].to, 'ada@example.com');
  assert.match(loud.sent[0].text, /Tracking number: RM1 \(Royal Mail\)/);
  const failed = await call({ action: 'order.update', id: ID, status: 'Shipped', notify: true }, { mailFails: true });
  assert.equal(failed.res.body.notified, false);
  assert.match(failed.res.body.warning, /could not be sent/);
  assert.equal(failed.logs.join(' ').includes('ada@'), false);
});

test('admin: a tracking link is saved, emailed, and must be https', async () => {
  const send = (trackingLink) => call({ action: 'order.update', id: ID, status: 'Shipped', trackingNumber: 'RM1', trackingLink, notify: true });
  const ok = await send('www.example.com/track?a=1&b=2');
  assert.equal(ok.mutations[1].patch.set.trackingLink, 'https://www.example.com/track?a=1&b=2');
  assert.match(ok.sent[0].text, /Track your parcel: https:\/\/www\.example\.com/);
  assert.match(ok.sent[0].html, /href="https:\/\/www\.example\.com\/track\?a=1&amp;b=2"/);
  for (const bad of ['javascript:alert(1)', 'http://example.com', 'https://a@example.com', 'not a link']) {
    const r = await send(bad);
    assert.equal(r.res.code, 400, bad);
    assert.equal(r.sent.length + r.mutations.length, 0);
  }
});

test('admin: bad input is refused', async () => {
  for (const [body, code] of [
    [{ action: 'order.update', id: ID, status: 'Lost' }, 400],
    [{ action: 'order.update', id: ID, status: 'New Order', notify: true }, 400],
    [{ action: 'order.update', id: 'cs_live_missing1', status: 'Shipped' }, 404],
    [{ action: 'order.note', id: '../x', text: 'a' }, 400],
    [{ action: 'order.note', id: ID, text: '  ' }, 400],
    [{ action: 'customer.note', email: 'x', text: 'a' }, 400],
    [{ action: 'enquiry.update', id: 'settings', status: 'Resolved' }, 400],
  ]) {
    const r = await call(body);
    assert.equal(r.res.code, code, JSON.stringify(body));
    assert.equal(r.mutations.length, 0);
  }
});

test('admin: private records keep an id the public Sanity API never serves', async () => {
  assert.match(store.orderId(ID), /^admin\./);
  assert.match(store.customerId('ada@example.com'), /^admin\.customer\.[a-f0-9]{40}$/);
  let doc;
  const realFetch = global.fetch;
  global.fetch = async (u, o) => { doc = JSON.parse(o.body).mutations[0].create; return { ok: true }; };
  try { await store.saveEnquiry({ name: 'Ada' }); } finally { global.fetch = realFetch; }
  assert.match(doc._id, /^admin\.enquiry\./);
});

test('status email escapes customer text', () => {
  const { html } = buildStatusEmail({ status: 'Shipped', name: '<b>Ada</b>', orderNumber: 'SLD-1', items: [{ quantity: 1, name: '<i>x', options: '' }], carrier: '', trackingNumber: '<script>' });
  assert.doesNotMatch(html, /<b>Ada|<i>x|<script>/);
});

test('dashboard login: repeated wrong passwords are slowed down', async () => {
  const login = require('../api/dashboard-login');
  process.env.DASHBOARD_PASSWORD = 'right';
  login._resetFailures();
  const attempt = async (password, ip = '1.1.1.1') => { const res = { status(c) { this.code = c; return this; }, json() { return this; } }; await login({ method: 'POST', headers: { 'x-forwarded-for': ip }, body: { password } }, res); return res.code; };
  for (let i = 0; i < 8; i++) assert.equal(await attempt('wrong'), 401);
  assert.equal(await attempt('right'), 429);
  assert.equal(await attempt('right', '2.2.2.2'), 200);
  login._resetFailures();
});

test('admin page: no inline script, not indexed, and no secrets', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
  assert.match(html, /noindex/);
  assert.doesNotMatch(html, /<script>|\son[a-z]+=/);
  assert.ok(fs.readdirSync(path.join(__dirname, '..', 'api')).filter((f) => f.endsWith('.js')).length <= 12, 'Vercel Hobby allows 12 functions');
});
