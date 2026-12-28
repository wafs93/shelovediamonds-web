const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadStorefront } = require('./_browser');

test('an unpriced piece with the badge "Coming soon" says so and cannot be bought', () => {
  const { get } = loadStorefront();
  const p = { id: 'x', name: 'X', price: null, badge: 'Coming Soon' };
  assert.equal(get('productBadge')(p), 'Coming soon');
  assert.equal(get('productPriceLabel')(p), '');
  assert.equal(get('addToCart')(p, 'Default'), false);
  assert.equal(get('productBadge')({ ...p, badge: 'New' }), 'Sold out');
});

test('site photos are used only when Sanity has none, and every file exists', () => {
  const { get } = loadStorefront({ files: ['sanity-client.js'], globals: {} });
  const photos = get('SITE_PHOTOS');
  for (const [slug, files] of Object.entries(photos)) {
    assert.equal(get('productPhotos')({ slug }).mainImage, files[0]);
    assert.equal(get('productPhotos')({ slug, mainImage: 'u.jpg' }).mainImage, 'u.jpg');
    for (const f of files) assert.ok(fs.existsSync(path.join(__dirname, '..', f)), f);
  }
  assert.equal(get('productPhotos')({ slug: 'other' }).mainImage, '');
});
