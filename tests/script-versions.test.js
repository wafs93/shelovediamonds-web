const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const pages = fs.readdirSync(root).filter((f) => f.endsWith('.html') && f !== 'admin.html');

test('every page loads products.js, nav.js and cart.js with one shared cache version', () => {
  const versions = new Set();
  for (const page of pages) {
    const html = fs.readFileSync(path.join(root, page), 'utf8');
    for (const file of ['products', 'nav', 'cart']) {
      const tags = [...html.matchAll(new RegExp(`<script src="(?:\\./)?js/${file}\\.js(\\?v=(\\d+))?"`, 'g'))];
      assert.equal(tags.length, 1, `${page} loads js/${file}.js once`);
      assert.ok(tags[0][2], `${page}: js/${file}.js has a ?v= version`);
      versions.add(tags[0][2]);
    }
  }
  // The business dashboard has no shop header or bag, only the product rules
  versions.add(fs.readFileSync(path.join(root, 'admin.html'), 'utf8').match(/\/js\/products\.js\?v=(\d+)/)[1]);
  assert.deepEqual([...versions], ['20270110'], 'one version across all pages, newer than the old files');
});
