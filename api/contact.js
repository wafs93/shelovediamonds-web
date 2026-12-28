/* ============================================
   SHELOVEDIAMONDS — CONTACT FORM API
   POST { firstName, lastName, email, type?, message }
     -> emails the message to ORDER_NOTIFY_EMAIL (see _lib/enquiry.js)
   ============================================ */

const { escapeHtml } = require('./_lib/order-email');
const { oneLine, multiLine, isEmail, handleEnquiry, setMailer, resetLimits } = require('./_lib/enquiry');

const TYPES = {
  order: 'Order Enquiry',
  bespoke: 'Bespoke Commission',
  wholesale: 'Wholesale / Partnership',
  press: 'Press & Media',
  other: 'Other',
};

function validate(input) {
  const value = {
    name: oneLine(`${oneLine(input.firstName, 60)} ${oneLine(input.lastName, 60)}`, 121),
    email: oneLine(input.email, 200),
    type: Object.prototype.hasOwnProperty.call(TYPES, input.type) ? TYPES[input.type] : 'General message',
    message: multiLine(input.message, 3000),
  };
  if (!value.name) return { error: 'Please enter your name.' };
  if (!isEmail(value.email)) return { error: 'Please enter a valid email address.' };
  if (!value.message) return { error: 'Please write your message.' };
  return { value };
}

function buildEmail(v) {
  return {
    subject: `Website message from ${v.name}: ${v.type}`,
    text: [
      'New message from the Contact page. Reply to this email to answer the customer.',
      '',
      `Name: ${v.name}`,
      `Email: ${v.email}`,
      `Type: ${v.type}`,
      '',
      v.message,
    ].join('\n'),
    html: `<!DOCTYPE html>
<html><body style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#222;line-height:1.5">
  <h2 style="font-weight:normal">New message from the Contact page</h2>
  <p>Reply to this email to answer the customer.</p>
  <p>Name: ${escapeHtml(v.name)}<br>Email: ${escapeHtml(v.email)}<br>Type: ${escapeHtml(v.type)}</p>
  <p>${escapeHtml(v.message).replace(/\n/g, '<br>')}</p>
</body></html>`,
  };
}

const record = (v) => ({ kind: 'Contact form', type: v.type, name: v.name, email: v.email, message: v.message });

module.exports = (req, res) => handleEnquiry(req, res, { label: 'contact', validate, buildEmail, record });

module.exports._setMailer = setMailer;
module.exports._resetLimits = resetLimits;
