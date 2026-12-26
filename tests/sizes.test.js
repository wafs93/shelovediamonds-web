const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadStorefront } = require('./_browser');

test('only bracelets and bangles show sizes', () => {
  const { get } = loadStorefront();
  const count = (category) => get(`productSizes({ category: ${JSON.stringify(category)}, sizes: ['15cm', '16cm'] }).length`);
  for (const c of ['Bracelets', 'Bangles', 'bangle ']) assert.equal(count(c), 2, c);
  for (const c of ['Earrings', 'Cufflinks', 'Necklaces', '', null]) assert.equal(count(c), 0, String(c));
  assert.equal(get("productSizes({ category: 'Bangles' }).length"), 0);
});

test('the product page uses the shared size rule', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'product.html'), 'utf8');
  assert.match(html, /const sizes = productSizes\(product\)/);
  assert.doesNotMatch(html, /product\.sizes/);
});
