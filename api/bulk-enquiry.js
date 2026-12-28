/* ============================================
   SHELOVEDIAMONDS — BULK ORDER ENQUIRY API
   POST { name, email, phone, business?, country, neededBy?, notes?,
          pieces: [{ name, tone?, quantity }] }
     -> emails the request to ORDER_NOTIFY_EMAIL through Zoho SMTP.
   No price is given or taken here: every bulk order is quoted by hand.
   A private copy is kept for /admin. Logs never include customer data.
   ============================================ */

const { escapeHtml } = require('./_lib/order-email');
const { oneLine, multiLine, isEmail, handleEnquiry, setMailer, resetLimits } = require('./_lib/enquiry');

const LIMITS = { name: 80, email: 200, phone: 40, business: 120, country: 60, neededBy: 10, notes: 1500, piece: 150, tone: 60 };
const MAX_PIECES = 15;
const MAX_QUANTITY = 100000;

/* -> { value } or { error } */
function validate(input) {
  const value = {};
  for (const field of ['name', 'email', 'phone', 'business', 'country', 'neededBy']) {
    value[field] = oneLine(input[field], LIMITS[field]);
  }
  value.notes = multiLine(input.notes, LIMITS.notes);

  if (value.name.length < 2) return { error: 'Please enter your name.' };
  if (!isEmail(value.email)) return { error: 'Please enter a valid email address.' };
  if (value.phone.replace(/\D/g, '').length < 7) return { error: 'Please enter a phone or WhatsApp number.' };
  if (!value.country) return { error: 'Please tell us the delivery country.' };
  if (value.neededBy && !/^\d{4}-\d{2}-\d{2}$/.test(value.neededBy)) return { error: 'Please check the date you need the order by.' };

  if (!Array.isArray(input.pieces) || !input.pieces.length) return { error: 'Please choose at least one piece.' };
  if (input.pieces.length > MAX_PIECES) return { error: `Please list no more than ${MAX_PIECES} pieces. Add the rest in the notes.` };
  value.pieces = [];
  for (const piece of input.pieces) {
    const name = oneLine(piece && piece.name, LIMITS.piece);
    const quantity = Number(piece && piece.quantity);
    if (!name) return { error: 'Please choose a piece on every line.' };
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
      return { error: 'Please enter how many you need of each piece, as a whole number.' };
    }
    value.pieces.push({ name, tone: oneLine(piece.tone, LIMITS.tone), quantity });
  }
  return { value };
}

function buildEmail(v) {
  const total = v.pieces.reduce((sum, p) => sum + p.quantity, 0);
  const lines = v.pieces.map((p) => `${p.quantity} x ${p.name}${p.tone ? ` (${p.tone})` : ''}`);
  const details = [
    ['Name', v.name],
    ['Business', v.business || '-'],
    ['Email', v.email],
    ['Phone or WhatsApp', v.phone],
    ['Delivery country', v.country],
    ['Needed by', v.neededBy || '-'],
  ];
  return {
    subject: `Bulk order request: ${total} pieces from ${v.name}`,
    text: [
      'New bulk order request. Reply to this email to send the customer a quote.',
      '',
      'PIECES',
      ...lines,
      `Total pieces: ${total}`,
      '',
      'CUSTOMER',
      ...details.map(([label, text]) => `${label}: ${text}`),
      '',
      'NOTES',
      v.notes || '-',
    ].join('\n'),
    html: `<!DOCTYPE html>
<html><body style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#222;line-height:1.5">
  <h2 style="font-weight:normal">New bulk order request</h2>
  <p>Reply to this email to send the customer a quote.</p>
  <ul>${lines.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>
  <p><strong>Total pieces: ${total}</strong></p>
  <table>${details.map(([label, text]) => `<tr><td style="padding:4px 12px 4px 0;color:#777">${label}</td><td style="padding:4px 0">${escapeHtml(text)}</td></tr>`).join('')}</table>
  <h3 style="font-weight:normal">Notes</h3>
  <p>${escapeHtml(v.notes || '-').replace(/\n/g, '<br>')}</p>
</body></html>`,
  };
}

const record = (v) => ({
  kind: 'Bulk order',
  type: 'Bulk order',
  name: v.business ? `${v.name} (${v.business})` : v.name,
  email: v.email,
  phone: v.phone,
  message: [
    ...v.pieces.map((p) => `${p.quantity} x ${p.name}${p.tone ? ` (${p.tone})` : ''}`),
    `Delivery country: ${v.country}`,
    ...(v.neededBy ? [`Needed by: ${v.neededBy}`] : []),
    ...(v.notes ? ['', v.notes] : []),
  ].join('\n'),
});

module.exports = (req, res) => handleEnquiry(req, res, { label: 'bulk-enquiry', validate, buildEmail, record });

module.exports._setMailer = setMailer;
module.exports._resetLimits = resetLimits;
