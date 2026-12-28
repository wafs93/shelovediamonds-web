/* ============================================
   SHELOVEDIAMONDS — SANITY CLIENT (BROWSER)
   ============================================ */

window.SLD_SANITY_CONFIG = window.SLD_SANITY_CONFIG || {
  projectId: '',
  dataset: 'production',
  apiVersion: '2025-01-01',
  useCdn: true,
};

function sanityConfigIsReady() {
  return Boolean(window.SLD_SANITY_CONFIG && window.SLD_SANITY_CONFIG.projectId);
}

function buildSanityProductsQuery() {
  return `*[_type == "product"] | order(name asc) {
    productId,
    name,
    "slug": slug.current,
    category,
    badge,
    price,
    shortDesc,
    fullDesc,
    variants,
    sizes,
    "mainImage": mainImage.asset->url,
    "images": images[].asset->url,
    details,
    inStock,
    isPersonalised,
    stripeLink
  }`;
}

/* Photos kept with the site for products that have none uploaded in Sanity,
   keyed by slug, in the same order as the product's gold tones. Uploading
   photos in Sanity replaces these. */
const SITE_PHOTOS = {
  'abayo-infinity-link-chain': [
    '/images/products/abayo-infinity-link-chain-yellow-gold.jpg',
    '/images/products/abayo-infinity-link-chain-white-gold.jpg',
    '/images/products/abayo-infinity-link-chain-rose-gold.jpg',
  ],
  'initial-chain-necklace': [
    '/images/products/initial-chain-necklace-yellow-gold.jpg',
    '/images/products/initial-chain-necklace-white-gold.jpg',
    '/images/products/initial-chain-necklace-rose-gold.jpg',
  ],
  'interwoven-diamond-ring': [
    '/images/products/interwoven-diamond-ring-yellow-gold.jpg',
    '/images/products/interwoven-diamond-ring-white-gold.jpg',
    '/images/products/interwoven-diamond-ring-rose-gold.jpg',
  ],
  'powercouple-collection-trois': [
    '/images/products/powercouple-collection-trois-yellow-gold.jpg',
    '/images/products/powercouple-collection-trois-white-gold.jpg',
    '/images/products/powercouple-collection-trois-rose-gold.jpg',
  ],
  'powercouple-collection-quatre': [
    '/images/products/powercouple-collection-quatre-yellow-gold.jpg',
    '/images/products/powercouple-collection-quatre-white-gold.jpg',
    '/images/products/powercouple-collection-quatre-rose-gold.jpg',
  ],
  'geometric-infinity-bangle': [
    '/images/products/geometric-infinity-bangle-yellow-gold.jpg',
    '/images/products/geometric-infinity-bangle-white-gold.jpg',
    '/images/products/geometric-infinity-bangle-rose-gold.jpg',
  ],
  'magnetic-back-earrings': [
    '/images/products/magnetic-back-earrings-yellow-gold.jpg',
    '/images/products/magnetic-back-earrings-white-gold.jpg',
    '/images/products/magnetic-back-earrings-rose-gold.jpg',
  ],
  'odigba-link-necklace-collection': [
    '/images/products/odigba-link-necklace-1.jpg',
    '/images/products/odigba-link-necklace-2.jpg',
    '/images/products/odigba-link-necklace-3.jpg',
  ],
};

/* Which gold tone each Sanity photo shows (main photo first), for products whose
   photos are not in the same order as their gold tones */
const PHOTO_TONES = {
  'richie-initial-heart-necklace': ['White Gold', 'Yellow Gold', 'Rose Gold'],
  'abayo-infinity-single-bangle': ['Yellow Gold', 'White Gold'],
};

/* -> { mainImage, images } */
function productPhotos(item) {
  const uploaded = Array.isArray(item.images) ? item.images.filter(Boolean) : [];
  if (!item.mainImage && !uploaded.length && Object.prototype.hasOwnProperty.call(SITE_PHOTOS, item.slug)) {
    const photos = SITE_PHOTOS[item.slug];
    return { mainImage: photos[0], images: photos.slice() };
  }
  // The main photo is the first gold tone and "Images" holds the others, so it
  // goes at the front. Without it every tone would show the next tone's photo.
  const main = item.mainImage || uploaded[0] || '';
  const images = main && !uploaded.includes(main) ? [main, ...uploaded] : uploaded;
  const order = Object.prototype.hasOwnProperty.call(PHOTO_TONES, item.slug) ? PHOTO_TONES[item.slug] : null;
  // Skipped once photos are added or removed in Sanity, so it cannot go stale
  if (order && order.length === images.length) {
    const byTone = productTones(item).map((tone) => images[order.indexOf(tone)] || '');
    if (byTone.some(Boolean)) return { mainImage: byTone[0] || main, images: byTone };
  }
  return { mainImage: main, images: images.length ? images : [''] };
}

/* Gold tones without stray spaces or empty rows */
function productTones(item) {
  return (Array.isArray(item.variants) ? item.variants : []).map((v) => String(v || '').trim()).filter(Boolean);
}

async function fetchSanityProducts() {
  if (!sanityConfigIsReady()) return null;

  const cfg = window.SLD_SANITY_CONFIG;
  const baseUrl = `https://${cfg.projectId}.api.sanity.io/v${cfg.apiVersion}`;
  const query = encodeURIComponent(buildSanityProductsQuery());
  const endpoint = `${baseUrl}/data/query/${cfg.dataset}?query=${query}`;

  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: { 'Accept': 'application/json' },
      cache: cfg.useCdn ? 'default' : 'no-store',
    });

    if (!res.ok) {
      console.warn('Sanity query failed with status', res.status);
      return null;
    }

    const payload = await res.json();
    const result = Array.isArray(payload.result) ? payload.result : [];

    return result.map((item) => ({
      id: item.productId || item.slug,
      name: item.name || '',
      slug: item.slug || '',
      category: item.category || 'Uncategorized',
      badge: item.badge || '',
      // Left as-is when missing so isProductSoldOut() can flag it
      price: item.price == null ? null : Number(item.price),
      shortDesc: item.shortDesc || '',
      fullDesc: item.fullDesc || '',
      variants: productTones(item).length ? productTones(item) : ['Default'],
      sizes: Array.isArray(item.sizes) ? item.sizes.filter(Boolean) : [],
      ...productPhotos(item),
      details: Array.isArray(item.details) ? item.details : [],
      inStock: typeof item.inStock === 'boolean' ? item.inStock : true,
      isPersonalised: Boolean(item.isPersonalised),
      stripeLink: item.stripeLink || '',
    }));
  } catch (err) {
    console.warn('Sanity request error', err);
    return null;
  }
}
