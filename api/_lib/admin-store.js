/* ============================================
   SHELOVEDIAMONDS — PRIVATE BUSINESS RECORDS
   Order statuses, notes, tracking and website enquiries for /admin, kept
   in the existing Sanity dataset. Every id starts with "admin.": Sanity
   never serves an id containing a dot to the public, only to a request
   with a token. Keep that prefix, or the records become public.
   Saving needs SANITY_API_TOKEN to have Editor access.
   ============================================ */

const crypto = require('node:crypto');

const API_VERSION = '2025-01-01';
const TYPES = { order: 'adminOrder', customer: 'adminCustomer', enquiry: 'adminEnquiry' };
const TIMEOUT_MS = 8000;

class StoreError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'StoreError';
    this.status = status;
  }
}

function url(path) {
  const project = process.env.SANITY_PROJECT_ID || 'suyafnjq';
  return `https://${project}.api.sanity.io/v${API_VERSION}/data/${path}/${process.env.SANITY_DATASET || 'production'}`;
}

function headers() {
  if (!process.env.SANITY_API_TOKEN) throw new StoreError('SANITY_API_TOKEN is not set', 401);
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.SANITY_API_TOKEN}` };
}

async function mutate(mutations, { dryRun = false, timeout = TIMEOUT_MS } = {}) {
  const res = await fetch(`${url('mutate')}${dryRun ? '?dryRun=true' : ''}`, {
    method: 'POST', headers: headers(), body: JSON.stringify({ mutations }), signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) throw new StoreError(`Sanity mutate failed: ${res.status}`, res.status);
}

async function readAll() {
  const query = `{
    "orders": *[_type == "${TYPES.order}"][0...2000],
    "customers": *[_type == "${TYPES.customer}"][0...2000],
    "enquiries": *[_type == "${TYPES.enquiry}"] | order(receivedAt desc)[0...500]
  }`;
  const res = await fetch(`${url('query')}?query=${encodeURIComponent(query)}`, { headers: headers(), signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new StoreError(`Sanity query failed: ${res.status}`, res.status);
  return (await res.json()).result || {};
}

/* Is the token allowed to save? Nothing is written. */
async function canWrite() {
  try {
    await mutate([{ createIfNotExists: { _id: 'admin.check', _type: 'adminCheck' } }], { dryRun: true });
    return true;
  } catch {
    return false;
  }
}

const orderId = (sessionId) => `admin.order.${sessionId}`;
// The email itself is not used as an id
const customerId = (email) => `admin.customer.${crypto.createHash('sha256').update(email).digest('hex').slice(0, 40)}`;

/* Creates the record if needed, then sets fields and appends to its lists */
async function save(doc, { set = {}, notes = [], history = [] }) {
  const stamp = (entry) => ({ _key: crypto.randomUUID(), at: new Date().toISOString(), ...entry });
  const mutations = [
    { createIfNotExists: { ...doc, notes: [], history: [] } },
    { patch: { id: doc._id, set: { ...set, updatedAt: new Date().toISOString() }, setIfMissing: { notes: [], history: [] } } },
  ];
  if (notes.length) mutations.push({ patch: { id: doc._id, insert: { after: 'notes[-1]', items: notes.map(stamp) } } });
  if (history.length) mutations.push({ patch: { id: doc._id, insert: { after: 'history[-1]', items: history.map(stamp) } } });
  await mutate(mutations);
}

/* Changes a record only if it already exists */
async function saveExisting(id, changes) {
  const stamp = (entry) => ({ _key: crypto.randomUUID(), at: new Date().toISOString(), ...entry });
  const mutations = [{ patch: { id, set: { ...(changes.set || {}), updatedAt: new Date().toISOString() }, setIfMissing: { notes: [], history: [] } } }];
  for (const field of ['notes', 'history']) {
    if (changes[field] && changes[field].length) {
      mutations.push({ patch: { id, insert: { after: `${field}[-1]`, items: changes[field].map(stamp) } } });
    }
  }
  await mutate(mutations);
}

/* Website forms. The caller treats a failure as harmless: the email is what matters. */
async function saveEnquiry(enquiry) {
  await mutate([{ create: {
    _id: `admin.enquiry.${crypto.randomUUID()}`, _type: TYPES.enquiry, status: 'New', notes: [], history: [],
    receivedAt: new Date().toISOString(), ...enquiry,
  } }], { timeout: 4000 });
}

module.exports = { TYPES, StoreError, readAll, canWrite, orderId, customerId, save, saveExisting, saveEnquiry };
