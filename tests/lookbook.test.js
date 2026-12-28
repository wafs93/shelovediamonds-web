const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const section = html.slice(html.indexOf('<section class="lookbook"'), html.indexOf('<!-- BRAND STORY -->'))
  + html.slice(html.indexOf('<!-- PERSONAL'), html.indexOf('<!-- CUSTOMER REVIEWS'));
const images = [...section.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);

test('the homepage lookbook has images', () => {
  assert.ok(images.length >= 3);
});

test('every lookbook image exists, uses a relative path and has alt text and dimensions', () => {
  for (const tag of images) {
    const src = /src="([^"]+)"/.exec(tag)?.[1];
    assert.ok(src, `missing src in ${tag}`);
    assert.ok(!src.startsWith('/') && !src.startsWith('http'), `${src} must be a relative path without a leading slash`);
    assert.ok(fs.existsSync(path.join(ROOT, src.split('?')[0])), `${src} is missing from the repo`);
    assert.ok(/alt="[^"]{20,}"/.test(tag), `${src} needs descriptive alt text`);
    assert.ok(/width="\d+"/.test(tag) && /height="\d+"/.test(tag), `${src} needs width and height`);
    assert.ok(/loading="lazy"/.test(tag), `${src} should load lazily`);
  }
});

test('lookbook copy makes no stone-origin claims', () => {
  assert.ok(!/\b(mined|lab[- ]grown|lab[- ]created|moissanite|ethically)\b/i.test(section));
});

test('the homepage has no invented customer testimonials', () => {
  assert.ok(!/testimonial/i.test(html), 'testimonial markup or styles are back on the homepage');
  assert.ok(!/Adaeze O\.|Sandra M\.|Chiamaka B\./.test(html));
});

test('every responsive lookbook image exists', () => {
  const files = images.flatMap((tag) => (/srcset="([^"]+)"/.exec(tag)?.[1] || '').split(',').map((s) => s.trim().split(' ')[0]));
  assert.ok(files.length >= images.length && files.every(Boolean));
  for (const file of files) assert.ok(fs.existsSync(path.join(ROOT, file.split('?')[0])), `${file} is missing from the repo`);
});

test('campaign photos are spread around the site, one in each page header', () => {
  for (const page of ['shop.html', 'our-story.html', 'bulk-orders.html']) {
    const tags = [...read(page).matchAll(/<img\b[^>]*images\/lookbook[^>]*>/g)].map((m) => m[0]);
    assert.equal(tags.length, 1, page);
    assert.match(tags[0], /alt="[^"]{20,}"/, page);
    for (const [file] of tags[0].matchAll(/images\/lookbook[^\s"?]*/g)) assert.ok(fs.existsSync(path.join(ROOT, file)), file);
  }
});
