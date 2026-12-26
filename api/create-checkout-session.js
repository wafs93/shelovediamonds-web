/* ============================================
   SHELOVEDIAMONDS — STRIPE CHECKOUT SESSION API
   POST { items: [{ id, quantity, size?, variant? }], country?: 'GB' | 'NG' }
     -> { url } of a Stripe Checkout page for exactly that bag.
   - Prices come from Sanity on the server. Any price sent by the
     browser is ignored.
   - A piece with no usable price, or with In Stock off, cannot be
     bought (same sold out rule as the storefront).
   - Needs the STRIPE_SECRET_KEY env var. The secret key never goes
     near any client file.
   ============================================ */

const Stripe = require('stripe');
// Same sold out rule as the storefront (price missing/zero/not a number, or In Stock off)
const { isProductSoldOut } = require('../js/products.js');

const SANITY_PROJECT_ID = process.env.SANITY_PROJECT_ID || 'suyafnjq';
const SANITY_DATASET = process.env.SANITY_DATASET || 'production';
const SANITY_API_VERSION = '2025-01-01';

const SITE_URL = 'https://www.shelovediamonds.co.uk';
const SUCCESS_URL = `${SITE_URL}/success?session_id={CHECKOUT_SESSION_ID}`;
const CANCEL_URL = `${SITE_URL}/cart`;

const MAX_LINES = 20;
const MAX_QUANTITY = 20;
const MAX_ID_LENGTH = 100;
const MAX_OPTION_LENGTH = 200;

let stripeClient = null;
function getStripe() {
  if (!stripeClient) stripeClient = Stripe(process.env.STRIPE_SECRET_KEY);
  return stripeClient;
}

function parseBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body);
    } catch {
      return null;
    }
  }
  return null;
}

function cleanText(value, max) {
  if (value == null) return '';
  return String(value)
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/* Checks the shape of the bag. Returns { items } or { error } */
function validateItems(input) {
  const items = input && input.items;
  if (!Array.isArray(items) || items.length === 0) {
    return { error: 'Your bag is empty.' };
  }
  if (items.length > MAX_LINES) {
    return { error: `Please check out with no more than ${MAX_LINES} different pieces at a time.` };
  }

  const cleaned = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') return { error: 'Your bag contains an item we could not read.' };

    const id = cleanText(item.id, MAX_ID_LENGTH);
    if (!id) return { error: 'Your bag contains an item with no product id.' };

    const quantity = Number(item.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
      return { error: `Quantities must be whole numbers from 1 to ${MAX_QUANTITY}.` };
    }

    cleaned.push({
      id,
      quantity,
      size: cleanText(item.size, MAX_OPTION_LENGTH),
      variant: cleanText(item.variant, MAX_OPTION_LENGTH),
    });
  }
  return { items: cleaned };
}

/* Published products whose storefront id (productId, else slug) is in ids,
   keyed by that id. Read from the live API, not the CDN, so a price or
   stock change applies straight away. */
async function fetchProducts(ids) {
  const query = `*[_type == "product" && (productId in $ids || slug.current in $ids)]{
    productId, "slug": slug.current, name, price, inStock
  }`;
  const url = `https://${SANITY_PROJECT_ID}.api.sanity.io/v${SANITY_API_VERSION}/data/query/${SANITY_DATASET}`
    + `?query=${encodeURIComponent(query)}&$ids=${encodeURIComponent(JSON.stringify(ids))}`;

  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Sanity query failed: ${res.status}`);
  const data = await res.json();

  const byId = new Map();
  for (const p of Array.isArray(data.result) ? data.result : []) {
    // Same id rule as js/sanity-client.js
    const id = p.productId || p.slug;
    if (id && !byId.has(id)) byId.set(id, p);
  }
  return byId;
}

function lineDescription(item) {
  const parts = [];
  if (item.variant && item.variant !== 'Default') parts.push(item.variant);
  if (item.size && !(item.variant || '').includes(item.size)) parts.push(`Size ${item.size}`);
  return parts.join(' · ');
}

/* Builds Stripe line items from the bag and the Sanity products.
   Returns { lineItems } or { status, error } */
function buildLineItems(items, productsById) {
  const missing = items.filter((i) => !productsById.has(i.id));
  if (missing.length) {
    return { status: 404, error: "A piece in your bag is no longer available. Please remove it and try again." };
  }

  const unavailable = items
    .map((i) => productsById.get(i.id))
    .filter((p) => isProductSoldOut(p));
  if (unavailable.length) {
    const names = [...new Set(unavailable.map((p) => p.name || 'A piece'))].join(', ');
    return { status: 409, error: `${names} ${unavailable.length > 1 ? 'are' : 'is'} sold out. Please remove it from your bag and try again.` };
  }

  const lineItems = items.map((item) => {
    const product = productsById.get(item.id);
    const description = lineDescription(item);
    const productData = {
      name: product.name || item.id,
      metadata: { productId: item.id },
    };
    if (description) {
      productData.description = description;
      productData.metadata.options = description.slice(0, 500);
    }
    return {
      quantity: item.quantity,
      price_data: {
        currency: 'gbp',
        unit_amount: Math.round(Number(product.price) * 100),
        product_data: productData,
      },
    };
  });
  return { lineItems };
}

/* Delivery per destination. A Nigerian order pays the rider's fee separately,
   once it is confirmed for the address, so Stripe charges nothing for it and
   the shopper is told so before paying. */
const DELIVERY = {
  GB: { name: 'Free UK Standard Delivery' },
  NG: {
    name: 'Nigeria delivery (rider fee paid separately)',
    message: "Your delivery fee is the rider's charge to your address. It is not included in this payment. We will confirm it with you before your order is sent.",
  },
};

function sessionParams(lineItems, country) {
  const delivery = DELIVERY[country];
  const params = {
    mode: 'payment',
    line_items: lineItems,
    shipping_address_collection: { allowed_countries: [country] },
    shipping_options: [
      {
        shipping_rate_data: {
          type: 'fixed_amount',
          fixed_amount: { amount: 0, currency: 'gbp' },
          display_name: delivery.name,
        },
      },
    ],
    phone_number_collection: { enabled: true },
    allow_promotion_codes: true,
    success_url: SUCCESS_URL,
    cancel_url: CANCEL_URL,
  };
  if (delivery.message) {
    params.custom_text = {
      shipping_address: { message: delivery.message },
      submit: { message: delivery.message },
    };
  }
  return params;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Method not allowed. Use POST.' });
    return;
  }

  if (!process.env.STRIPE_SECRET_KEY) {
    console.error('Checkout not started: STRIPE_SECRET_KEY is not set');
    res.status(500).json({ error: 'Card payment is not available right now. Please order via WhatsApp.' });
    return;
  }

  const body = parseBody(req);
  if (!body) {
    res.status(400).json({ error: 'Request body must be JSON.' });
    return;
  }

  const checked = validateItems(body);
  if (checked.error) {
    res.status(400).json({ error: checked.error });
    return;
  }

  // Older cached pages send no country: they only ever offered UK delivery
  const country = body.country == null ? 'GB' : body.country;
  if (country !== 'GB' && country !== 'NG') {
    res.status(400).json({ error: 'Please choose United Kingdom or Nigeria for delivery, or contact us.' });
    return;
  }

  let productsById;
  try {
    productsById = await fetchProducts([...new Set(checked.items.map((i) => i.id))]);
  } catch (err) {
    console.error('Checkout not started:', err.message);
    res.status(502).json({ error: "We couldn't check prices right now. Please try again in a moment." });
    return;
  }

  const built = buildLineItems(checked.items, productsById);
  if (built.error) {
    res.status(built.status).json({ error: built.error });
    return;
  }

  try {
    const session = await getStripe().checkout.sessions.create(sessionParams(built.lineItems, country));
    res.status(200).json({ url: session.url });
  } catch (err) {
    console.error('Stripe session failed:', err.type || '', err.message);
    res.status(502).json({ error: "We couldn't start secure checkout. Please try again in a moment." });
  }
};

module.exports._setStripeClient = (client) => { stripeClient = client; };
