/* ============================================
   SHELOVEDIAMONDS — ORDER NOTIFICATION EMAIL
   Turns a completed Stripe Checkout Session (retrieved with line items,
   products and discounts expanded) into the email sent to the shop by
   api/stripe-webhook.js. Plain text plus a simple HTML version; every
   value from the customer is escaped in the HTML.
   ============================================ */

const TIME_ZONE = 'Europe/London';

function money(pence, currency = 'gbp') {
  const amount = Number(pence) / 100;
  return new Intl.NumberFormat('en-GB', { style: 'currency', currency: String(currency || 'gbp').toUpperCase() })
    .format(Number.isFinite(amount) ? amount : 0);
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* Header-safe single line (no CR/LF, so nothing can be injected into the subject) */
function oneLine(value) {
  return String(value == null ? '' : value).replace(/[\r\n\u0000-\u001F\u007F]+/g, ' ').replace(/\s+/g, ' ').trim();
}

const TONE_WORDS = /\b(gold|silver|platinum|rose|white|yellow|black|rhodium)\b/i;

/* The bag label built by product.html and sent through
   create-checkout-session.js, e.g.
     Rose Gold
     Rose Gold · M
     Rose Gold · M — "Amara"
     White Gold — "Amara"
     Yellow Gold · Size 7        (separate size field)
   -> { tone, size, engraving } */
function parseOptions(text) {
  let rest = oneLine(text);
  let engraving = '';
  const engraved = rest.match(/^(.*?)\s*—\s*"(.*)"$/);
  if (engraved) {
    rest = engraved[1];
    engraving = engraved[2];
  }

  let tone = '';
  let size = '';
  const extra = [];
  for (const part of rest.split('·').map((p) => p.trim()).filter(Boolean)) {
    if (part === 'Default') continue;
    const sized = part.match(/^size\s+(.+)$/i);
    if (sized) size = size || sized[1];
    else if (!tone && TONE_WORDS.test(part)) tone = part;
    else if (!size) size = part;
    else extra.push(part);
  }
  if (extra.length) tone = [tone, ...extra].filter(Boolean).join(' · ');
  return { tone, size, engraving };
}

function lineItemDetails(item, currency) {
  const product = item.price && typeof item.price.product === 'object' ? item.price.product : null;
  const options = (product && product.metadata && product.metadata.options) || (product && product.description) || '';
  const quantity = Number(item.quantity) || 0;
  const unit = item.price && Number.isFinite(item.price.unit_amount) ? item.price.unit_amount : null;
  const lineSubtotal = Number.isFinite(item.amount_subtotal) ? item.amount_subtotal : (unit || 0) * quantity;
  return {
    name: oneLine((product && product.name) || item.description || 'Item'),
    ...parseOptions(options),
    quantity,
    unitPrice: unit == null ? null : money(unit, currency),
    linePrice: money(lineSubtotal, currency),
  };
}

function promotionLabels(session) {
  const labels = [];
  for (const d of Array.isArray(session.discounts) ? session.discounts : []) {
    if (!d) continue;
    const promo = d.promotion_code;
    const coupon = d.coupon;
    if (promo && typeof promo === 'object' && promo.code) labels.push(promo.code);
    else if (coupon && typeof coupon === 'object' && (coupon.name || coupon.id)) labels.push(coupon.name || coupon.id);
    else if (typeof promo === 'string') labels.push(promo);
    else if (typeof coupon === 'string') labels.push(coupon);
  }
  return labels.map(oneLine);
}

function shippingDetails(session) {
  // API 2025-03-31 and later: collected_information.shipping_details
  return (session.collected_information && session.collected_information.shipping_details)
    || session.shipping_details
    || null;
}

function addressLines(address) {
  if (!address) return [];
  return [
    address.line1,
    address.line2,
    address.city,
    address.state,
    address.postal_code,
    address.country,
  ].map(oneLine).filter(Boolean);
}

function paymentIntentId(session) {
  const pi = session.payment_intent;
  if (typeof pi === 'string') return pi;
  return pi && pi.id ? pi.id : '';
}

function dashboardUrl(session) {
  const pi = paymentIntentId(session);
  const base = session.livemode === false ? 'https://dashboard.stripe.com/test' : 'https://dashboard.stripe.com';
  return pi ? `${base}/payments/${pi}` : `${base}/checkout/sessions/${session.id}`;
}

function orderDate(session) {
  const when = Number.isFinite(session.created) ? new Date(session.created * 1000) : new Date();
  return new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'full',
    timeStyle: 'short',
    timeZone: TIME_ZONE,
  }).format(when);
}

/* The order as plain values, used for both the text and the HTML body */
function orderSummary(session) {
  const currency = session.currency || 'gbp';
  const customer = session.customer_details || {};
  const shipping = shippingDetails(session);
  const totals = session.total_details || {};
  const items = ((session.line_items && session.line_items.data) || []).map((i) => lineItemDetails(i, currency));
  const discount = Number(totals.amount_discount) || 0;
  const delivery = Number(totals.amount_shipping) || 0;
  // Nigerian orders are not charged for delivery in Stripe (create-checkout-session.js)
  const toNigeria = Boolean(shipping && shipping.address && shipping.address.country === 'NG');
  const noCharge = toNigeria ? 'NOT PAID YET. Confirm the rider fee with the customer before sending' : 'Free';
  const name = oneLine((shipping && shipping.name) || customer.name || customer.individual_name || 'a customer');

  return {
    sessionId: session.id,
    date: orderDate(session),
    paymentId: paymentIntentId(session) || session.id,
    dashboardUrl: dashboardUrl(session),
    items,
    subtotal: money(session.amount_subtotal, currency),
    promotionCodes: promotionLabels(session),
    discount: discount ? `-${money(discount, currency)}` : '',
    delivery: delivery ? money(delivery, currency) : noCharge,
    total: money(session.amount_total, currency),
    customerName: name,
    customerEmail: oneLine(customer.email),
    customerPhone: oneLine(customer.phone),
    deliveryName: oneLine(shipping && shipping.name),
    deliveryAddress: addressLines((shipping && shipping.address) || customer.address),
  };
}

function itemTextLines(item, index) {
  return [
    `${index + 1}. ${item.name}`,
    `   Gold tone: ${item.tone || '-'}`,
    `   Size: ${item.size || '-'}`,
    `   Engraving: ${item.engraving ? `"${item.engraving}"` : '-'}`,
    `   Quantity: ${item.quantity}`,
    `   Price: ${item.linePrice}${item.unitPrice && item.quantity > 1 ? ` (${item.quantity} x ${item.unitPrice})` : ''}`,
  ];
}

function buildText(o) {
  return [
    `New order from ${o.customerName}`,
    '',
    `Order date: ${o.date}`,
    `Stripe payment: ${o.paymentId}`,
    `View in Stripe: ${o.dashboardUrl}`,
    '',
    'ITEMS',
    ...o.items.flatMap((item, i) => [...itemTextLines(item, i), '']),
    `Subtotal: ${o.subtotal}`,
    ...(o.promotionCodes.length ? [`Promotion code: ${o.promotionCodes.join(', ')}`] : []),
    ...(o.discount ? [`Discount: ${o.discount}`] : []),
    `Delivery: ${o.delivery}`,
    `Total paid: ${o.total}`,
    '',
    'CUSTOMER',
    `Name: ${o.customerName}`,
    `Email: ${o.customerEmail || '-'}`,
    `Phone: ${o.customerPhone || '-'}`,
    '',
    'DELIVERY ADDRESS',
    ...(o.deliveryName ? [o.deliveryName] : []),
    ...(o.deliveryAddress.length ? o.deliveryAddress : ['-']),
  ].join('\n');
}

function buildHtml(o) {
  const row = (label, value) => `<tr><td style="padding:4px 12px 4px 0;color:#777">${escapeHtml(label)}</td><td style="padding:4px 0">${value}</td></tr>`;
  const items = o.items.map((item) => `
    <tr>
      <td style="padding:8px;border-bottom:1px solid #eee">${escapeHtml(item.name)}</td>
      <td style="padding:8px;border-bottom:1px solid #eee">${escapeHtml(item.tone || '-')}</td>
      <td style="padding:8px;border-bottom:1px solid #eee">${escapeHtml(item.size || '-')}</td>
      <td style="padding:8px;border-bottom:1px solid #eee">${item.engraving ? `&ldquo;${escapeHtml(item.engraving)}&rdquo;` : '-'}</td>
      <td style="padding:8px;border-bottom:1px solid #eee;text-align:center">${item.quantity}</td>
      <td style="padding:8px;border-bottom:1px solid #eee;text-align:right">${escapeHtml(item.linePrice)}</td>
    </tr>`).join('');
  const th = (label, align = 'left') => `<th style="padding:8px;text-align:${align};border-bottom:2px solid #ddd">${label}</th>`;

  return `<!DOCTYPE html>
<html><body style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#222;line-height:1.5">
  <h2 style="font-weight:normal">New order from ${escapeHtml(o.customerName)}</h2>
  <table>
    ${row('Order date', escapeHtml(o.date))}
    ${row('Stripe payment', `<a href="${escapeHtml(o.dashboardUrl)}">${escapeHtml(o.paymentId)}</a>`)}
  </table>

  <h3 style="font-weight:normal;margin-top:24px">Items</h3>
  <table style="border-collapse:collapse;width:100%">
    <tr>${th('Piece')}${th('Gold tone')}${th('Size')}${th('Engraving')}${th('Qty', 'center')}${th('Price', 'right')}</tr>
    ${items}
  </table>

  <table style="margin-top:16px">
    ${row('Subtotal', escapeHtml(o.subtotal))}
    ${o.promotionCodes.length ? row('Promotion code', escapeHtml(o.promotionCodes.join(', '))) : ''}
    ${o.discount ? row('Discount', escapeHtml(o.discount)) : ''}
    ${row('Delivery', escapeHtml(o.delivery))}
    ${row('<strong>Total paid</strong>', `<strong>${escapeHtml(o.total)}</strong>`)}
  </table>

  <h3 style="font-weight:normal;margin-top:24px">Customer</h3>
  <table>
    ${row('Name', escapeHtml(o.customerName))}
    ${row('Email', o.customerEmail ? `<a href="mailto:${escapeHtml(o.customerEmail)}">${escapeHtml(o.customerEmail)}</a>` : '-')}
    ${row('Phone', escapeHtml(o.customerPhone || '-'))}
  </table>

  <h3 style="font-weight:normal;margin-top:24px">Delivery address</h3>
  <p>${[o.deliveryName, ...o.deliveryAddress].filter(Boolean).map(escapeHtml).join('<br>') || '-'}</p>
</body></html>`;
}

/* -> { subject, text, html, replyTo } */
function buildOrderEmail(session) {
  const o = orderSummary(session);
  return {
    subject: oneLine(`New order ${o.total} from ${o.customerName}`),
    text: buildText(o),
    html: buildHtml(o),
    replyTo: o.customerEmail || undefined,
  };
}

module.exports = { buildOrderEmail, orderSummary, parseOptions, money, escapeHtml, shippingDetails, addressLines };
