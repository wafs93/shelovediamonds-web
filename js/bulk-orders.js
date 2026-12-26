/* ============================================
   SHELOVEDIAMONDS — BULK ORDER REQUESTS
   Collects pieces and quantities, then emails them through
   /api/bulk-enquiry or opens the same request in WhatsApp.
   ============================================ */

const BULK_OTHER = 'Not sure yet / something else';
let bulkRowCount = 0;

/* Only the live catalogue is offered: the local fallback list holds old pieces */
function bulkProducts() {
  return sldProductsAreLive ? SLD_PRODUCTS.filter(p => p.name) : [];
}

function fillBulkSelect(select, options) {
  select.replaceChildren(...options.map(([value, label]) => new Option(label, value)));
}

function updateBulkTones(row) {
  const product = bulkProducts().find(p => p.name === row.querySelector('[data-piece]').value);
  const tones = ((product && product.variants) || []).filter(v => v && v !== 'Default');
  fillBulkSelect(row.querySelector('[data-tone]'), [
    ['', tones.length ? 'Choose' : 'Any'],
    ...tones.map(t => [t, t]),
    ...(tones.length > 1 ? [['Mixed', 'Mixed']] : []),
  ]);
}

function addBulkRow() {
  const n = ++bulkRowCount;
  const row = document.createElement('div');
  row.className = 'bulk-piece';
  row.innerHTML = `
    <div>
      <label class="form-label" for="piece-${n}">Piece *</label>
      <select class="form-select" id="piece-${n}" data-piece></select>
    </div>
    <div>
      <label class="form-label" for="tone-${n}">Gold Tone</label>
      <select class="form-select" id="tone-${n}" data-tone></select>
    </div>
    <div>
      <label class="form-label" for="qty-${n}">How Many *</label>
      <input class="form-input" id="qty-${n}" data-qty type="number" min="1" max="100000" step="1" inputmode="numeric" placeholder="100" />
    </div>
    <button type="button" class="bulk-piece__remove" aria-label="Remove this piece">×</button>`;
  fillBulkSelect(row.querySelector('[data-piece]'), [
    ['', 'Choose a piece'],
    ...bulkProducts().map(p => [p.name, p.name]),
    [BULK_OTHER, BULK_OTHER],
  ]);
  updateBulkTones(row);
  row.querySelector('[data-piece]').addEventListener('change', () => updateBulkTones(row));
  row.querySelector('.bulk-piece__remove').addEventListener('click', () => row.remove());
  document.getElementById('bulk-pieces').appendChild(row);
  return row;
}

function readBulkForm() {
  const value = id => document.getElementById(id).value.trim();
  return {
    name: value('bulk-name'),
    business: value('bulk-business'),
    email: value('bulk-email'),
    phone: value('bulk-phone'),
    country: value('bulk-country'),
    neededBy: value('bulk-date'),
    notes: value('bulk-notes'),
    website: value('bulk-website'),
    pieces: [...document.querySelectorAll('.bulk-piece')].map(row => ({
      name: row.querySelector('[data-piece]').value,
      tone: row.querySelector('[data-tone]').value,
      quantity: Number(row.querySelector('[data-qty]').value),
    })),
  };
}

/* First problem with the pieces, or '' */
function bulkPiecesProblem(data) {
  if (data.pieces.some(p => !p.name)) return 'Please choose a piece on every line.';
  if (data.pieces.some(p => !Number.isInteger(p.quantity) || p.quantity < 1)) {
    return 'Please enter how many you need of each piece, as a whole number.';
  }
  return '';
}

function bulkWhatsappMessage(data) {
  return [
    'Hi SheLoveDiamonds, I would like a quote for a bulk order.',
    '',
    ...data.pieces.map(p => `- ${p.quantity} x ${p.name}${p.tone ? ` (${p.tone})` : ''}`),
    '',
    ...[['Name', data.name], ['Business', data.business], ['Delivery country', data.country], ['Needed by', data.neededBy], ['Notes', data.notes]]
      .filter(([, text]) => text)
      .map(([label, text]) => `${label}: ${text}`),
  ].join('\n').trim();
}

function showBulkError(message) {
  const el = document.getElementById('bulk-error');
  el.textContent = message;
  el.hidden = !message;
}

async function sendBulkRequest(event) {
  event.preventDefault();
  const data = readBulkForm();
  const problem = bulkPiecesProblem(data);
  showBulkError(problem);
  if (problem) return;

  const button = document.getElementById('bulk-submit');
  button.disabled = true;
  button.textContent = 'Sending…';
  try {
    const res = await fetch('/api/bulk-enquiry', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    const reply = await res.json().catch(() => ({}));
    if (!res.ok || !reply.ok) throw new Error(reply.error || "We couldn't send your request. Please try again, or send it on WhatsApp.");
    document.getElementById('bulk-form').style.display = 'none';
    document.getElementById('bulk-title').style.display = 'none';
    const done = document.getElementById('bulk-success');
    done.style.display = 'block';
    done.focus();
  } catch (err) {
    showBulkError(err instanceof TypeError
      ? "We couldn't reach the website. Please check your connection, or send it on WhatsApp."
      : err.message);
  } finally {
    button.disabled = false;
    button.textContent = 'Request a Quote';
  }
}

function sendBulkOnWhatsapp() {
  const data = readBulkForm();
  const problem = bulkPiecesProblem(data);
  showBulkError(problem);
  if (problem) return;
  window.open(`https://wa.me/${SLD_CONFIG.whatsapp}?text=${encodeURIComponent(bulkWhatsappMessage(data))}`, '_blank', 'noopener,noreferrer');
}

document.addEventListener('DOMContentLoaded', async () => {
  injectNav('bulk');
  injectFooter();
  document.getElementById('bulk-form').addEventListener('submit', sendBulkRequest);
  document.getElementById('bulk-whatsapp').addEventListener('click', sendBulkOnWhatsapp);
  document.getElementById('bulk-add').addEventListener('click', () => addBulkRow().querySelector('select').focus());
  await ensureProductsLoaded();
  addBulkRow();
});
