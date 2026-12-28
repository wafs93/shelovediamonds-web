const test = require('node:test');
const assert = require('node:assert/strict');
const { loadStorefront } = require('./_browser');

const photos = (item) => JSON.parse(JSON.stringify(loadStorefront({ files: ['sanity-client.js'], globals: {} }).get('productPhotos')(item)));

test('the main photo is the first gold tone and the other photos follow', () => {
  assert.deepEqual(photos({ slug: 'a', variants: ['White Gold', 'Rose Gold', 'Yellow Gold'], mainImage: 'w', images: ['r', 'y'] }),
    { mainImage: 'w', images: ['w', 'r', 'y'] });
});

test('a main photo repeated in the list is not shown twice', () => {
  assert.deepEqual(photos({ slug: 'a', variants: ['X', 'Y'], mainImage: 'x', images: ['x', 'y'] }).images, ['x', 'y']);
});

test('photos uploaded in another order are matched to their own tone', () => {
  assert.deepEqual(photos({ slug: 'richie-initial-heart-necklace', variants: ['Yellow Gold', 'Rose Gold', 'White Gold'], mainImage: 'w', images: ['y', 'r'] }),
    { mainImage: 'y', images: ['y', 'r', 'w'] });
});

test('a tone with no photo stays empty instead of borrowing another tone', () => {
  assert.deepEqual(photos({ slug: 'abayo-infinity-single-bangle', variants: ['Yellow Gold ', 'Rose Gold ', 'White Gold'], mainImage: 'y', images: ['y', 'w'] }).images, ['y', '', 'w']);
  // Once the missing photo is uploaded the list is used as it is
  assert.deepEqual(photos({ slug: 'abayo-infinity-single-bangle', variants: ['Yellow Gold', 'Rose Gold', 'White Gold'], mainImage: 'y', images: ['r', 'w'] }).images, ['y', 'r', 'w']);
});
