const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadStorefront } = require('./_browser');

const handler = require('../api/create-checkout-session');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

const SANITY_PRODUCTS = [
  { productId: 'abayo-infinity', slug: 'abayo-infinity', name: 'Abayo Infinity Bangle', price: 149, inStock: true },
  { productId: null, slug: 'name-bracelet', name: 'Personalised Name Bracelet', price: '89.5', inStock: true },
  { productId: 'no-price', slug: 'no-price', name: 'Unpriced Bangle', price: null, inStock: true },
  { productId: 'out-of-stock', slug: 'out-of-stock', name: 'Sold Bangle', price: 120, inStock: false },
];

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

function setup({ sanityOk = true, stripeError = null } = {}) {
  const created = [];
  const sanityUrls = [];
  handler._setStripeClient({
    checkout: {
      sessions: {
        create: async (params) => {
          if (stripeError) throw stripeError;
          created.push(params);
          return { url: 'https://checkout.stripe.com/c/pay/cs_test_123' };
        },
      },
    },
  });
  global.fetch = async (url) => {
    sanityUrls.push(url);
    if (!sanityOk) return { ok: false, status: 503, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ result: SANITY_PRODUCTS }) };
  };
  return { created, sanityUrls };
}

async function call(body, { method = 'POST' } = {}) {
  const res = mockRes();
  await handler({ method, body, headers: {} }, res);
  return res;
}

const realFetch = global.fetch;
test.beforeEach(() => { process.env.STRIPE_SECRET_KEY = 'sk_test_dummy'; });
test.after(() => { global.fetch = realFetch; delete process.env.STRIPE_SECRET_KEY; });

test('builds a GBP session from Sanity prices, ignoring any price the browser sends', async () => {
  const { created, sanityUrls } = setup();
  const res = await call({
    items: [
      { id: 'abayo-infinity', quantity: 2, variant: 'Rose Gold · Size M', price: 0.01 },
      { id: 'name-bracelet', quantity: 1, variant: 'White Gold — "Amara"', unit_amount: 1 },
    ],
  });

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { url: 'https://checkout.stripe.com/c/pay/cs_test_123' });
  assert.match(sanityUrls[0], /^https:\/\/suyafnjq\.api\.sanity\.io\//, 'live API, not the CDN');

  const [params] = created;
  assert.deepEqual(params.line_items, [
    {
      quantity: 2,
      price_data: {
        currency: 'gbp',
        unit_amount: 14900,
        product_data: {
          name: 'Abayo Infinity Bangle',
          description: 'Rose Gold · Size M',
          metadata: { productId: 'abayo-infinity', options: 'Rose Gold · Size M' },
        },
      },
    },
    {
      quantity: 1,
      price_data: {
        currency: 'gbp',
        unit_amount: 8950,
        product_data: {
          name: 'Personalised Name Bracelet',
          description: 'White Gold — "Amara"',
          metadata: { productId: 'name-bracelet', options: 'White Gold — "Amara"' },
        },
      },
    },
  ]);
});

test('session settings: payment mode, UK addresses, one free delivery option, phone, promo codes, URLs', async () => {
  const { created } = setup();
  await call({ items: [{ id: 'abayo-infinity', quantity: 1, variant: 'Default' }] });
  const [params] = created;

  assert.equal(params.mode, 'payment');
  assert.deepEqual(params.shipping_address_collection, { allowed_countries: ['GB'] });
  assert.deepEqual(params.shipping_options, [{
    shipping_rate_data: {
      type: 'fixed_amount',
      fixed_amount: { amount: 0, currency: 'gbp' },
      display_name: 'Free UK Standard Delivery',
    },
  }]);
  assert.deepEqual(params.phone_number_collection, { enabled: true });
  assert.equal(params.allow_promotion_codes, true);
  assert.equal(params.success_url, 'https://www.shelovediamonds.co.uk/success?session_id={CHECKOUT_SESSION_ID}');
  assert.equal(params.cancel_url, 'https://www.shelovediamonds.co.uk/cart');
  assert.equal(params.line_items[0].price_data.product_data.description, undefined, '"Default" is not shown');
});

test('a separate size is added to the description when the variant does not already include it', async () => {
  const { created } = setup();
  await call({ items: [{ id: 'abayo-infinity', quantity: 1, variant: 'Yellow Gold', size: 'L' }] });
  assert.equal(created[0].line_items[0].price_data.product_data.description, 'Yellow Gold · Size L');
});

test('unpriced and out of stock pieces cannot be bought', async () => {
  for (const id of ['no-price', 'out-of-stock']) {
    const { created } = setup();
    const res = await call({ items: [{ id: 'abayo-infinity', quantity: 1 }, { id, quantity: 1 }] });
    assert.equal(res.statusCode, 409, id);
    assert.match(res.body.error, /sold out/);
    assert.equal(created.length, 0, 'no Stripe session for a bag with an unbuyable piece');
  }
});

test('unknown products are rejected', async () => {
  setup();
  const res = await call({ items: [{ id: 'made-up', quantity: 1 }] });
  assert.equal(res.statusCode, 404);
  assert.ok(res.body.error);
});

test('bad requests get clear 4xx JSON errors', async () => {
  setup();
  const get = await call(undefined, { method: 'GET' });
  assert.equal(get.statusCode, 405);
  assert.equal(get.headers.Allow, 'POST');

  for (const body of [null, 'not json', {}, { items: [] }, { items: 'x' },
    { items: [{ quantity: 1 }] },
    { items: [{ id: 'abayo-infinity', quantity: 0 }] },
    { items: [{ id: 'abayo-infinity', quantity: 1.5 }] },
    { items: [{ id: 'abayo-infinity', quantity: 21 }] },
    { items: Array.from({ length: 21 }, () => ({ id: 'abayo-infinity', quantity: 1 })) }]) {
    const res = await call(body);
    assert.equal(res.statusCode, 400, JSON.stringify(body));
    assert.equal(typeof res.body.error, 'string');
  }
});

test('missing key, Sanity outage and Stripe failure return JSON errors without leaking details', async () => {
  const errors = [];
  const realError = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  try {
    setup();
    delete process.env.STRIPE_SECRET_KEY;
    const noKey = await call({ items: [{ id: 'abayo-infinity', quantity: 1 }] });
    assert.equal(noKey.statusCode, 500);
    process.env.STRIPE_SECRET_KEY = 'sk_test_dummy';

    setup({ sanityOk: false });
    const sanityDown = await call({ items: [{ id: 'abayo-infinity', quantity: 1 }] });
    assert.equal(sanityDown.statusCode, 502);

    setup({ stripeError: Object.assign(new Error('Invalid API Key provided: sk_test_***'), { type: 'StripeAuthenticationError' }) });
    const stripeDown = await call({ items: [{ id: 'abayo-infinity', quantity: 1 }] });
    assert.equal(stripeDown.statusCode, 502);
    assert.doesNotMatch(stripeDown.body.error, /API Key|sk_/);
  } finally {
    console.error = realError;
  }
  assert.equal(errors.length, 3);
});

test('no Stripe secret key appears in any client file', () => {
  for (const file of ['js/cart.js', 'js/nav.js', 'js/products.js', 'cart.html', 'checkout.html', 'success.html']) {
    assert.doesNotMatch(read(file), /sk_(live|test)_|STRIPE_SECRET_KEY/, file);
  }
});

test('cart: Checkout posts ids, quantities and options only (no prices) to the session API', () => {
  const { get } = loadStorefront({
    cart: [{ key: 'a-Rose', id: 'abayo-infinity', name: 'Abayo', variant: 'Rose Gold', price: 149, quantity: 2, image: '' }],
  });
  const payload = get('checkoutPayload(getCart())');
  assert.deepEqual(JSON.parse(JSON.stringify(payload)), {
    country: 'GB',
    items: [{ id: 'abayo-infinity', quantity: 2, variant: 'Rose Gold' }],
  });
  const cartJs = read('js/cart.js');
  assert.match(cartJs, /fetch\('\/api\/create-checkout-session'/);
  assert.match(cartJs, /window\.location\.href = data\.url/);
  assert.match(cartJs, />\s*Order via WhatsApp\s*</);
});

test('cart: the WhatsApp order message has no emoji and the whole text is URL-encoded', () => {
  const { get } = loadStorefront({
    cart: [{ key: 'n', id: 'name-bracelet', name: 'Name Bracelet', variant: 'White Gold — "Amara" & co', price: 89, quantity: 1, image: '' }],
  });
  const message = get('whatsappOrderMessage(getCart())');
  assert.doesNotMatch(message, /\p{Extended_Pictographic}/u);
  assert.match(message, /Name Bracelet \(White Gold — "Amara" & co\) x1: £89/);

  const url = get('whatsappOrderUrl(getCart())');
  assert.ok(url.startsWith('https://wa.me/447438451109?text='));
  const text = url.split('?text=')[1];
  assert.doesNotMatch(text, /[\s&"#\n]/, 'nothing left unencoded');
  assert.equal(decodeURIComponent(text), message);

  assert.doesNotMatch(read('checkout.html'), /\p{Extended_Pictographic}/u, 'the checkout page message has no emoji either');
});

test('Nigeria: checkout takes Nigerian addresses only and says the rider fee is separate', async () => {
  const { created } = setup();
  const res = await call({ country: 'NG', items: [{ id: 'abayo-infinity', quantity: 1 }] });
  assert.equal(res.statusCode, 200);
  const [params] = created;
  assert.deepEqual(params.shipping_address_collection, { allowed_countries: ['NG'] });
  assert.equal(params.shipping_options.length, 1);
  const rate = params.shipping_options[0].shipping_rate_data;
  assert.equal(rate.fixed_amount.amount, 0);
  assert.equal(rate.display_name, 'Nigeria delivery (rider fee paid separately)');
  assert.match(params.custom_text.submit.message, /not included in this payment/);
});

test('an unsupported delivery country is refused', async () => {
  for (const country of ['US', 'ng', '', {}]) {
    const { created } = setup();
    const res = await call({ country, items: [{ id: 'abayo-infinity', quantity: 1 }] });
    assert.equal(res.statusCode, 400);
    assert.equal(created.length, 0);
  }
});

test('Nigeria: the bag sends the country and the WhatsApp message does not promise free delivery', () => {
  const { get } = loadStorefront({
    cart: [{ key: 'a', id: 'abayo-infinity', name: 'Abayo', variant: 'Default', price: 149, quantity: 1, image: '' }],
  });
  get("setDeliveryCountry('NG')");
  assert.equal(get('checkoutPayload(getCart())').country, 'NG');
  const message = get('whatsappOrderMessage(getCart())');
  assert.match(message, /Delivery: Nigeria \(rider fee to be confirmed\)\nTotal before delivery: £149/);
  assert.doesNotMatch(message, /Free/);
});
