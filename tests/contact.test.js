const test = require('node:test');
const assert = require('node:assert/strict');
const handler = require('../api/contact');

async function call(over = {}, fail = false) {
  Object.assign(process.env, { ZOHO_SMTP_USER: 'info@shelovediamonds.co.uk', ZOHO_SMTP_PASS: 'x', ORDER_NOTIFY_EMAIL: 'orders@example.com' });
  const sent = [];
  handler._resetLimits();
  handler._setMailer({ sendMail: async (m) => { if (fail) throw new Error('smtp'); sent.push(m); } });
  const res = { setHeader() {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  const body = { firstName: 'Ada', lastName: 'Obi', email: 'ada@example.com', type: 'order', message: 'Hello\nthere <b>', ...over };
  await handler({ method: 'POST', headers: {}, body }, res);
  return { res, sent };
}

test('contact message is emailed to the shop and replies go to the customer', async () => {
  const { res, sent } = await call();
  assert.equal(res.code, 200);
  assert.equal(sent[0].to, 'orders@example.com');
  assert.equal(sent[0].replyTo, 'ada@example.com');
  assert.equal(sent[0].subject, 'Website message from Ada Obi: Order Enquiry');
  assert.match(sent[0].text, /Hello\nthere/);
  assert.doesNotMatch(sent[0].html, /<b>/);
});

test('contact: incomplete messages are refused, and a failed send is reported', async () => {
  for (const over of [{ firstName: '', lastName: '' }, { email: 'x' }, { message: ' ' }]) {
    const { res, sent } = await call(over);
    assert.equal(res.code, 400);
    assert.equal(sent.length, 0);
  }
  assert.equal((await call({}, true)).res.code, 502);
});
