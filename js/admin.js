/* ============================================
   SHELOVEDIAMONDS — BUSINESS DASHBOARD
   Reads and saves through /api/admin, which refuses anything without a
   valid session token. Everything a customer typed is escaped with esc().
   ============================================ */
(() => {
  const TOKEN_KEY = 'sld_dashboard_token'; // shared with /dashboard
  const STUDIO_URL = 'https://shelovediamonds.sanity.studio';
  const TZ = 'Europe/London';
  const PER_PAGE = 20;
  const $ = (id) => document.getElementById(id);
  const state = {
    data: null, products: null, range: 30, view: 'chart',
    orders: { q: '', status: '', from: '', to: '', page: 1 }, customers: { q: '', group: '', page: 1 },
    enquiries: { q: '', status: 'open', kind: '', page: 1 }, products_: { q: '', category: '', state: '', page: 1 },
  };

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
  const ic = (name) => `<svg class="ic" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const empty = (icon, title, text) => `<div class="empty">${ic(icon)}<h3>${esc(title)}</h3><p>${esc(text)}</p></div>`;
  const initials = (name) => String(name || '').trim().replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => [...w][0].toUpperCase()).join('');

  // Small conveniences for this device only: her name and the menu width
  const pref = {
    get(key) { try { return localStorage.getItem(`sld_admin_${key}`) || ''; } catch { return ''; } },
    set(key, value) { try { localStorage.setItem(`sld_admin_${key}`, value); } catch { /* private browsing */ } },
  };

  let toastTimer;
  function toast(message, bad = false) {
    const el = $('toast');
    el.innerHTML = ic(bad ? 'triangle-alert' : 'circle-check') + `<span>${esc(message)}</span>`;
    el.classList.toggle('bad', bad);
    // The top layer, so it shows above an open side panel
    if (el.matches(':popover-open')) el.hidePopover();
    el.showPopover();
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { if (el.matches(':popover-open')) el.hidePopover(); }, 5000);
  }

  function ask(question, yes) {
    const box = $('confirm');
    $('confirm-text').textContent = question;
    box.querySelector('[value=yes]').textContent = yes;
    box.showModal();
    return new Promise((resolve) => {
      let answer = false;
      box.onclick = (e) => { const b = e.target.closest('button'); if (b) { answer = b.value === 'yes'; box.close(); } };
      box.onclose = () => resolve(answer);
    });
  }

  const TAGS = {
    'New Order': 'blue', New: 'blue', 'Coming soon': 'blue', 'Payment Pending': 'amber', Pending: 'amber', Processing: 'amber', Personalisation: 'amber', 'Quality Check': 'amber', 'In Progress': 'amber',
    Shipped: 'purple', Delivered: 'green', Resolved: 'green', Paid: 'green', 'On sale': 'green', Cancelled: 'red', Refunded: 'red', 'Part refunded': 'red',
  };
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
    for (const id of ['panel', 'confirm']) if ($(id).open) $(id).close();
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
  const newOrders = () => state.data.orders.filter((o) => o.status === 'New Order');
  const newEnquiries = () => state.data.enquiries.filter((e) => e.status === 'New');

  async function refresh() {
    state.data = await api('load');
    const counts = { orders: newOrders().length, enquiries: newEnquiries().length };
    document.querySelectorAll('[data-count]').forEach((el) => { const n = counts[el.dataset.count]; el.textContent = n > 99 ? '99+' : n; el.hidden = !n; });
    const total = counts.orders + counts.enquiries;
    $('bell-dot').hidden = !total;
    $('bell').setAttribute('aria-label', total ? `Notifications: ${total} new` : 'Notifications');
    const line = (page, icon, text) => `<a class="item" href="#${page}" data-new="${page}"><span class="face">${ic(icon)}</span><span class="item__t"><b>${text}</b><small>Open the list</small></span></a>`;
    $('alerts').innerHTML = (counts.orders ? line('orders', 'shopping-bag', plural(counts.orders, 'new order')) : '') + (counts.enquiries ? line('enquiries', 'mail', plural(counts.enquiries, 'new enquiry', 'new enquiries')) : '')
      || '<p class="muted">Nothing new. You are up to date.</p>';
  }

  function loadProducts() {
    if (state.products !== null) return;
    fetchSanityProducts().then((list) => { state.products = list || []; }, () => { state.products = []; }).then(() => {
      if (state.data && ['overview', 'products', 'orders'].includes(page())) { if (page() === 'orders') results('orders'); else render(); }
    });
  }
  const small = (src) => (src.startsWith('https://cdn.sanity.io') ? `${src}?w=160&h=160&fit=crop` : src);
  const pic = (src) => (src ? `<img class="pic" src="${esc(small(src))}" alt="" loading="lazy">` : `<span class="pic">${ic('gem')}</span>`);
  /* The photo of a piece, in the gold tone that was bought when there is one */
  function itemPic(item) {
    const p = (state.products || []).find((x) => x.name.toLowerCase() === item.name.toLowerCase());
    if (!p) return pic('');
    const i = p.variants.findIndex((v) => v === item.tone);
    return pic((i >= 0 && p.images[i]) || p.mainImage);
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

  function sales(range) {
    const bars = buckets(range).map((b) => {
      const list = state.data.orders.filter((o) => o.currency === 'gbp' && dayKey(o.createdAt) >= b.from && dayKey(o.createdAt) <= b.to && net(o) > 0);
      return { ...b, value: list.reduce((s, o) => s + net(o), 0), count: list.length };
    });
    return { bars, total: bars.reduce((s, b) => s + b.value, 0), count: bars.reduce((s, b) => s + b.count, 0) };
  }

  function drawSales() {
    const box = $('sales');
    if (!box) return;
    const { bars, total, count } = sales(state.range);
    $('sales-sums').innerHTML = `<div><b class="num">${money(total)}</b><span class="muted">Sales</span></div><div><b class="num">${count}</b><span class="muted">${count === 1 ? 'Order' : 'Orders'}</span></div>`;
    if (!total) { box.innerHTML = empty('calendar', 'No sales in this period', 'Choose a longer period to see earlier sales.'); return; }
    if (state.view === 'table') {
      box.innerHTML = `<table><thead><tr><th>Period</th><th class="num">Orders</th><th class="num">Sales</th></tr></thead><tbody>${bars.filter((b) => b.count).reverse().map((b) => `<tr><td>${esc(b.full)}</td><td class="num">${b.count}</td><td class="num">${money(b.value)}</td></tr>`).join('')}</tbody></table>`;
      return;
    }
    const W = Math.max(260, box.clientWidth); const H = W < 500 ? 230 : 280;
    const max = Math.max(...bars.map((b) => b.value));
    const unit = 10 ** Math.floor(Math.log10(max / 3));
    const tick = [1, 2, 5, 10].map((n) => n * unit).find((n) => n * 4 >= max) || unit * 10;
    const top = Math.ceil(max / tick) * tick;
    const label = (v) => `£${(v / 100).toLocaleString('en-GB', { maximumFractionDigits: tick < 100 ? 2 : 0 })}`;
    const left = 14 + label(top).length * 7.5; const foot = 28; const plot = W - left; const high = H - foot - 12;
    const y = (v) => H - foot - (v / top) * high;
    const slot = plot / bars.length; const w = Math.min(32, Math.max(4, slot * 0.6)); const every = Math.ceil(bars.length / Math.max(3, Math.floor(plot / 72)));
    let svg = '';
    for (let v = 0; v <= top; v += tick) svg += `<line x1="${left}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="${v ? '#EFEBE4' : '#CFC7BB'}"/><text x="${left - 10}" y="${y(v) + 4}" text-anchor="end">${label(v)}</text>`;
    bars.forEach((b, i) => {
      const x = left + slot * i + (slot - w) / 2; const h = H - foot - y(b.value); const r = Math.min(4, w / 2, h);
      svg += `<g data-tip="${i}" data-x="${x + w / 2}" data-y="${y(b.value)}"><rect class="band" x="${left + slot * i}" y="8" width="${slot}" height="${H - foot - 8}" rx="4" fill-opacity=".6"/>${h > 0 ? `<path class="bar" d="M${x} ${H - foot}v${-(h - r)}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}v${h - r}z"/>` : ''}</g>`;
      if ((bars.length - 1 - i) % every === 0) svg += `<text x="${Math.min(x + w / 2, W - 18)}" y="${H - 6}" text-anchor="middle">${esc(b.label)}</text>`;
    });
    box.innerHTML = `<div class="chart" id="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Sales chart: ${esc(`${money(total)} from ${plural(count, 'order')}`)}. Choose Table to read the figures.">${svg}</svg><div class="tip" id="tip"></div></div>`;
    state.tips = bars.map((b) => `<b>${money(b.value)}</b>${esc(b.full)}, ${plural(b.count, 'order')}`);
  }

  function bestSellers() {
    const byName = new Map();
    for (const o of state.data.orders) {
      if (net(o) <= 0) continue;
      for (const i of o.items) { const at = byName.get(i.name) || { name: i.name, sold: 0 }; at.sold += i.quantity; byName.set(i.name, at); }
    }
    return [...byName.values()].sort((a, b) => b.sold - a.sold).slice(0, 5);
  }

  /* This month so far against the same days last month. Shown only when last month has sales to compare with. */
  function monthTrend(gbp) {
    const today = dayKey(Date.now()); const [y, m, d] = today.split('-').map(Number);
    const sum = (from, to) => gbp.filter((o) => dayKey(o.createdAt) >= from && dayKey(o.createdAt) <= to).reduce((s, o) => s + net(o), 0);
    const now = sum(`${today.slice(0, 7)}-01`, today);
    const lastMonth = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
    const before = sum(`${lastMonth}-01`, `${lastMonth}-${String(d).padStart(2, '0')}`);
    if (!before) return { now, note: 'After refunds' };
    const change = Math.round(((now - before) / before) * 100);
    return { now, note: change ? `<span class="${change > 0 ? 'up' : 'down'}">${change > 0 ? 'Up' : 'Down'} ${Math.abs(change)}%</span> on the same days last month` : 'Same as these days last month' };
  }

  const orderItem = (o) => `<button class="item" data-open="order" data-id="${esc(o.id)}">${o.items[0] ? itemPic(o.items[0]) : pic('')}<span class="item__t"><b>${esc(o.name || o.email || 'No name')}</b><small>${esc(o.number)}, ${date(o.createdAt)}</small></span><span class="item__e"><b class="num">${money(o.total, o.currency)}</b>${tag(o.status)}</span></button>`;
  const enquiryItem = (e) => `<button class="item" data-open="enquiry" data-id="${esc(e.id)}"><span class="face">${esc(initials(e.name))}</span><span class="item__t"><b>${esc(e.name)}</b><small>${esc(e.type)}, ${date(e.receivedAt)}</small></span><span class="item__e">${tag(e.status)}</span></button>`;
  const customerItem = (c) => `<button class="item" data-open="customer" data-id="${esc(c.email)}"><span class="face">${esc(initials(c.name || c.email))}</span><span class="item__t"><b>${esc(c.name || c.email)}</b><small>${plural(c.orders.length, 'order')}</small></span><span class="item__e"><b class="num">${money(c.spent)}</b></span></button>`;
  const more = (href, text) => `<a class="more" href="${href}">${text}${ic('arrow-right')}</a>`;

  function overview() {
    const { orders, enquiries } = state.data;
    const gbp = orders.filter((o) => o.currency === 'gbp');
    const paid = gbp.filter((o) => net(o) > 0);
    const total = paid.reduce((s, o) => s + net(o), 0);
    const month = monthTrend(gbp);
    const people = customers().filter((c) => c.orders.length);
    const repeat = people.filter((c) => c.orders.length > 1).length;
    const working = orders.filter((o) => ['Payment Pending', 'Processing', 'Personalisation', 'Quality Check'].includes(o.status)).length;
    const fresh = newOrders().length;
    const kpis = [
      ['Total revenue', money(total), 'After refunds', 'pound-sterling'],
      ['Revenue this month', money(month.now), month.note, 'calendar'],
      ['Total orders', orders.length, paid.length ? `${money(total / paid.length)} on average` : 'No sales yet', 'package'],
      ['New orders', fresh, fresh ? 'Waiting for you' : 'All dealt with', 'sparkles'],
      ['Orders in progress', working, 'Being prepared', 'hourglass'],
      ['Customers', people.length, repeat ? `${repeat} bought more than once` : 'None have bought twice yet', 'users'],
    ];
    const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
    const name = pref.get('name');
    const hello = `Good ${hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening'}${name ? `, ${esc(name)}` : ''}`;
    const today = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());
    const best = bestSellers();
    const ranges = [[7, '7 days'], [30, '30 days'], [90, '90 days'], ['year', 'This year']];
    const seg = (list, key, value, label) => `<div class="seg" role="group" aria-label="${label}">${list.map(([v, l]) => `<button type="button" data-${key}="${v}" aria-pressed="${value === v}">${l}</button>`).join('')}</div>`;
    return `<div class="head"><div><h1>${hello}</h1><p>${today}. Here is how SheLoveDiamonds is doing.</p></div><div class="row"><a class="btn btn--dark" href="${STUDIO_URL}" target="_blank" rel="noopener">${ic('plus')}Add product</a></div></div>
      <dl class="kpis">${kpis.map(([k, v, n, i]) => `<div class="card kpi"><dt>${k}</dt><span class="kpi__ic">${ic(i)}</span><dd class="num">${esc(v)}</dd><dd>${n}</dd></div>`).join('')}</dl>
      <div class="grid"><div class="stack">
        <section class="card"><div class="card__head"><h2>Sales overview</h2>${seg(ranges, 'range', state.range, 'Period')}</div>
          <div class="card__head"><div class="sums" id="sales-sums"></div>${seg([['chart', 'Chart'], ['table', 'Table']], 'view', state.view, 'Show as')}</div><div id="sales"></div></section>
        <section class="card"><div class="card__head"><h2>Recent orders</h2>${more('#orders', 'View all')}</div>${orders.length ? `<div class="items">${orders.slice(0, 6).map(orderItem).join('')}</div>` : empty('shopping-bag', 'No orders yet', 'New orders appear here as soon as a customer pays.')}</section>
      </div><div class="stack">
        <section class="card"><div class="card__head"><h2>Quick actions</h2></div><div class="go"><a href="#orders" data-new="orders">${ic('shopping-bag')}New orders</a><a href="${STUDIO_URL}" target="_blank" rel="noopener">${ic('gem')}Add product</a><a href="#customers">${ic('users')}Customers</a><a href="/dashboard" target="_blank" rel="noopener">${ic('megaphone')}Marketing</a></div></section>
        <section class="card"><div class="card__head"><h2>Best sellers</h2>${more('#products', 'Products')}</div>${best.length ? `<div class="items">${best.map((b) => `<div class="item">${itemPic(b)}<span class="item__t"><b>${esc(b.name)}</b></span><span class="item__e num">${b.sold} sold</span></div>`).join('')}</div>` : empty('gem', 'No sales yet', 'Your most popular pieces will be listed here.')}</section>
        ${enquiries.length || !people.length ? `<section class="card"><div class="card__head"><h2>Recent enquiries</h2>${more('#enquiries', 'View all')}</div>${enquiries.length ? `<div class="items">${enquiries.slice(0, 4).map(enquiryItem).join('')}</div>` : empty('mail', 'No enquiries yet', 'Messages sent from the website appear here.')}</section>`
    : `<section class="card"><div class="card__head"><h2>Top customers</h2>${more('#customers', 'View all')}</div><div class="items">${people.slice(0, 4).map(customerItem).join('')}</div></section>`}
      </div></div>`;
  }

  /* ── lists: search, filters and pages ── */
  const field = (list, name, label, control) => `<label class="field">${label}${control.replace(/^<(input|select)/, `<$1 data-filter="${list}.${name}"`)}</label>`;
  const options = (list, value) => list.map(([v, l]) => `<option value="${esc(v)}"${v === value ? ' selected' : ''}>${esc(l)}</option>`).join('');
  const search = (list, hint) => field(list, 'q', 'Search', `<input type="search" value="${esc(state[list].q)}" placeholder="${hint}">`);

  function paged(key, list, one, many, table) {
    const pages = Math.ceil(list.length / PER_PAGE);
    const at = Math.min(Math.max(1, state[key].page), pages);
    const from = (at - 1) * PER_PAGE;
    const shown = list.slice(from, from + PER_PAGE);
    const go = (to, icon, label) => `<button class="icon-btn" data-page="${key}.${to}" aria-label="${label}" ${to < 1 || to > pages ? 'disabled' : ''}>${ic(icon)}</button>`;
    return `${table(shown)}<div class="foot"><span>${pages > 1 ? `${from + 1} to ${from + shown.length} of ` : ''}${plural(list.length, one, many)}</span>${pages > 1 ? `<span class="row">${go(at - 1, 'chevron-left', 'Previous page')}Page ${at} of ${pages}${go(at + 1, 'chevron-right', 'Next page')}</span>` : ''}</div>`;
  }

  /* ── orders ── */
  function filteredOrders() {
    const f = state.orders;
    return state.data.orders.filter((o) => (!f.status || o.status === f.status) && (!f.from || dayKey(o.createdAt) >= f.from) && (!f.to || dayKey(o.createdAt) <= f.to)
      && (!f.q.trim() || has([o.number, o.name, o.email, o.phone, o.trackingNumber, ...o.items.flatMap((i) => [i.name, i.options])].join(' '), f.q)));
  }
  function ordersPage() {
    const f = state.orders;
    return `<div class="head"><div><h1>Orders</h1><p>Open an order to see the details, change its status or add tracking.</p></div><button class="btn" data-export="orders">${ic('download')}Download list</button></div>
      <div class="filters">${search('orders', 'Name, email, order or piece')}${field('orders', 'status', 'Status', `<select>${options([['', 'All statuses'], ...state.data.statuses.order.map((s) => [s, s])], f.status)}</select>`)}
      ${field('orders', 'from', 'From', `<input type="date" value="${esc(f.from)}">`)}${field('orders', 'to', 'To', `<input type="date" value="${esc(f.to)}">`)}</div>
      ${state.data.truncated ? '<p class="notice">Showing the latest 1,000 orders. Older ones are in Stripe.</p>' : ''}<section class="card card--table" id="results">${ordersResults()}</section>`;
  }
  function ordersResults() {
    const list = filteredOrders();
    if (!state.data.orders.length) return empty('shopping-bag', 'No orders yet', 'New orders appear here as soon as a customer pays.');
    if (!list.length) return empty('search', 'No orders match', 'Try a different search, status or date.');
    return paged('orders', list, 'order', 'orders', (rows) => `<table class="cards"><thead><tr><th>Order</th><th>Customer</th><th>Pieces</th><th>Payment</th><th>Status</th><th class="num">Amount</th></tr></thead><tbody>${rows.map((o) => `<tr data-open="order" data-id="${esc(o.id)}">
      <td class="o-id"><button class="link">${esc(o.number)}</button><small>${date(o.createdAt)}</small></td><td class="o-who">${esc(o.name || 'No name')}<small>${esc(o.email)}</small></td>
      <td class="o-what"><div class="with-pic">${o.items[0] ? itemPic(o.items[0]) : pic('')}<div>${o.items.map((i) => `${i.quantity} x ${esc(i.name)}${i.options ? `<small>${esc(i.options)}</small>` : ''}`).join('')}</div></div></td>
      <td class="o-paid">${tag(o.payment)}</td><td class="o-state">${tag(o.status)}${o.trackingNumber ? `<small>${esc(o.trackingNumber)}</small>` : ''}</td><td class="num o-sum"><b>${money(o.total, o.currency)}</b></td></tr>`).join('')}</tbody></table>`);
  }

  /* ── customers ── */
  function filteredCustomers() {
    const f = state.customers;
    return customers().filter((c) => (!f.q.trim() || has(`${c.name} ${c.email} ${c.phone}`, f.q))
      && (!f.group || (f.group === 'repeat' ? c.orders.length > 1 : f.group === 'once' ? c.orders.length === 1 : c.orders.length === 0)));
  }
  function customersPage() {
    const f = state.customers;
    return `<div class="head"><div><h1>Customers</h1><p>Everyone who has bought or sent an enquiry. Nobody has agreed to marketing emails yet, so please do not use this list for promotions.</p></div><button class="btn" data-export="customers">${ic('download')}Download list</button></div>
      <div class="filters">${search('customers', 'Name, email or phone')}${field('customers', 'group', 'Show', `<select>${options([['', 'Everyone'], ['repeat', 'Repeat customers'], ['once', 'Bought once'], ['never', 'Never purchased']], f.group)}</select>`)}</div>
      <section class="card card--table" id="results">${customersResults()}</section>`;
  }
  function customersResults() {
    const list = filteredCustomers();
    if (!list.length) return empty('users', 'No customers to show', 'People appear here when they buy or send an enquiry.');
    return paged('customers', list, 'person', 'people', (rows) => `<table class="cards"><thead><tr><th>Name</th><th>Phone</th><th>Last purchase</th><th class="num">Orders</th><th class="num">Spent</th></tr></thead><tbody>${rows.map((c) => `<tr data-open="customer" data-id="${esc(c.email)}">
      <td><div class="with-pic"><span class="face">${esc(initials(c.name || c.email))}</span><div><button class="link">${esc(c.name || c.email)}</button><small>${esc(c.email)}</small></div></div></td><td class="off">${esc(c.phone || 'Not given')}</td>
      <td class="off">${c.orders.length ? date(c.orders[0].createdAt) : 'Never'}</td><td class="num off">${c.orders.length}</td><td class="num"><b>${money(c.spent)}</b></td></tr>`).join('')}</tbody></table>`);
  }

  /* ── enquiries ── */
  function enquiriesPage() {
    const f = state.enquiries;
    const types = [...new Set(state.data.enquiries.map((e) => e.type))].sort();
    return `<div class="head"><div><h1>Enquiries</h1><p>Messages from the Contact and Bulk Orders pages.</p></div></div>
      <div class="filters">${search('enquiries', 'Name, email or message')}${field('enquiries', 'status', 'Status', `<select>${options([['open', 'Open'], ['', 'All'], ...state.data.statuses.enquiry.map((s) => [s, s])], f.status)}</select>`)}
      ${field('enquiries', 'kind', 'About', `<select>${options([['', 'Everything'], ...types.map((t) => [t, t])], f.kind)}</select>`)}</div><section class="card card--table" id="results">${enquiriesResults()}</section>`;
  }
  function enquiriesResults() {
    const f = state.enquiries;
    const list = state.data.enquiries.filter((e) => (!f.status || (f.status === 'open' ? ['New', 'In Progress'].includes(e.status) : e.status === f.status))
      && (!f.kind || e.type === f.kind) && (!f.q.trim() || has(`${e.name} ${e.email} ${e.phone} ${e.message}`, f.q)));
    if (!state.data.enquiries.length) return empty('mail', 'No enquiries yet', 'New messages from the website appear here. Earlier ones are only in your email.');
    if (!list.length) return empty('search', 'No enquiries match', 'Try a different search or status.');
    return paged('enquiries', list, 'enquiry', 'enquiries', (rows) => `<table class="cards"><thead><tr><th>From</th><th>Message</th><th>About</th><th>Status</th></tr></thead><tbody>${rows.map((e) => `<tr data-open="enquiry" data-id="${esc(e.id)}">
      <td><div class="with-pic"><span class="face">${esc(initials(e.name))}</span><div><button class="link">${esc(e.name)}</button><small>${dateTime(e.receivedAt)}</small></div></div></td><td class="off muted">${esc(e.message.slice(0, 90))}${e.message.length > 90 ? '…' : ''}</td><td class="off">${esc(e.type)}</td><td>${tag(e.status)}</td></tr>`).join('')}</tbody></table>`);
  }

  /* ── products (view only: adding and editing is in Sanity) ── */
  const productState = (p) => (isProductSoldOut(p) ? unavailableLabel(p) : 'On sale');
  function productsPage() {
    const f = state.products_;
    const cats = [...new Set((state.products || []).map((p) => p.category))].sort();
    return `<div class="head"><div><h1>Products</h1><p>What customers see on the website now. Adding and editing opens Sanity.</p></div><a class="btn btn--dark" href="${STUDIO_URL}" target="_blank" rel="noopener">${ic('plus')}Add or edit</a></div>
      <div class="filters">${search('products_', 'Name of the piece')}${field('products_', 'category', 'Category', `<select>${options([['', 'All categories'], ...cats.map((c) => [c, c])], f.category)}</select>`)}${field('products_', 'state', 'On the website', `<select>${options([['', 'All'], ...['On sale', 'Coming soon', 'Sold out'].map((s) => [s, s])], f.state)}</select>`)}</div>
      <section class="card card--table" id="results">${productsResults()}</section>`;
  }
  function productsResults() {
    const f = state.products_;
    if (state.products === null) return bones(5);
    if (!state.products.length) return empty('gem', 'Products could not be loaded', 'Please refresh the page.');
    const list = state.products.filter((p) => (!f.category || p.category === f.category) && (!f.state || productState(p) === f.state) && (!f.q.trim() || has(p.name, f.q)));
    if (!list.length) return empty('search', 'No products match', 'Try a different search or category.');
    return paged('products_', list, 'product', 'products', (rows) => `<table class="cards"><thead><tr><th>Piece</th><th>Category</th><th>On the website</th><th class="num">Price</th></tr></thead><tbody>${rows.map((p) => `<tr>
      <td class="wide"><div class="with-pic">${pic(p.mainImage)}<div><a href="/product?slug=${encodeURIComponent(p.slug)}" target="_blank" rel="noopener">${esc(p.name)}</a><small>${esc(p.variants.filter((v) => v !== 'Default').join(', '))}</small></div></div></td>
      <td class="off">${esc(p.category)}</td><td>${tag(productState(p))}</td><td class="num"><b>${p.price ? money(Math.round(p.price * 100)) : 'No price'}</b></td></tr>`).join('')}</tbody></table>`);
  }

  /* ── settings ── */
  function settingsPage() {
    return `<div class="head"><div><h1>Settings</h1></div></div><div class="settings">
      <section class="card"><h2>Your name</h2><p class="muted">Used to greet you. It is remembered on this device only.</p><br><form id="name-form"><label class="field" for="my-name">Name</label><input id="my-name" type="text" maxlength="40" value="${esc(pref.get('name'))}"><button class="btn btn--dark">Save name</button></form></section>
      <section class="card" id="saving"><div class="card__head"><h2>Saving</h2>${state.data.canSave ? '<span class="tag tag--green">Working</span>' : '<span class="tag tag--amber">Switched off</span>'}</div>${state.data.canSave ? '<p>Statuses, tracking, notes and enquiries are being saved.</p>'
    : `<p>Orders and customers are up to date, but the website is not allowed to save statuses, notes or enquiries. Your web developer can fix this:</p><br><ol class="steps"><li>At sanity.io/manage, open the SheLoveDiamonds project, then API, then Tokens.</li><li>Add a token with Editor access and copy it.</li><li>In Vercel, open shelovediamonds-web, then Settings, then Environment Variables.</li><li>Replace the value of SANITY_API_TOKEN and save.</li><li>Redeploy the site, then refresh this page.</li></ol><br><p><b>Never paste the token into an email, a chat or this page.</b></p>`}</section>
      <section class="card"><h2>Signing in</h2><br><p>You are signed out after 12 hours, or when you close this tab. To change the password, ask your web developer.</p><br><button class="btn" type="button" data-signout>${ic('log-out')}Sign out</button></section></div>`;
  }

  /* ── side panel ── */
  const off = () => (state.data.canSave ? '' : 'disabled');
  const notesBlock = (action, id, notes) => `<section class="card"><h3>Private notes</h3>${notes.length ? `<ul class="list">${notes.map((n) => `<li><p class="pre">${esc(n.text)}</p><small class="muted">${dateTime(n.at)}</small></li>`).join('')}</ul><br>` : ''}
    <form data-action="${action}" data-id="${esc(id)}"><label class="field">Add a note<textarea name="text" maxlength="2000" required></textarea></label><button class="btn" ${off()}>Save note</button></form></section>`;
  const historyBlock = (list) => (list.length ? `<section class="card"><h3>History</h3><ol class="trail">${[...list].reverse().map((h) => `<li>${esc(h.what)}<br><small class="muted">${dateTime(h.at)}</small></li>`).join('')}</ol></section>` : '');
  const panel = (title, sub, badge, body) => `<div class="panel__head"><div><h2 id="panel-title">${esc(title)}</h2><p>${sub}</p></div>${badge}<button class="icon-btn" data-close aria-label="Close">${ic('x')}</button></div>
    <div class="panel__in">${state.data.canSave ? '' : `<p class="notice">${ic('triangle-alert')}<span>Saving is switched off for now. You can still email customers about their orders.</span><a href="#settings" data-close>How to fix</a></p>`}${body}</div>`;
  /* Saving tracking marks the order as Shipped, unless it is already past that */
  const sending = (o) => !['Delivered', 'Cancelled', 'Refunded'].includes(o.status);
  const trackingBlock = (o) => `<section class="card"><h3>Tracking</h3>${o.trackingNumber && /^https:\/\//.test(o.trackingLink) ? `<p><a href="${esc(o.trackingLink)}" target="_blank" rel="noopener">Open the tracking page</a></p><br>` : ''}
    <form data-action="order.update" data-id="${esc(o.id)}" data-tracking><label class="field">Tracking number<input type="text" name="trackingNumber" maxlength="80" autocomplete="off" required value="${esc(o.trackingNumber)}"></label>
      <label class="field">Delivery company<input type="text" name="carrier" maxlength="60" list="carriers" autocomplete="off" value="${esc(o.carrier)}"></label><datalist id="carriers">${['Royal Mail', 'DPD', 'DHL', 'Evri', 'FedEx', 'UPS'].map((c) => `<option value="${c}">`).join('')}</datalist>
      <label class="field">Tracking link (optional)<input type="text" inputmode="url" name="trackingLink" maxlength="500" autocomplete="off" placeholder="Paste the link from the delivery company" value="${esc(o.trackingLink)}"></label>
      ${sending(o) ? '<label class="check"><input type="checkbox" name="notify" checked>Email the tracking details to the customer</label>' : ''}
      <button class="btn btn--dark">${!state.data.canSave ? 'Send email' : sending(o) && o.status !== 'Shipped' ? 'Save and mark as Shipped' : 'Save tracking'}</button></form></section>`;
  const mail = (email) => `<a href="mailto:${encodeURIComponent(email).replace('%40', '@')}">${esc(email)}</a>`;
  const phone = (n) => `<a href="tel:${esc(n.replace(/[^\d+]/g, ''))}">${esc(n)}</a>`;

  const PANELS = {
    order(id) {
      const o = state.data.orders.find((x) => x.id === id);
      if (!o) return '';
      const known = o.email && customers().find((c) => c.email === o.email);
      return panel(`Order ${o.number}`, dateTime(o.createdAt), tag(o.status), `
        <section class="card"><h3>Pieces</h3><ul class="list">${o.items.map((i) => `<li class="piece">${itemPic(i)}<div><strong>${esc(i.name)}</strong><br>${[i.tone && `Gold tone: ${esc(i.tone)}`, i.size && `Size: ${esc(i.size)}`, `Quantity: ${i.quantity}`].filter(Boolean).join('<br>')}${i.engraving ? `<div class="callout">Engraving: “${esc(i.engraving)}”</div>` : ''}</div><b class="num">${money(i.amount, o.currency)}</b></li>`).join('')}</ul></section>
        <div class="duo"><section class="card"><h3>Customer</h3><p>${known ? `<button class="link" data-open="customer" data-id="${esc(o.email)}">${esc(o.name || o.email)}</button>` : esc(o.name)}<br>${o.email ? mail(o.email) : ''}${o.phone ? `<br>${phone(o.phone)}` : ''}</p></section>
        <section class="card"><h3>Deliver to</h3><p>${o.address.map(esc).join('<br>') || 'No address given'}</p></section></div>
        ${o.toNigeria ? '<p class="callout">Nigeria order: the rider fee is paid separately. Confirm it before sending.</p>' : ''}
        <section class="card"><h3>Payment</h3><dl class="facts"><dt>Status</dt><dd>${tag(o.payment)}</dd>${o.discount ? `<dt>Discount</dt><dd class="num">${money(o.discount, o.currency)}</dd>` : ''}<dt>Total</dt><dd class="num"><b>${money(o.total, o.currency)}</b></dd>${o.refunded ? `<dt>Refunded</dt><dd class="num">${money(o.refunded, o.currency)}</dd>` : ''}</dl>${o.paymentId ? `<br><a href="https://dashboard.stripe.com/payments/${encodeURIComponent(o.paymentId)}" target="_blank" rel="noopener">Open in Stripe</a>` : ''}</section>
        ${trackingBlock(o)}
        <section class="card"><h3>Order status</h3><form data-action="order.update" data-id="${esc(o.id)}"><label class="field">Status<select name="status">${options(state.data.statuses.order.map((s) => [s, s]), o.status)}</select></label>
          <label class="check"><input type="checkbox" name="notify">Email the customer about this status</label><button class="btn btn--dark">${state.data.canSave ? 'Save status' : 'Send email'}</button><p class="muted">This does not refund or cancel the payment. Do that in Stripe.</p></form></section>
        ${notesBlock('order.note', o.id, o.notes)}${historyBlock(o.history)}`);
    },
    customer(email) {
      const c = customers().find((x) => x.email === email);
      if (!c) return '';
      return panel(c.name || c.email, c.orders.length ? `Customer since ${date(c.orders[c.orders.length - 1].createdAt)}` : 'Has not purchased yet', '', `
        <section class="card"><h3>Details</h3><dl class="facts"><dt>Email</dt><dd>${mail(c.email)}</dd>${c.phone ? `<dt>Phone</dt><dd>${phone(c.phone)}</dd>` : ''}<dt>Orders</dt><dd class="num">${c.orders.length}</dd><dt>Total spent</dt><dd class="num"><b>${money(c.spent)}</b></dd><dt>Marketing emails</dt><dd>Not asked yet</dd></dl></section>
        <section class="card"><h3>Orders</h3>${c.orders.length ? `<div class="items">${c.orders.map(orderItem).join('')}</div>` : '<p class="muted">No purchases yet.</p>'}</section>
        ${c.enquiries.length ? `<section class="card"><h3>Enquiries</h3><div class="items">${c.enquiries.map(enquiryItem).join('')}</div></section>` : ''}${notesBlock('customer.note', c.email, c.notes)}`);
    },
    enquiry(id) {
      const e = state.data.enquiries.find((x) => x.id === id);
      if (!e) return '';
      return panel(e.name, `${esc(e.type)}, ${dateTime(e.receivedAt)}`, tag(e.status), `
        <section class="card"><h3>Message</h3><p class="pre">${esc(e.message)}</p></section>
        <section class="card"><h3>Reply</h3><p>${mail(e.email)}${e.phone ? `<br>${phone(e.phone)}` : ''}</p><br><a class="btn btn--dark" href="mailto:${encodeURIComponent(e.email).replace('%40', '@')}?subject=${encodeURIComponent('Your SheLoveDiamonds enquiry')}">${ic('mail')}Reply by email</a></section>
        <section class="card"><h3>Update enquiry</h3><form data-action="enquiry.update" data-id="${esc(e.id)}"><label class="field">Status<select name="status">${options(state.data.statuses.enquiry.map((s) => [s, s]), e.status)}</select></label><button class="btn btn--dark" ${off()}>Save status</button></form></section>
        ${notesBlock('enquiry.note', e.id, e.notes)}${historyBlock(e.history)}`);
    },
  };
  let open = null;
  function showPanel(kind, id, keepPlace = false) {
    const html = PANELS[kind](id);
    if (!html) return;
    const at = $('panel').scrollTop;
    open = { kind, id };
    $('panel').innerHTML = html;
    if (!$('panel').open) $('panel').showModal();
    $('panel').scrollTop = keepPlace ? at : 0;
  }
  $('panel').addEventListener('click', (e) => { if (e.target === $('panel') || e.target.closest('[data-close]')) $('panel').close(); });
  $('panel').addEventListener('close', () => { open = null; });

  $('panel').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    const { action, id } = form.dataset;
    const values = Object.fromEntries(new FormData(form));
    if (action === 'order.update') {
      const o = state.data.orders.find((x) => x.id === id);
      if ('tracking' in form.dataset) values.status = sending(o) ? 'Shipped' : o.status;
      else Object.assign(values, { carrier: o.carrier, trackingNumber: o.trackingNumber, trackingLink: o.trackingLink });
      values.notify = Boolean(form.elements.notify && form.elements.notify.checked);
      if (!values.notify && !state.data.canSave) { toast('Saving is switched off. Tick the email box to email the customer.', true); return; }
      if (values.notify && !state.data.statuses.notify.includes(values.status)) { toast('There is no customer email for that status.', true); return; }
      if (values.notify && !(await ask(`Email ${o.email || 'this customer'} that their order is now “${values.status}”?`, state.data.canSave ? 'Save and send email' : 'Send email'))) return;
    }
    const btn = form.querySelector('button');
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = values.notify ? 'Sending…' : 'Saving…';
    try {
      const done = await api(action, { ...values, ...(action === 'customer.note' ? { email: id } : { id }) });
      const current = open;
      let message = done.warning || (done.notified ? 'Saved. The customer has been emailed.' : 'Saved.');
      try { await refresh(); } catch { message += ' Please refresh the page to see it.'; }
      if (state.data) { render(); if (current && open) showPanel(current.kind, current.id, true); }
      toast(message, Boolean(done.warning));
    } catch (err) { btn.disabled = false; btn.textContent = label; if (token()) toast(err.message, true); }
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
    orders: () => download('orders', [['Order', 'Date', 'Customer', 'Email', 'Phone', 'Pieces', 'Total', 'Refunded', 'Currency', 'Payment', 'Status', 'Delivery company', 'Tracking', 'Tracking link', 'Address'],
      ...filteredOrders().map((o) => [o.number, dateTime(o.createdAt), o.name, o.email, o.phone, o.items.map((i) => `${i.quantity} x ${i.name}${i.options ? ` (${i.options})` : ''}`).join('; '), (o.total / 100).toFixed(2), (o.refunded / 100).toFixed(2), o.currency.toUpperCase(), o.payment, o.status, o.carrier, o.trackingNumber, o.trackingLink, o.address.join(', ')])]),
    customers: () => download('customers', [['Name', 'Email', 'Phone', 'Orders', 'Spent GBP', 'Last purchase', 'Marketing permission'], ...filteredCustomers().map((c) => [c.name, c.email, c.phone, c.orders.length, (c.spent / 100).toFixed(2), c.orders.length ? date(c.orders[0].createdAt) : '', 'Not asked'])]),
  };

  /* ── pages ── */
  const PAGES = { overview, orders: ordersPage, customers: customersPage, products: productsPage, enquiries: enquiriesPage, settings: settingsPage };
  const RESULTS = { orders: ordersResults, customers: customersResults, enquiries: enquiriesResults, products_: productsResults };
  const page = () => (Object.prototype.hasOwnProperty.call(PAGES, location.hash.slice(1)) ? location.hash.slice(1) : 'overview');
  const results = (key) => { if ($('results')) $('results').innerHTML = RESULTS[key](); };
  const bones = (rows) => `<div class="card" style="border:0;box-shadow:none">${'<div class="bone" style="height:44px;margin:12px 0"></div>'.repeat(rows)}</div>`;

  function render() {
    if (!state.data) return;
    const current = page();
    document.title = `${current[0].toUpperCase()}${current.slice(1)} | SheLoveDiamonds`;
    document.querySelectorAll('.nav, .tab').forEach((a) => { if (a.hash === `#${current}`) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    $('avatar').innerHTML = esc(initials(pref.get('name'))) || ic('settings');
    const warning = state.data.canSave || current === 'products' || current === 'settings' ? '' : `<p class="notice">${ic('triangle-alert')}<span>Statuses, notes and enquiries cannot be saved yet.</span><a href="#settings">How to fix</a></p>`;
    $('main').innerHTML = warning + PAGES[current]();
    if (current === 'overview') drawSales();
    loadProducts();
  }

  function menu(on) { $('side').classList.toggle('on', on); $('shade').hidden = !on; $('menu-btn').setAttribute('aria-expanded', String(on)); if (on) $('side-close').focus(); }
  const phoneLayout = window.matchMedia('(max-width: 900px)');
  $('app').classList.toggle('slim', pref.get('menu') ? pref.get('menu') === 'slim' : window.innerWidth < 1180);
  $('menu-btn').addEventListener('click', () => {
    if (phoneLayout.matches) { menu(true); return; }
    pref.set('menu', $('app').classList.toggle('slim') ? 'slim' : 'wide');
    drawSales();
  });
  phoneLayout.addEventListener('change', () => menu(false));
  $('shade').addEventListener('click', () => menu(false));
  $('side-close').addEventListener('click', () => { menu(false); $('menu-btn').focus(); });
  $('side').addEventListener('click', (e) => { if (e.target.closest('a')) menu(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('shade').hidden) { menu(false); $('menu-btn').focus(); } });
  window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); $('main').focus({ preventScroll: true }); });
  let resizing;
  window.addEventListener('resize', () => { clearTimeout(resizing); resizing = setTimeout(() => { if (state.data) drawSales(); }, 150); });

  $('search').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!state.data) return;
    state.orders = { q: e.target.querySelector('input').value, status: '', from: '', to: '', page: 1 };
    if (page() === 'orders') render(); else location.hash = 'orders';
  });

  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-signout]')) { menu(false); signOut(); return; }
    const fresh = e.target.closest('[data-new]');
    if (fresh) {
      const key = fresh.dataset.new;
      Object.assign(state[key], { q: '', status: key === 'orders' ? 'New Order' : 'New', from: '', to: '', kind: '', page: 1 });
      if ($('alerts').matches(':popover-open')) $('alerts').hidePopover();
      if (page() === key) render();
      return;
    }
    const opener = e.target.closest('[data-open]');
    if (opener && !e.target.closest('a')) { showPanel(opener.dataset.open, opener.dataset.id); return; }
    const choice = e.target.closest('[data-range], [data-view]');
    if (choice) {
      if (choice.dataset.range) state.range = choice.dataset.range === 'year' ? 'year' : Number(choice.dataset.range); else state.view = choice.dataset.view;
      choice.parentElement.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === choice)));
      drawSales();
      return;
    }
    const turn = e.target.closest('[data-page]');
    if (turn) { const [key, to] = turn.dataset.page.split('.'); state[key].page = Number(to); results(key); $('results').scrollIntoView({ block: 'nearest' }); return; }
    const csv = e.target.closest('[data-export]');
    if (csv) EXPORTS[csv.dataset.export]();
  });
  $('main').addEventListener('input', (e) => {
    const key = e.target.dataset.filter;
    if (!key) return;
    const [name, prop] = key.split('.');
    state[name][prop] = e.target.value;
    state[name].page = 1;
    results(name);
  });
  $('main').addEventListener('submit', (e) => {
    if (e.target.id !== 'name-form') return;
    e.preventDefault();
    pref.set('name', $('my-name').value.trim());
    render();
    toast('Name saved on this device.');
  });

  const showTip = (e) => {
    const tip = $('tip');
    if (!tip) return;
    const hit = e.target.closest && e.target.closest('[data-tip]');
    tip.classList.toggle('on', Boolean(hit));
    if (!hit) return;
    tip.innerHTML = state.tips[hit.dataset.tip];
    const width = $('chart').clientWidth;
    const x = Math.min(width - tip.offsetWidth, Math.max(0, hit.dataset.x - tip.offsetWidth / 2));
    tip.style.transform = `translate(${x}px, ${Math.max(0, hit.dataset.y - tip.offsetHeight - 10)}px)`;
  };
  $('main').addEventListener('pointermove', showTip);
  $('main').addEventListener('pointerdown', showTip);

  async function start() {
    $('login').hidden = true;
    $('app').hidden = false;
    $('avatar').innerHTML = esc(initials(pref.get('name'))) || ic('settings');
    $('main').innerHTML = `<div role="status" aria-label="Loading"><div class="bone" style="height:34px;width:260px;margin-bottom:26px"></div><div class="kpis">${'<div class="bone" style="height:116px"></div>'.repeat(6)}</div><div class="bone" style="height:360px"></div></div>`;
    try { await refresh(); render(); } catch (err) {
      if (token()) { $('main').innerHTML = `<section class="card">${empty('triangle-alert', 'The dashboard could not load', err.message)}<p class="empty" style="padding-top:0"><button class="btn" id="retry">Try again</button></p></section>`; $('retry').addEventListener('click', start); }
    }
  }
  if (token()) start(); else signOut();
})();
