/* ============================================
   SHELOVEDIAMONDS — BUSINESS DASHBOARD
   Reads and saves through /api/admin, which refuses anything without a
   valid session token. Everything a customer typed is escaped with esc().
   ============================================ */
(() => {
  const TOKEN_KEY = 'sld_dashboard_token'; // shared with /dashboard
  const STUDIO_URL = 'https://shelovediamonds.sanity.studio';
  const TZ = 'Europe/London';
  const $ = (id) => document.getElementById(id);
  const state = { data: null, products: null, range: 30, orders: { q: '', status: '', from: '', to: '' }, customers: { q: '', group: '' }, enquiries: { q: '', status: 'open', kind: '' } };

  /* ── helpers ── */
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (pence, currency = 'gbp') => new Intl.NumberFormat('en-GB', { style: 'currency', currency: currency.toUpperCase() }).format((pence || 0) / 100);
  const date = (iso) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: TZ }).format(new Date(iso));
  const dateTime = (iso) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: TZ }).format(new Date(iso));
  const dayKey = (d) => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: TZ }).format(new Date(d));
  const addDays = (key, n) => { const d = new Date(`${key}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const has = (text, q) => String(text || '').toLowerCase().includes(q.trim().toLowerCase());
  const net = (o) => (o.payment === 'Pending' ? 0 : o.total - o.refunded);
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const empty = (title, text) => `<div class="empty"><h3>${esc(title)}</h3><p>${esc(text)}</p></div>`;

  let toastTimer;
  function toast(message) {
    $('toast').textContent = message;
    // The top layer, so it shows above an open side panel
    if ($('toast').showPopover) { if ($('toast').matches(':popover-open')) $('toast').hidePopover(); $('toast').showPopover(); }
    $('toast').classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $('toast').classList.remove('on'), 5000);
  }

  const TAGS = { 'New Order': 'new', New: 'new', Delivered: 'good', Resolved: 'good', Paid: 'good', Cancelled: 'bad', Refunded: 'bad', 'Part refunded': 'bad', Pending: 'gold', 'Payment Pending': 'gold', Shipped: 'gold' };
  const tag = (label) => `<span class="tag ${TAGS[label] ? `tag--${TAGS[label]}` : ''}">${esc(label)}</span>`;

  /* ── session ── */
  function token() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(TOKEN_KEY) || 'null');
      if (saved && typeof saved.token === 'string' && saved.expiresAt > Date.now()) return saved.token;
    } catch { /* fall through */ }
    return null;
  }

  function signOut(message = '') {
    try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* nothing stored */ }
    state.data = null;
    if ($('panel').open) $('panel').close();
    $('main').innerHTML = '';
    $('app').hidden = true;
    $('login').hidden = false;
    $('login-error').textContent = message;
    $('password').value = '';
    $('password').focus();
  }

  async function api(action, input = {}) {
    const key = token();
    if (!key) { signOut('Please sign in again.'); throw new Error('Please sign in again.'); }
    let res;
    try {
      res = await fetch('/api/admin', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-dashboard-key': key }, body: JSON.stringify({ ...input, action }) });
    } catch { throw new Error('No connection. Please check your internet and try again.'); }
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) { signOut('Please sign in again.'); throw new Error('Please sign in again.'); }
    if (!res.ok) throw new Error(body.error || 'Something went wrong. Please try again.');
    return body;
  }

  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    $('login-error').textContent = '';
    try {
      const res = await fetch('/api/dashboard-login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: $('password').value }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.token) throw new Error(body.error || 'Could not sign in. Please try again.');
      sessionStorage.setItem(TOKEN_KEY, JSON.stringify({ token: body.token, expiresAt: body.expiresAt }));
      $('password').value = '';
      start();
    } catch (err) {
      $('login-error').textContent = err instanceof TypeError ? 'No connection. Please try again.' : err.message;
    } finally { btn.disabled = false; }
  });

  /* ── data ── */
  async function refresh() {
    state.data = await api('load');
    const orders = state.data.orders.filter((o) => o.status === 'New Order').length;
    const enquiries = state.data.enquiries.filter((e) => e.status === 'New').length;
    for (const [id, n] of [['badge-orders', orders], ['badge-enquiries', enquiries]]) { $(id).textContent = n; $(id).hidden = !n; }
  }

  function customers() {
    const byEmail = new Map();
    const at = (email, name, phone) => {
      if (!byEmail.has(email)) byEmail.set(email, { email, name: '', phone: '', orders: [], enquiries: [], spent: 0, notes: [] });
      const c = byEmail.get(email);
      c.name = c.name || name || '';
      c.phone = c.phone || phone || '';
      return c;
    };
    for (const o of state.data.orders) {
      if (!o.email) continue;
      const c = at(o.email, o.name, o.phone);
      c.orders.push(o);
      c.spent += net(o);
    }
    for (const e of state.data.enquiries) if (e.email) at(e.email.toLowerCase(), e.name, e.phone).enquiries.push(e);
    for (const n of state.data.customerNotes) if (byEmail.has(n.email)) byEmail.get(n.email).notes = n.notes;
    return [...byEmail.values()].sort((a, b) => b.spent - a.spent || a.name.localeCompare(b.name));
  }

  /* ── overview ── */
  function buckets(range) {
    const today = dayKey(Date.now());
    const short = (key, opts) => new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: 'UTC' }).format(new Date(`${key}T12:00:00Z`));
    const dm = { day: 'numeric', month: 'short' };
    if (range === 'year') {
      const year = today.slice(0, 4);
      return Array.from({ length: Number(today.slice(5, 7)) }, (_, i) => {
        const m = `${year}-${String(i + 1).padStart(2, '0')}`;
        return { from: `${m}-01`, to: `${m}-31`, label: short(`${m}-01`, { month: 'short' }), full: short(`${m}-01`, { month: 'long', year: 'numeric' }) };
      });
    }
    const step = range === 90 ? 7 : 1;
    const count = range === 90 ? 13 : range;
    return Array.from({ length: count }, (_, i) => {
      const to = addDays(today, -(count - 1 - i) * step);
      const from = addDays(to, 1 - step);
      return { from, to, label: short(from, dm), full: step === 1 ? short(from, dm) : `${short(from, dm)} to ${short(to, dm)}` };
    });
  }

  function chart(range) {
    const bars = buckets(range).map((b) => {
      const list = state.data.orders.filter((o) => o.currency === 'gbp' && dayKey(o.createdAt) >= b.from && dayKey(o.createdAt) <= b.to && net(o) > 0);
      return { ...b, value: list.reduce((s, o) => s + net(o), 0), count: list.length };
    });
    const total = bars.reduce((s, b) => s + b.value, 0);
    const count = bars.reduce((s, b) => s + b.count, 0);
    const summary = `<p>${money(total)} from ${plural(count, 'order')}</p>`;
    if (!total) return `${summary}${empty('No sales in this period', 'Choose a longer period to see earlier sales.')}`;
    const W = Math.max(300, Math.min(1100, $('main').clientWidth - 80));
    const H = 240; const left = 52; const bottom = 26; const plot = W - left; const high = H - bottom - 14;
    const max = Math.max(...bars.map((b) => b.value));
    const unit = 10 ** Math.floor(Math.log10(max / 2));
    const tick = [1, 2, 5, 10].map((n) => n * unit).find((n) => n * 3 >= max) || unit * 10;
    const top = Math.ceil(max / tick) * tick;
    const y = (v) => H - bottom - (v / top) * high;
    let svg = '';
    for (let v = 0; v <= top; v += tick) svg += `<line x1="${left}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="#E8E0D4"/><text x="${left - 8}" y="${y(v) + 4}" text-anchor="end">£${Math.round(v / 100).toLocaleString('en-GB')}</text>`;
    const slot = plot / bars.length; const w = Math.min(36, Math.max(3, slot - 4)); const every = Math.ceil(bars.length / Math.max(2, Math.floor(plot / 64)));
    bars.forEach((b, i) => {
      const x = left + slot * i + (slot - w) / 2; const h = H - bottom - y(b.value); const r = Math.min(4, w / 2, h);
      const say = `${b.full}: ${money(b.value)}, ${plural(b.count, 'order')}`;
      svg += `<rect class="hit" x="${left + slot * i}" y="0" width="${slot}" height="${H - bottom}" data-tip="${esc(say)}" data-x="${(x + w / 2) / W}" data-y="${y(b.value) / H}"/>`;
      if (h > 0) svg += `<path class="bar" pointer-events="none" d="M${x} ${H - bottom}v${-(h - r)}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}v${h - r}z"/>`;
      if (i % every === 0) svg += `<text x="${x + w / 2}" y="${H - 6}" text-anchor="middle">${esc(b.label)}</text>`;
    });
    const rows = bars.filter((b) => b.count).map((b) => `<tr><td>${esc(b.full)}</td><td class="num">${b.count}</td><td class="num">${money(b.value)}</td></tr>`).join('');
    return `${summary}<div class="chart" id="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Sales chart. ${esc(`${money(total)} from ${plural(count, 'order')}`)}">${svg}</svg><div class="tip" id="tip" hidden></div></div>
      <details><summary>Show as a table</summary><table><thead><tr><th>Period</th><th class="num">Orders</th><th class="num">Sales</th></tr></thead><tbody>${rows}</tbody></table></details>`;
  }

  function bestSellers() {
    const byName = new Map();
    for (const o of state.data.orders) {
      if (net(o) <= 0) continue;
      for (const i of o.items) byName.set(i.name, (byName.get(i.name) || 0) + i.quantity);
    }
    return [...byName].sort((a, b) => b[1] - a[1]).slice(0, 5);
  }

  const orderRows = (list) => list.map((o) => `<tr data-open="order" data-id="${esc(o.id)}">
    <td><div><button class="link">${esc(o.number)}</button><small>${date(o.createdAt)}</small></div></td>
    <td data-l="Customer"><div>${esc(o.name || 'No name')}<small>${esc(o.email)}</small></div></td>
    <td data-l="Items"><div>${o.items.map((i) => `${i.quantity} x ${esc(i.name)}${i.options ? `<small>${esc(i.options)}</small>` : ''}`).join('<br>')}</div></td>
    <td data-l="Payment"><div>${tag(o.payment)}</div></td><td data-l="Status"><div>${tag(o.status)}</div></td>
    <td class="num" data-l="Amount"><div>${money(o.total, o.currency)}</div></td></tr>`).join('');
  const orderTable = (list) => `<table class="cards"><thead><tr><th>Order</th><th>Customer</th><th>Items</th><th>Payment</th><th>Status</th><th class="num">Amount</th></tr></thead><tbody>${orderRows(list)}</tbody></table>`;

  function overview() {
    const { orders, enquiries } = state.data;
    const gbp = orders.filter((o) => o.currency === 'gbp');
    const month = dayKey(Date.now()).slice(0, 7);
    const working = ['Payment Pending', 'Processing', 'Personalisation', 'Quality Check'];
    const stats = [
      ['Total revenue', money(gbp.reduce((s, o) => s + net(o), 0))],
      ['Revenue this month', money(gbp.filter((o) => dayKey(o.createdAt).startsWith(month)).reduce((s, o) => s + net(o), 0))],
      ['Total orders', orders.length],
      ['New orders', orders.filter((o) => o.status === 'New Order').length],
      ['Orders in progress', orders.filter((o) => working.includes(o.status)).length],
      ['Customers', customers().filter((c) => c.orders.length).length],
    ];
    const best = bestSellers();
    const ranges = [[7, '7 days'], [30, '30 days'], [90, '90 days'], ['year', 'This year']];
    return `<div class="head"><h1>Overview</h1><div class="row"><a class="btn btn--dark" href="#orders">View orders</a><a class="btn" href="#customers">View customers</a><a class="btn" href="${STUDIO_URL}" target="_blank" rel="noopener">Add a product</a></div></div>
      <dl class="stats">${stats.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      <section class="card"><div class="card__head"><h2>Sales</h2><div class="seg" role="group" aria-label="Period">${ranges.map(([v, l]) => `<button type="button" data-range="${v}" aria-pressed="${state.range === v}">${l}</button>`).join('')}</div></div>${chart(state.range)}</section>
      <section class="card"><div class="card__head"><h2>Recent orders</h2><a href="#orders">All orders</a></div>${orders.length ? orderTable(orders.slice(0, 5)) : empty('No orders yet', 'New orders appear here as soon as a customer pays.')}</section>
      <div class="two"><section class="card"><div class="card__head"><h2>Recent enquiries</h2><a href="#enquiries">All enquiries</a></div>${enquiries.length ? enquiryTable(enquiries.slice(0, 5)) : empty('No enquiries yet', 'Messages sent from the website appear here.')}</section>
      <section class="card"><div class="card__head"><h2>Best sellers</h2></div>${best.length ? `<table><thead><tr><th>Piece</th><th class="num">Sold</th></tr></thead><tbody>${best.map(([n, q]) => `<tr><td>${esc(n)}</td><td class="num">${q}</td></tr>`).join('')}</tbody></table>` : empty('No sales yet', 'Your most popular pieces will be listed here.')}</section></div>`;
  }

  /* ── orders ── */
  const field = (page, name, label, control) => `<label>${label}${control.replace('<input', `<input data-filter="${page}.${name}"`).replace('<select', `<select data-filter="${page}.${name}"`)}</label>`;
  const options = (list, value) => list.map(([v, l]) => `<option value="${esc(v)}"${v === value ? ' selected' : ''}>${esc(l)}</option>`).join('');

  function filteredOrders() {
    const f = state.orders;
    return state.data.orders.filter((o) => (!f.status || o.status === f.status) && (!f.from || dayKey(o.createdAt) >= f.from) && (!f.to || dayKey(o.createdAt) <= f.to)
      && (!f.q.trim() || has([o.number, o.name, o.email, o.phone, o.trackingNumber, ...o.items.flatMap((i) => [i.name, i.options])].join(' '), f.q)));
  }
  function ordersPage() {
    const f = state.orders;
    return `<div class="head"><h1>Orders</h1><button class="btn" data-export="orders">Download as CSV</button></div>
      <div class="filters">${field('orders', 'q', 'Search', `<input type="search" value="${esc(f.q)}" placeholder="Name, email, order or piece">`)}
      ${field('orders', 'status', 'Status', `<select>${options([['', 'All statuses'], ...state.data.statuses.order.map((s) => [s, s])], f.status)}</select>`)}
      ${field('orders', 'from', 'From', `<input type="date" value="${esc(f.from)}">`)}${field('orders', 'to', 'To', `<input type="date" value="${esc(f.to)}">`)}</div>
      ${state.data.truncated ? '<p class="notice">Showing the latest 1,000 orders. Older ones are in Stripe.</p>' : ''}<section class="card" id="results">${ordersResults()}</section>`;
  }
  function ordersResults() {
    const list = filteredOrders();
    if (!state.data.orders.length) return empty('No orders yet', 'New orders appear here as soon as a customer pays.');
    return list.length ? `<p class="muted">${plural(list.length, 'order')}</p>${orderTable(list)}` : empty('No orders match', 'Try a different search, status or date.');
  }

  /* ── customers ── */
  function filteredCustomers() {
    const f = state.customers;
    return customers().filter((c) => (!f.q.trim() || has(`${c.name} ${c.email} ${c.phone}`, f.q))
      && (!f.group || (f.group === 'repeat' ? c.orders.length > 1 : f.group === 'once' ? c.orders.length === 1 : c.orders.length === 0)));
  }
  function customersPage() {
    const f = state.customers;
    return `<div class="head"><h1>Customers</h1><button class="btn" data-export="customers">Download as CSV</button></div>
      <div class="filters">${field('customers', 'q', 'Search', `<input type="search" value="${esc(f.q)}" placeholder="Name, email or phone">`)}
      ${field('customers', 'group', 'Show', `<select>${options([['', 'Everyone'], ['repeat', 'Repeat customers'], ['once', 'Bought once'], ['never', 'Never purchased']], f.group)}</select>`)}</div>
      <section class="card" id="results">${customersResults()}</section>
      <p class="muted">Nobody has been asked for permission to receive marketing emails yet, so please do not use this list for promotions.</p>`;
  }
  function customersResults() {
    const list = filteredCustomers();
    if (!list.length) return empty('No customers to show', 'People appear here when they buy or send an enquiry.');
    return `<p class="muted">${plural(list.length, 'person', 'people')}</p><table class="cards"><thead><tr><th>Name</th><th>Phone</th><th class="num">Orders</th><th class="num">Spent</th><th>Last purchase</th></tr></thead><tbody>${list.map((c) => `<tr data-open="customer" data-id="${esc(c.email)}">
      <td><div><button class="link">${esc(c.name || c.email)}</button><small>${esc(c.email)}</small></div></td><td data-l="Phone"><div>${esc(c.phone || 'Not given')}</div></td>
      <td class="num" data-l="Orders"><div>${c.orders.length}</div></td><td class="num" data-l="Spent"><div>${money(c.spent)}</div></td><td data-l="Last purchase"><div>${c.orders.length ? date(c.orders[0].createdAt) : 'Never'}</div></td></tr>`).join('')}</tbody></table>`;
  }

  /* ── enquiries ── */
  const enquiryTable = (list) => `<table class="cards"><thead><tr><th>From</th><th>About</th><th>Status</th></tr></thead><tbody>${list.map((e) => `<tr data-open="enquiry" data-id="${esc(e.id)}">
    <td><div><button class="link">${esc(e.name)}</button><small>${dateTime(e.receivedAt)}</small></div></td><td data-l="About"><div>${esc(e.type)}</div></td><td data-l="Status"><div>${tag(e.status)}</div></td></tr>`).join('')}</tbody></table>`;
  function enquiriesPage() {
    const f = state.enquiries;
    const types = [...new Set(state.data.enquiries.map((e) => e.type))].sort();
    return `<div class="head"><h1>Enquiries</h1></div><div class="filters">${field('enquiries', 'q', 'Search', `<input type="search" value="${esc(f.q)}" placeholder="Name, email or message">`)}
      ${field('enquiries', 'status', 'Status', `<select>${options([['open', 'Open'], ['', 'All'], ...state.data.statuses.enquiry.map((s) => [s, s])], f.status)}</select>`)}
      ${field('enquiries', 'kind', 'About', `<select>${options([['', 'Everything'], ...types.map((t) => [t, t])], f.kind)}</select>`)}</div><section class="card" id="results">${enquiriesResults()}</section>`;
  }
  function enquiriesResults() {
    const f = state.enquiries;
    const list = state.data.enquiries.filter((e) => (!f.status || (f.status === 'open' ? ['New', 'In Progress'].includes(e.status) : e.status === f.status))
      && (!f.kind || e.type === f.kind) && (!f.q.trim() || has(`${e.name} ${e.email} ${e.phone} ${e.message}`, f.q)));
    if (!state.data.enquiries.length) return empty('No enquiries yet', 'Messages from the Contact and Bulk Orders pages appear here. Earlier ones are only in your email.');
    return list.length ? enquiryTable(list) : empty('No enquiries match', 'Try a different search or status.');
  }

  /* ── products (view only until phase 3) ── */
  function productsPage() {
    const list = state.products;
    const body = list === null ? '<p>Loading products…</p>' : !list || !list.length ? empty('Products could not be loaded', 'Please refresh the page.')
      : `<table class="cards"><thead><tr><th>Piece</th><th>Category</th><th>On the website</th><th class="num">Price</th></tr></thead><tbody>${list.map((p) => `<tr>
        <td><div class="row">${p.mainImage ? `<img class="thumb" src="${esc(p.mainImage)}${p.mainImage.startsWith('https://cdn.sanity.io') ? '?w=112' : ''}" alt="" loading="lazy">` : ''}<a href="/product?slug=${encodeURIComponent(p.slug)}" target="_blank" rel="noopener">${esc(p.name)}</a></div></td>
        <td data-l="Category"><div>${esc(p.category)}</div></td><td data-l="On the website"><div>${tag(isProductSoldOut(p) ? unavailableLabel(p) : 'On sale')}</div></td><td class="num" data-l="Price"><div>${p.price ? money(Math.round(p.price * 100)) : 'None'}</div></td></tr>`).join('')}</tbody></table>`;
    return `<div class="head"><h1>Products</h1><a class="btn btn--dark" href="${STUDIO_URL}" target="_blank" rel="noopener">Add or edit in Sanity</a></div>
      <p class="notice">This page shows what is on the website. Adding and editing still happens in Sanity for now.</p><section class="card">${body}</section>`;
  }

  /* ── side panel ── */
  const notesBlock = (action, id, notes) => `<section><h3>Private notes</h3>${notes.length ? `<ul class="list">${notes.map((n) => `<li><p class="pre">${esc(n.text)}</p><span class="muted">${dateTime(n.at)}</span></li>`).join('')}</ul><br>` : ''}
    <form data-action="${action}" data-id="${esc(id)}"><label>New note<textarea name="text" maxlength="2000" required></textarea></label><button class="btn" ${state.data.canSave ? '' : 'disabled'}>Save note</button></form></section>`;
  const historyBlock = (list) => (list.length ? `<section><h3>History</h3><ul class="list">${[...list].reverse().map((h) => `<li>${esc(h.what)}<br><span class="muted">${dateTime(h.at)}</span></li>`).join('')}</ul></section>` : '');
  const panelHead = (title, sub) => `<div class="panel__head"><div><h2 id="panel-title">${esc(title)}</h2><p class="muted">${sub}</p></div><button class="btn" data-close>Close</button></div>${state.data.canSave ? '' : '<p class="notice">Saving is switched off until the website key for Sanity is replaced.</p>'}`;
  const mail = (email) => `<a href="mailto:${encodeURIComponent(email).replace('%40', '@')}">${esc(email)}</a>`;
  const phone = (n) => `<a href="tel:${esc(n.replace(/[^\d+]/g, ''))}">${esc(n)}</a>`;

  const PANELS = {
    order(id) {
      const o = state.data.orders.find((x) => x.id === id);
      if (!o) return '';
      return `${panelHead(`Order ${o.number}`, `${dateTime(o.createdAt)}`)}
        <section><h3>Pieces</h3><ul class="list">${o.items.map((i) => `<li>${i.quantity} x ${esc(i.name)} <span class="muted">${money(i.amount, o.currency)}</span>${i.tone ? `<br>Gold tone: ${esc(i.tone)}` : ''}${i.size ? `<br>Size: ${esc(i.size)}` : ''}${i.engraving ? `<div class="engrave">Engraving: “${esc(i.engraving)}”</div>` : ''}</li>`).join('')}</ul></section>
        <section><h3>Payment</h3><p>${tag(o.payment)} ${money(o.total, o.currency)}${o.discount ? `<br>Discount: ${money(o.discount, o.currency)}` : ''}${o.refunded ? `<br>Refunded: ${money(o.refunded, o.currency)}` : ''}</p>
          ${o.paymentId ? `<p><a href="https://dashboard.stripe.com/payments/${encodeURIComponent(o.paymentId)}" target="_blank" rel="noopener">Open in Stripe</a></p>` : ''}</section>
        <section><h3>Customer</h3><p>${esc(o.name)}<br>${o.email ? mail(o.email) : ''}${o.phone ? `<br>${phone(o.phone)}` : ''}</p><br><h3>Deliver to</h3><p>${o.address.map(esc).join('<br>') || 'No address given'}</p>${o.toNigeria ? '<p class="engrave">Nigeria order: the rider fee is paid separately. Confirm it before sending.</p>' : ''}</section>
        <section><h3>Update order</h3><form data-action="order.update" data-id="${esc(o.id)}"><label>Status<select name="status">${options(state.data.statuses.order.map((s) => [s, s]), o.status)}</select></label>
          <label>Delivery company<input type="text" name="carrier" maxlength="60" value="${esc(o.carrier)}"></label><label>Tracking number<input type="text" name="trackingNumber" maxlength="80" value="${esc(o.trackingNumber)}"></label>
          <label class="check"><input type="checkbox" name="notify">Email the customer about this status</label><p class="muted">Changing the status here does not refund or cancel the payment. Do that in Stripe.</p><button class="btn btn--dark" ${state.data.canSave ? '' : 'disabled'}>Save changes</button></form></section>
        ${notesBlock('order.note', o.id, o.notes)}${historyBlock(o.history)}`;
    },
    customer(email) {
      const c = customers().find((x) => x.email === email);
      if (!c) return '';
      return `${panelHead(c.name || c.email, plural(c.orders.length, 'order'))}<section><h3>Contact</h3><p>${mail(c.email)}${c.phone ? `<br>${phone(c.phone)}` : ''}</p><p>Total spent: ${money(c.spent)}<br>Marketing emails: not asked yet</p></section>
        <section><h3>Orders</h3>${c.orders.length ? `<ul class="list">${c.orders.map((o) => `<li><button class="link" data-open="order" data-id="${esc(o.id)}">${esc(o.number)}</button> ${money(o.total, o.currency)} ${tag(o.status)}<br><span class="muted">${date(o.createdAt)}: ${o.items.map((i) => esc(i.name)).join(', ')}</span></li>`).join('')}</ul>` : '<p class="muted">No purchases yet.</p>'}</section>
        ${c.enquiries.length ? `<section><h3>Enquiries</h3><ul class="list">${c.enquiries.map((e) => `<li><button class="link" data-open="enquiry" data-id="${esc(e.id)}">${esc(e.type)}</button> <span class="muted">${date(e.receivedAt)}</span></li>`).join('')}</ul></section>` : ''}${notesBlock('customer.note', c.email, c.notes)}`;
    },
    enquiry(id) {
      const e = state.data.enquiries.find((x) => x.id === id);
      if (!e) return '';
      return `${panelHead(e.name, `${esc(e.type)}, ${dateTime(e.receivedAt)}`)}<section><p class="pre">${esc(e.message)}</p></section>
        <section><h3>Reply</h3><p>${mail(e.email)}${e.phone ? `<br>${phone(e.phone)}` : ''}</p><br><a class="btn btn--dark" href="mailto:${encodeURIComponent(e.email).replace('%40', '@')}?subject=${encodeURIComponent('Your SheLoveDiamonds enquiry')}">Reply by email</a></section>
        <section><h3>Status</h3><form data-action="enquiry.update" data-id="${esc(e.id)}"><label>Status<select name="status">${options(state.data.statuses.enquiry.map((s) => [s, s]), e.status)}</select></label><button class="btn btn--dark" ${state.data.canSave ? '' : 'disabled'}>Save status</button></form></section>
        ${notesBlock('enquiry.note', e.id, e.notes)}${historyBlock(e.history)}`;
    },
  };
  let open = null;
  function showPanel(kind, id) {
    const html = PANELS[kind](id);
    if (!html) return;
    open = { kind, id };
    $('panel').innerHTML = `<div class="panel__in">${html}</div>`;
    if (!$('panel').open) $('panel').showModal();
    $('panel').scrollTop = 0;
  }
  $('panel').addEventListener('click', (e) => { if (e.target === $('panel') || e.target.closest('[data-close]')) $('panel').close(); });
  $('panel').addEventListener('close', () => { open = null; });

  $('panel').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    const { action, id } = form.dataset;
    const values = Object.fromEntries(new FormData(form));
    if (action === 'order.update') {
      values.notify = form.elements.notify.checked;
      if (values.notify && !state.data.statuses.notify.includes(values.status)) { toast('There is no customer email for that status.'); return; }
      if (values.notify && !window.confirm(`Email this customer that their order is now "${values.status}"?`)) return;
    }
    const btn = form.querySelector('button');
    btn.disabled = true;
    try {
      const done = await api(action, { ...values, ...(action === 'customer.note' ? { email: id } : { id }) });
      const current = open;
      let message = done.warning || (done.notified ? 'Saved. The customer has been emailed.' : 'Saved.');
      try { await refresh(); } catch { message += ' Please refresh the page to see it.'; }
      if (state.data) { render(); if (current && open) showPanel(current.kind, current.id); }
      toast(message);
    } catch (err) { btn.disabled = false; toast(err.message); }
  });

  /* ── CSV ── */
  function download(name, rows) {
    // A leading = + - @ would run as a formula in Excel
    const cell = (v) => { const s = String(v == null ? '' : v); return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([`\uFEFF${rows.map((r) => r.map(cell).join(',')).join('\r\n')}`], { type: 'text/csv;charset=utf-8' }));
    link.download = `${name}-${dayKey(Date.now())}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  const EXPORTS = {
    orders: () => download('orders', [['Order', 'Date', 'Customer', 'Email', 'Phone', 'Pieces', 'Total', 'Refunded', 'Currency', 'Payment', 'Status', 'Delivery company', 'Tracking', 'Address'],
      ...filteredOrders().map((o) => [o.number, dateTime(o.createdAt), o.name, o.email, o.phone, o.items.map((i) => `${i.quantity} x ${i.name}${i.options ? ` (${i.options})` : ''}`).join('; '), (o.total / 100).toFixed(2), (o.refunded / 100).toFixed(2), o.currency.toUpperCase(), o.payment, o.status, o.carrier, o.trackingNumber, o.address.join(', ')])]),
    customers: () => download('customers', [['Name', 'Email', 'Phone', 'Orders', 'Spent GBP', 'Last purchase', 'Marketing permission'], ...filteredCustomers().map((c) => [c.name, c.email, c.phone, c.orders.length, (c.spent / 100).toFixed(2), c.orders.length ? date(c.orders[0].createdAt) : '', 'Not asked'])]),
  };

  /* ── pages ── */
  const PAGES = { overview, orders: ordersPage, customers: customersPage, products: productsPage, enquiries: enquiriesPage };
  const RESULTS = { orders: ordersResults, customers: customersResults, enquiries: enquiriesResults };
  const page = () => (Object.prototype.hasOwnProperty.call(PAGES, location.hash.slice(1)) ? location.hash.slice(1) : 'overview');

  function render() {
    if (!state.data) return;
    const current = page();
    document.querySelectorAll('.side__link').forEach((a) => { if (a.hash === `#${current}`) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    const warning = state.data.canSave || current === 'products' ? '' : '<p class="notice">Orders and customers are up to date, but statuses, notes and enquiries cannot be saved yet. The website key for Sanity needs replacing with one that can save.</p>';
    $('main').innerHTML = warning + PAGES[current]();
    if (current === 'products' && state.products === null) {
      fetchSanityProducts().then((list) => { state.products = list || []; }, () => { state.products = []; }).then(() => { if (page() === 'products') render(); });
    }
  }
  function menu(on) { $('side').classList.toggle('on', on); $('shade').hidden = !on; $('menu-btn').setAttribute('aria-expanded', String(on)); }
  $('menu-btn').addEventListener('click', () => menu(!$('side').classList.contains('on')));
  $('shade').addEventListener('click', () => menu(false));
  $('side').addEventListener('click', (e) => { if (e.target.closest('a')) menu(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') menu(false); });
  $('logout').addEventListener('click', () => { menu(false); signOut(); });
  window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); $('main').focus({ preventScroll: true }); });

  document.addEventListener('click', (e) => {
    const opener = e.target.closest('[data-open]');
    if (opener && !e.target.closest('a')) { showPanel(opener.dataset.open, opener.dataset.id); return; }
    const range = e.target.closest('[data-range]');
    if (range) { state.range = range.dataset.range === 'year' ? 'year' : Number(range.dataset.range); const at = window.scrollY; render(); window.scrollTo(0, at); document.querySelector(`[data-range="${state.range}"]`).focus({ preventScroll: true }); return; }
    const csv = e.target.closest('[data-export]');
    if (csv) EXPORTS[csv.dataset.export]();
  });
  $('main').addEventListener('input', (e) => {
    const key = e.target.dataset.filter;
    if (!key) return;
    const [name, prop] = key.split('.');
    state[name][prop] = e.target.value;
    $('results').innerHTML = RESULTS[name]();
  });
  const showTip = (e) => {
    const tip = $('tip');
    if (!tip) return;
    const hit = e.target.closest && e.target.closest('.hit');
    tip.hidden = !hit;
    if (!hit) return;
    const box = $('chart').getBoundingClientRect();
    tip.textContent = hit.dataset.tip;
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.min(box.width - half, Math.max(half, hit.dataset.x * box.width))}px`;
    tip.style.top = `${Math.max(30, hit.dataset.y * box.height - 6)}px`;
  };
  $('main').addEventListener('pointermove', showTip);
  $('main').addEventListener('pointerdown', showTip);

  async function start() {
    $('login').hidden = true;
    $('app').hidden = false;
    $('main').innerHTML = '<p>Loading your business…</p>';
    try { await refresh(); render(); } catch (err) {
      if (token()) { $('main').innerHTML = `${empty('The dashboard could not load', err.message)}<p class="empty"><button class="btn" id="retry">Try again</button></p>`; $('retry').addEventListener('click', start); }
    }
  }
  if (token()) start(); else signOut();
})();
