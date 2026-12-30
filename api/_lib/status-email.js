/* ============================================
   SHELOVEDIAMONDS — ORDER STATUS EMAIL TO A CUSTOMER
   Sent only when the owner ticks "Email the customer" in /admin.
   ============================================ */

const { escapeHtml } = require('./order-email');

const MESSAGES = {
  Processing: ['We are preparing your order', 'Good news: we have started preparing your order.'],
  Personalisation: ['Your piece is being personalised', 'Your piece is now being personalised.'],
  'Quality Check': ['Your order is having its final check', 'Your order is finished and is having its final quality check before we send it.'],
  Shipped: ['Your order is on its way', 'Your order has been sent and is on its way to you.'],
  Delivered: ['Your order has been delivered', 'Your order has been delivered. We hope you love it.'],
  Cancelled: ['Your order has been cancelled', 'Your order has been cancelled. If you did not expect this, please reply to this email.'],
  Refunded: ['Your refund', 'Your order has been refunded. It can take a few working days to reach your account.'],
};

function buildStatusEmail({ status, name, orderNumber, items, carrier, trackingNumber, trackingLink }) {
  const [subject, line] = MESSAGES[status];
  const firstName = String(name || '').trim().split(/\s+/)[0];
  const tracking = status === 'Shipped' && trackingNumber
    ? `Tracking number: ${trackingNumber}${carrier ? ` (${carrier})` : ''}` : '';
  const link = status === 'Shipped' && trackingLink ? trackingLink : '';
  const list = items.map((i) => `${i.quantity} x ${i.name}${i.options ? ` (${i.options})` : ''}`);
  const text = [
    `Hello${firstName ? ` ${firstName}` : ''},`, '', line, ...(tracking ? ['', tracking] : []), ...(link ? ['', `Track your parcel: ${link}`] : []), '',
    `Order ${orderNumber}`, ...list, '', 'Questions? Just reply to this email.', '', 'SheLoveDiamonds', 'www.shelovediamonds.co.uk',
  ].join('\n');
  const p = (html) => `<p style="margin:0 0 16px">${html}</p>`;
  const html = `<!DOCTYPE html><html><body style="margin:0;background:#FAF7F2;padding:32px 16px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#1A1A1A">
<div style="max-width:520px;margin:0 auto;background:#fff;border-top:3px solid #B8955A;padding:32px">
<p style="margin:0 0 24px;font-family:Georgia,serif;font-size:22px"><span style="color:#A93F5C">SheLove</span>Diamonds</p>
${p(`Hello${firstName ? ` ${escapeHtml(firstName)}` : ''},`)}${p(escapeHtml(line))}${tracking ? p(`<strong>${escapeHtml(tracking)}</strong>`) : ''}${link ? p(`<a href="${escapeHtml(link)}" style="color:#8A6E3E;font-weight:bold">Track your parcel</a>`) : ''}
${p(`Order ${escapeHtml(orderNumber)}<br>${list.map(escapeHtml).join('<br>')}`)}${p('Questions? Just reply to this email.')}
<p style="margin:0;color:#6B5E54;font-size:13px">SheLoveDiamonds<br><a href="https://www.shelovediamonds.co.uk" style="color:#8A6E3E">www.shelovediamonds.co.uk</a></p>
</div></body></html>`;
  return { subject: `${subject} (${orderNumber})`, text, html };
}

module.exports = { buildStatusEmail, NOTIFY_STATUSES: Object.keys(MESSAGES) };
