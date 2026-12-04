const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const handler = (html, name) => {
  const m = html.match(new RegExp(`window\\.${name} = function\\(\\) \\{([\\s\\S]*?)\\n\\s*\\};`));
  assert.ok(m, `${name} not found`);
  return m[1].trim();
};

test('Buy Now adds the selection to the bag exactly like Add to Bag, then goes to the cart', () => {
  const html = read('product.html');
  const buyNow = handler(html, 'handleBuyNow');
  const addToBag = handler(html, 'handleAddToCart');

  assert.equal(buyNow, "if (addSelectionToBag()) window.location.href = '/cart.html';");
  assert.equal(buyNow, addToBag, 'same validation, same bag item, same destination');
});

test('Buy Now shares the Add to Bag validation: size, engraving and sold out', () => {
  const html = read('product.html');
  const body = html.slice(html.indexOf('const addSelectionToBag = () => {'), html.indexOf('window.handleAddToCart'));
  assert.match(body, /if \(soldOut\) return false;/);
  assert.match(body, /if \(!requireSize\(\)\) return false;/);
  assert.match(body, /showToast\('Please enter a name to engrave'\);[\s\S]*?return false;/);
  assert.match(body, /return addToCart\(product, variantLabel\);/, 'tone, size and engraving go into the bag item');
  assert.match(html, /const requireSize = \(\) => \{[\s\S]*?showToast\('Please select a size'\)/);
});

test('nothing on the site links to the old checkout.html order form', () => {
  const files = [
    ...fs.readdirSync(root).filter((f) => f.endsWith('.html') && f !== 'checkout.html'),
    ...fs.readdirSync(path.join(root, 'js')).map((f) => `js/${f}`),
    ...fs.readdirSync(path.join(root, 'api')).filter((f) => f.endsWith('.js')).map((f) => `api/${f}`),
    'vercel.json',
  ];
  for (const file of files) {
    assert.doesNotMatch(read(file), /checkout\.html|["'`(]\/checkout["'`)?#]/, file);
  }
  assert.ok(fs.existsSync(path.join(root, 'checkout.html')), 'the file itself stays in place');
});
