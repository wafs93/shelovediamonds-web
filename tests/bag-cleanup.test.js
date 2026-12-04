const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadStorefront } = require('./_browser');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

// What fetchSanityProducts returns: id is the Sanity productId (else the slug)
const LIVE = [
  { id: 'abayo-bangle-rose', slug: 'abayo-bangle', name: 'Abayo Bangle', price: 179, inStock: true },
  { id: 'eternal-studs', slug: 'eternal-studs', name: 'Eternal Studs', price: 95, inStock: true },
];

const item = (id, name, quantity = 1) => ({ key: `${id}-Rose Gold`, id, name, variant: 'Rose Gold', price: 120, quantity });

const STALE_BAG = [
  item('abayo-infinity', 'Abayo Infinity Bangle', 2),
  item('abayo-rainbow', 'Abayo Infinity Rainbow Bangle'),
  item('abayo-bangle-rose', 'Abayo Bangle'), // matches a live productId
  item('eternal-studs', 'Eternal Studs', 3), // matches a live slug
];

function liveShop({ cart = STALE_BAG, products = LIVE } = {}) {
  const shop = loadStorefront({ cart, globals: { fetchSanityProducts: async () => products } });
  const count = { style: {}, textContent: '' };
  shop.elements['cart-count'] = count;
  return { ...shop, count };
}

const ids = (list) => Array.from(list, (i) => i.id);

test('once live products load, bag items from the old catalogue are removed and the count updates', async () => {
  const shop = liveShop();
  const removed = await shop.get('cleanUpRetiredCartItems()');

  assert.deepEqual(ids(removed), ['abayo-infinity', 'abayo-rainbow']);
  assert.deepEqual(ids(shop.savedCart()), ['abayo-bangle-rose', 'eternal-studs']);
  assert.equal(shop.count.textContent, 4, 'bag count is 1 + 3 after pruning');
  assert.equal(shop.count.style.display, 'flex');
});

test('a bag item is kept when its id matches either a live productId or a live slug', async () => {
  const shop = liveShop({ cart: [item('abayo-bangle', 'By slug'), item('abayo-bangle-rose', 'By productId')] });
  assert.equal((await shop.get('cleanUpRetiredCartItems()')).length, 0);
  assert.equal(shop.savedCart().length, 2);
});

test('the bag count is hidden when every item was stale', async () => {
  const shop = liveShop({ cart: [item('abayo-infinity', 'Abayo Infinity Bangle')] });
  await shop.get('cleanUpRetiredCartItems()');
  assert.deepEqual(shop.savedCart(), []);
  assert.equal(shop.count.style.display, 'none');
});

test('nothing is removed when Sanity is unreachable or empty (the local fallback is not trusted)', async () => {
  for (const products of [null, []]) {
    const shop = liveShop({ products });
    assert.equal((await shop.get('cleanUpRetiredCartItems()')).length, 0);
    assert.equal(shop.savedCart().length, STALE_BAG.length);
  }
  // No sanity-client.js on the page at all
  const bare = loadStorefront({ cart: STALE_BAG });
  assert.equal((await bare.get('cleanUpRetiredCartItems()')).length, 0);
  assert.equal(bare.savedCart().length, STALE_BAG.length);
});

test('a failing products request never breaks the page or empties the bag', async () => {
  const shop = loadStorefront({
    cart: STALE_BAG,
    globals: { fetchSanityProducts: async () => { throw new Error('network down'); }, console: { warn() {}, log() {}, error() {} } },
  });
  assert.equal((await shop.get('cleanUpRetiredCartItems()')).length, 0);
  assert.equal(shop.savedCart().length, STALE_BAG.length);
});

test('nav.js starts the clean-up by itself, so it runs on every page, once', async () => {
  let calls = 0;
  const shop = loadStorefront({
    cart: STALE_BAG,
    globals: { fetchSanityProducts: async () => { calls += 1; return LIVE; } },
  });
  // Started by nav.js on load: the page never called it
  await shop.get('sldRetiredCartCleanup');
  assert.deepEqual(ids(shop.savedCart()), ['abayo-bangle-rose', 'eternal-studs']);
  // A page awaiting it later gets the same result, with no second request
  assert.deepEqual(ids(await shop.get('cleanUpRetiredCartItems()')), ['abayo-infinity', 'abayo-rainbow']);
  assert.equal(calls, 1);
});

test('cart page notice names the removed pieces', () => {
  const { get } = loadStorefront();
  const notice = get('retiredItemsNotice');
  assert.equal(notice([]), '');
  assert.equal(notice([item('abayo-infinity', 'Abayo Infinity Bangle')]),
    'Abayo Infinity Bangle is no longer available and has been removed from your bag.');
  assert.equal(notice([item('abayo-infinity', 'Abayo Infinity Bangle'), item('abayo-rainbow', 'Abayo Infinity Rainbow Bangle')]),
    'Abayo Infinity Bangle, Abayo Infinity Rainbow Bangle are no longer available and have been removed from your bag.');
});

test('cart page waits for the clean-up and shows the notice when items were removed', async () => {
  const html = read('cart.html');
  assert.match(html, /<p id="cart-notice" class="cart-notice" role="status" hidden><\/p>\s*<div id="cart-container">/);
  assert.match(html, /const retired = await cleanUpRetiredCartItems\(\);\s*if \(retired\.length\) \{\s*renderCartPage\('cart-container'\);\s*showCartNotice\(retiredItemsNotice\(retired\)\);/);

  const shop = liveShop();
  const el = { textContent: '', hidden: true };
  shop.elements['cart-notice'] = el;
  shop.get('showCartNotice')(shop.get('retiredItemsNotice')(await shop.get('cleanUpRetiredCartItems()')));
  assert.equal(el.hidden, false);
  assert.match(el.textContent, /Abayo Infinity Bangle, Abayo Infinity Rainbow Bangle are no longer available/);
});

test('every page with the nav also loads the Sanity client, so the clean-up can run there', () => {
  for (const file of fs.readdirSync(path.join(__dirname, '..')).filter((f) => f.endsWith('.html'))) {
    const html = read(file);
    if (!/js\/nav\.js/.test(html)) continue;
    assert.match(html, /js\/sanity-client\.js[\s\S]*js\/products\.js[\s\S]*js\/nav\.js/, `${file}: sanity-client.js, then products.js, before nav.js`);
  }
});
