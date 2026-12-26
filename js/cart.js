/* ============================================
   SHELOVEDIAMONDS — CART
   Handles cart state via localStorage
   ============================================ */

/* Cart is managed in nav.js (getCart, saveCart, addToCart, updateCartCount)
   This file adds the cart page rendering and checkout helpers */

/* Where the order is going: 'GB' (free delivery) or 'NG' (the rider's fee is
   paid separately). Remembered per browser; anything else counts as GB. */
const DELIVERY_COUNTRY_KEY = 'sld_delivery_country';

function getDeliveryCountry() {
  try {
    return localStorage.getItem(DELIVERY_COUNTRY_KEY) === 'NG' ? 'NG' : 'GB';
  } catch {
    return 'GB';
  }
}

function setDeliveryCountry(country) {
  try {
    localStorage.setItem(DELIVERY_COUNTRY_KEY, country === 'NG' ? 'NG' : 'GB');
  } catch { /* storage blocked: stays on UK delivery */ }
  renderCartPage('cart-container');
  const select = document.getElementById('delivery-country');
  if (select && select.focus) select.focus();
}

function renderCartPage(containerId) {
  const container = document.getElementById(containerId);
  if (!container) return;

  const cart = getCart();

  if (cart.length === 0) {
    container.innerHTML = `
      <div style="text-align:center; padding:80px 20px">
        <p style="font-family:var(--font-serif);font-size:1.5rem;color:var(--text-mid);font-style:italic;margin-bottom:24px">
          Your bag is empty.
        </p>
        <a href="/shop.html" class="btn btn-dark" style="display:inline-flex">
          Continue Shopping
        </a>
      </div>`;
    return;
  }

  const subtotal = cart.reduce((sum, i) => sum + (i.price * i.quantity), 0);
  const toNigeria = getDeliveryCountry() === 'NG';

  container.innerHTML = `
    <div class="cart-layout">
      <div class="cart-items">
        <div class="cart-header">
          <span>Item</span>
          <span>Price</span>
          <span>Qty</span>
          <span>Total</span>
          <span></span>
        </div>
        ${cart.map(item => `
          <div class="cart-item" data-key="${item.key}">
            <div class="cart-item__info">
              <img src="${item.image}" alt="${`${item.name} – ${item.variant}`.replace(/"/g, '&quot;')}"
                   onerror="this.style.display='none'">
              <div>
                <div class="cart-item__name">${item.name}</div>
                <div class="cart-item__variant">${item.variant}</div>
              </div>
            </div>
            <div class="cart-item__price">${formatPrice(item.price)}</div>
            <div class="cart-item__qty">
              <button onclick="changeQty('${item.key}', -1)">−</button>
              <span>${item.quantity}</span>
              <button onclick="changeQty('${item.key}', 1)">+</button>
            </div>
            <div class="cart-item__total">${formatPrice(item.price * item.quantity)}</div>
            <button class="cart-item__remove" onclick="removeItem('${item.key}')">×</button>
          </div>
        `).join('')}
      </div>

      <div class="cart-summary">
        <div class="cart-summary__title">Order Summary</div>
        <div class="cart-summary__row">
          <span>Subtotal</span>
          <span>${formatPrice(subtotal)}</span>
        </div>
        <div class="cart-summary__row cart-summary__country">
          <label for="delivery-country">Deliver to</label>
          <select id="delivery-country" onchange="setDeliveryCountry(this.value)">
            <option value="GB"${toNigeria ? '' : ' selected'}>United Kingdom</option>
            <option value="NG"${toNigeria ? ' selected' : ''}>Nigeria</option>
          </select>
        </div>
        <div class="cart-summary__row">
          <span>Delivery</span>
          <span style="color:var(--gold)">${toNigeria ? 'Rider fee, paid separately' : 'Free'}</span>
        </div>
        ${toNigeria ? `<p class="cart-summary__delivery-note">${SLD_DELIVERY.nigeriaNote}</p>` : ''}
        <div class="cart-summary__row cart-summary__total">
          <span>Total</span>
          <span>${formatPrice(subtotal)}</span>
        </div>
        <button type="button" id="checkout-btn" class="btn btn-dark" onclick="startCheckout()"
                style="width:100%;justify-content:center;margin-top:24px">
          Checkout
        </button>
        <p id="checkout-error" class="cart-summary__error" role="alert" hidden></p>
        <button type="button" class="cart-summary__whatsapp" onclick="orderViaWhatsApp()">
          Order via WhatsApp
        </button>
        <a href="/shop.html" class="btn btn-outline" style="width:100%;justify-content:center;margin-top:12px">
          Continue Shopping
        </a>
        <div class="cart-summary__note">
          ${toNigeria ? `${SLD_DELIVERY.nigeria}.` : `${SLD_DELIVERY.uk} on every order. ${SLD_DELIVERY.worldwide}.`}
        </div>
      </div>
    </div>`;
}

function changeQty(key, delta) {
  const cart = getCart();
  const item = cart.find(i => i.key === key);
  if (!item) return;
  if (delta > 0 && isBagItemSoldOut(item)) {
    pruneSoldOutFromCart();
    renderCartPage('cart-container');
    return;
  }
  item.quantity += delta;
  if (item.quantity <= 0) {
    const idx = cart.indexOf(item);
    cart.splice(idx, 1);
  }
  saveCart(cart);
  renderCartPage('cart-container');
}

function removeItem(key) {
  const cart = getCart().filter(i => i.key !== key);
  saveCart(cart);
  renderCartPage('cart-container');
}

/* Notice for pieces removed by pruneRetiredFromCart (nav.js) */
function retiredItemsNotice(removed) {
  if (!removed || !removed.length) return '';
  const names = [...new Set(removed.map(i => i.name).filter(Boolean))];
  const what = names.length ? names.join(', ') : 'A piece';
  const verb = removed.length > 1 ? 'are' : 'is';
  return `${what} ${verb} no longer available and ${removed.length > 1 ? 'have' : 'has'} been removed from your bag.`;
}

function showCartNotice(message) {
  const el = document.getElementById('cart-notice');
  if (!el) return;
  el.textContent = message || '';
  el.hidden = !message;
}

/* What the server needs to price the bag. Prices are looked up in Sanity
   on the server, so none are sent from here. */
function checkoutPayload(cart) {
  return {
    country: getDeliveryCountry(),
    items: cart.map(item => ({
      id: item.id,
      quantity: item.quantity,
      variant: item.variant,
    })),
  };
}

function setCheckoutLoading(loading) {
  const btn = document.getElementById('checkout-btn');
  if (!btn) return;
  btn.disabled = loading;
  btn.setAttribute('aria-busy', loading ? 'true' : 'false');
  btn.textContent = loading ? 'Redirecting to secure checkout…' : 'Checkout';
}

function showCheckoutError(message) {
  const el = document.getElementById('checkout-error');
  if (!el) return;
  el.textContent = message || '';
  el.hidden = !message;
}

/* Main Checkout button: asks the server for a Stripe Checkout page built
   from this bag, then sends the shopper there */
async function startCheckout() {
  showCheckoutError('');
  if (pruneSoldOutFromCart().length) {
    renderCartPage('cart-container');
    showCheckoutError('A piece in your bag has sold out and was removed. Please review your bag.');
    return;
  }

  const cart = getCart();
  if (!cart.length) {
    renderCartPage('cart-container');
    return;
  }

  setCheckoutLoading(true);
  try {
    const res = await fetch('/api/create-checkout-session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(checkoutPayload(cart)),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.url) {
      throw new Error(data.error || "We couldn't start secure checkout. Please try again.");
    }
    window.location.href = data.url;
  } catch (err) {
    setCheckoutLoading(false);
    const offline = err instanceof TypeError;
    showCheckoutError(offline
      ? "We couldn't reach secure checkout. Please check your connection and try again."
      : err.message);
  }
}

/* Coming back from Stripe with the browser's Back button can restore this
   page from cache with the button still showing its loading state */
if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) setCheckoutLoading(false);
  });
}

/* Plain text order message. No emoji: some WhatsApp apps showed the old
   one as a broken character. The whole text is encoded in one go. */
function whatsappOrderMessage(cart) {
  const lines = cart.map(item => {
    const options = item.variant && item.variant !== 'Default' ? ` (${item.variant})` : '';
    return `- ${item.name}${options} x${item.quantity}: ${formatPrice(item.price * item.quantity)}`;
  });
  const subtotal = cart.reduce((sum, i) => sum + (i.price * i.quantity), 0);
  return [
    'Hi SheLoveDiamonds, I would like to place an order.',
    '',
    'Items:',
    ...lines,
    '',
    ...(getDeliveryCountry() === 'NG'
      ? ['Delivery: Nigeria (rider fee to be confirmed)', `Total before delivery: ${formatPrice(subtotal)}`]
      : [`Delivery: ${SLD_DELIVERY.uk}`, `Total: ${formatPrice(subtotal)}`]),
    '',
    'Please confirm my order and send payment details. Thank you!',
  ].join('\n');
}

function whatsappOrderUrl(cart) {
  return `https://wa.me/${SLD_CONFIG.whatsapp}?text=${encodeURIComponent(whatsappOrderMessage(cart))}`;
}

/* Secondary option: send the bag to Morayo on WhatsApp instead of paying by card */
function orderViaWhatsApp() {
  showCheckoutError('');
  if (pruneSoldOutFromCart().length) {
    renderCartPage('cart-container');
    showCheckoutError('A piece in your bag has sold out and was removed. Please review your bag.');
    return;
  }
  const cart = getCart();
  if (!cart.length) {
    renderCartPage('cart-container');
    return;
  }
  window.open(whatsappOrderUrl(cart), '_blank', 'noopener,noreferrer');
}

/* Cart page styles — injected if needed */
const cartStyles = document.createElement('style');
cartStyles.textContent = `
  .cart-layout {
    display: grid;
    grid-template-columns: 1fr 340px;
    gap: 48px;
    align-items: start;
  }
  .cart-header {
    display: grid;
    grid-template-columns: 3fr 1fr 1fr 1fr 32px;
    gap: 16px;
    padding: 12px 0;
    border-bottom: 1px solid var(--border-soft);
    font-size: 0.58rem;
    letter-spacing: 0.2em;
    text-transform: uppercase;
    color: var(--text-dim);
  }
  .cart-item {
    display: grid;
    grid-template-columns: 3fr 1fr 1fr 1fr 32px;
    gap: 16px;
    align-items: center;
    padding: 24px 0;
    border-bottom: 1px solid var(--border-soft);
  }
  .cart-item__info {
    display: flex;
    align-items: center;
    gap: 16px;
  }
  .cart-item__info img {
    width: 72px;
    height: 72px;
    object-fit: contain;
    object-position: center;
    background: #F7F2E8;
    border: 1px solid var(--border-soft);
    padding: 8px;
    flex-shrink: 0;
  }
  .cart-item__name {
    font-family: var(--font-serif);
    font-size: 0.95rem;
    color: var(--charcoal);
    margin-bottom: 4px;
  }
  .cart-item__variant {
    font-size: 0.68rem;
    color: var(--text-dim);
    letter-spacing: 0.05em;
  }
  .cart-item__price,
  .cart-item__total {
    font-size: 0.85rem;
    color: var(--charcoal);
  }
  .cart-item__qty {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .cart-item__qty button {
    width: 28px;
    height: 28px;
    border: 1px solid var(--border-soft);
    background: transparent;
    font-size: 1rem;
    color: var(--charcoal);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: all 0.2s;
  }
  .cart-item__qty button:hover { background: var(--charcoal); color: var(--cream); }
  .cart-item__qty span { font-size: 0.85rem; color: var(--charcoal); min-width: 16px; text-align: center; }
  .cart-item__remove {
    font-size: 1.2rem;
    color: var(--text-dim);
    cursor: pointer;
    background: none;
    border: none;
    transition: color 0.2s;
    line-height: 1;
  }
  .cart-item__remove:hover { color: var(--charcoal); }
  .cart-summary {
    background: var(--white);
    border: 1px solid var(--border-soft);
    padding: 32px;
    position: sticky;
    top: calc(var(--nav-height) + 24px);
  }
  .cart-summary__title {
    font-family: var(--font-serif);
    font-size: 1.2rem;
    color: var(--charcoal);
    margin-bottom: 24px;
    padding-bottom: 16px;
    border-bottom: 1px solid var(--border-soft);
  }
  .cart-summary__row {
    display: flex;
    justify-content: space-between;
    font-size: 0.82rem;
    color: var(--text-mid);
    padding: 10px 0;
    border-bottom: 1px solid var(--border-soft);
  }
  .cart-summary__country { align-items: center; }
  .cart-summary__country select {
    font-family: var(--font-sans);
    font-size: 0.82rem;
    color: var(--charcoal);
    background: var(--white);
    border: 1px solid var(--border-soft);
    padding: 8px 32px 8px 10px;
    min-width: 170px;
  }
  .cart-summary__delivery-note {
    font-size: 0.75rem;
    color: var(--text-mid);
    line-height: 1.6;
    margin: 10px 0 0;
  }
  .cart-summary__total {
    font-family: var(--font-serif);
    font-size: 1.1rem;
    color: var(--charcoal);
    border-bottom: none;
    margin-top: 8px;
    padding-top: 16px;
  }
  #checkout-btn:disabled {
    opacity: 0.7;
    cursor: progress;
  }
  .cart-summary__error {
    margin-top: 12px;
    padding: 10px 12px;
    border: 1px solid #c0392b;
    background: #fdf1ef;
    color: #8e2a1f;
    font-size: 0.75rem;
    line-height: 1.5;
  }
  .cart-notice {
    margin: 0 0 24px;
    padding: 12px 16px;
    border: 1px solid var(--border-soft);
    background: var(--white);
    color: var(--text-mid);
    font-size: 0.8rem;
    line-height: 1.5;
  }
  .cart-notice[hidden] { display: none; }
  .cart-summary__whatsapp {
    display: block;
    width: 100%;
    margin-top: 12px;
    padding: 9px 12px;
    background: transparent;
    border: 1px solid var(--border-soft);
    color: var(--text-mid);
    font-family: var(--font-sans);
    font-size: 0.6rem;
    letter-spacing: 0.18em;
    text-transform: uppercase;
    cursor: pointer;
    transition: border-color 0.2s, color 0.2s;
  }
  .cart-summary__whatsapp:hover {
    border-color: var(--charcoal);
    color: var(--charcoal);
  }
  .cart-summary__note {
    font-size: 0.65rem;
    color: var(--text-dim);
    text-align: center;
    margin-top: 16px;
    line-height: 1.6;
  }
  @media (max-width: 1024px) {
    .cart-layout { grid-template-columns: 1fr; }
    .cart-summary { position: static; }
  }
  @media (max-width: 768px) {
    .cart-header { display: none; }
    .cart-item { grid-template-columns: 1fr; gap: 12px; }
  }
`;
document.head.appendChild(cartStyles);