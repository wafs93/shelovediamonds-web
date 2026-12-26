const test = require('node:test');
const assert = require('node:assert/strict');
const handler = require('../api/bulk-enquiry');

const ENV = { ZOHO_SMTP_USER: 'info@shelovediamonds.co.uk', ZOHO_SMTP_PASS: 'x', ORDER_NOTIFY_EMAIL: 'orders@example.com' };
const good = (over = {}) => ({
  name: 'Ada Obi', email: 'ada@example.com', phone: '+234 800 000 0000', country: 'Nigeria',
  pieces: [{ name: 'Halo Stud Earrings', tone: 'Rose Gold', quantity: 100 }, { name: 'Name Bangle', quantity: 200 }], ...over,
});

async function call(body, { method = 'POST', fail = false } = {}) {
  Object.assign(process.env, ENV);
  const sent = [];
  handler._setMailer({ sendMail: async (m) => { if (fail) throw new Error('smtp'); sent.push(m); } });
  const res = { setHeader() {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  await handler({ method, headers: { 'x-forwarded-for': '1.2.3.4' }, body }, res);
  return { res, sent };
}
test.beforeEach(() => handler._resetLimits());

test('bulk request is emailed to the shop and replies go to the customer', async () => {
  const { res, sent } = await call(good());
  assert.equal(res.code, 200);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'orders@example.com');
  assert.equal(sent[0].replyTo, 'ada@example.com');
  assert.equal(sent[0].subject, 'Bulk order request: 300 pieces from Ada Obi');
  assert.match(sent[0].text, /100 x Halo Stud Earrings \(Rose Gold\)\n200 x Name Bangle\nTotal pieces: 300/);
});

test('bad bulk requests are refused and not emailed', async () => {
  const bad = [{ name: '' }, { email: 'nope' }, { email: 'a@b.com,c@d.com' }, { phone: '12' }, { country: '' }, { neededBy: 'soon' }, { pieces: [] },
    { pieces: [{ name: '', quantity: 5 }] }, { pieces: [null] }, ...[0, -1, 1.5, 'x', 1e9].map((quantity) => ({ pieces: [{ name: 'A', quantity }] }))];
  for (const over of bad) {
    const { res, sent } = await call(good(over));
    assert.equal(res.code, 400, JSON.stringify(over));
    assert.equal(sent.length, 0);
  }
  assert.equal((await call(good(), { method: 'GET' })).res.code, 405);
  assert.equal((await call('not json')).res.code, 400);
});

test('customer text cannot add subject lines or HTML', async () => {
  const { sent } = await call(good({ name: 'Eve\r\nBcc: x@y.z', notes: '<img src=x>' }));
  assert.doesNotMatch(sent[0].subject, /[\r\n]/);
  assert.doesNotMatch(sent[0].html, /<img/);
});

test('bots, repeat senders and mail failures', async () => {
  assert.equal((await call(good({ website: 'spam' }))).sent.length, 0);
  assert.equal((await call(good(), { fail: true })).res.code, 502);
  for (let i = 0; i < 4; i += 1) assert.equal((await call(good())).res.code, 200);
  assert.equal((await call(good())).res.code, 429);
});
