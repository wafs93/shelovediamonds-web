const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

const SECRET = 'test-dashboard-secret-0123456789abcdef';
const PASSWORD = 'correct horse battery staple';
const HOUR = 60 * 60 * 1000;

function makeRes() {
  return {
    statusCode: undefined,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}

function load(file) {
  for (const f of ['../api/_lib/dashboard-auth.js', file]) delete require.cache[require.resolve(f)];
  return require(file);
}

function withEnv(overrides, fn) {
  const keys = ['DASHBOARD_SECRET', 'DASHBOARD_PASSWORD', 'SANITY_API_TOKEN'];
  const original = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  for (const key of keys) {
    if (!(key in overrides)) continue;
    if (overrides[key] === undefined) delete process.env[key];
    else process.env[key] = overrides[key];
  }
  return Promise.resolve().then(fn).finally(() => {
    for (const key of keys) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  });
}

async function login(body, env = { DASHBOARD_SECRET: SECRET, DASHBOARD_PASSWORD: PASSWORD }) {
  return withEnv(env, async () => {
    const handler = load('../api/dashboard-login.js');
    const res = makeRes();
    const realError = console.error;
    console.error = () => {};
    try {
      await handler({ method: 'POST', headers: {}, body }, res);
    } finally {
      console.error = realError;
    }
    return res;
  });
}

/* ── token helper ── */

test('a token verifies with its secret until it expires 12 hours after issue', () => {
  const { createToken, verifyToken, TOKEN_TTL_MS } = load('../api/_lib/dashboard-auth.js');
  assert.equal(TOKEN_TTL_MS, 12 * HOUR);
  const now = Date.UTC(2026, 11, 4, 9, 0, 0);
  const { token, expiresAt } = createToken(SECRET, now);

  assert.equal(expiresAt, now + 12 * HOUR);
  assert.equal(verifyToken(token, SECRET, now), true);
  assert.equal(verifyToken(token, SECRET, now + 12 * HOUR - 1), true);
  assert.equal(verifyToken(token, SECRET, now + 12 * HOUR), false, 'expired');
  assert.equal(verifyToken(token, 'some-other-secret-that-is-long-enough', now), false, 'wrong secret');
  assert.equal(verifyToken(token, null, now), false, 'no secret configured');
});

test('tampered, malformed or missing tokens are rejected', () => {
  const { createToken, verifyToken } = load('../api/_lib/dashboard-auth.js');
  const now = Date.now();
  const { token } = createToken(SECRET, now);
  const [payload, sig] = token.split('.');

  // Push the expiry out by a year without re-signing
  const forged = Buffer.from(JSON.stringify({ exp: now + 365 * 24 * HOUR })).toString('base64url');
  const flipped = sig.slice(0, -2) + (sig.at(-2) === 'A' ? 'B' : 'A') + sig.at(-1);
  for (const bad of [
    `${forged}.${sig}`,
    `${payload}.${flipped}`,
    `${payload}.`,
    `.${sig}`,
    payload,
    `${token}.extra`,
    '',
    'not a token',
    SECRET,
    undefined,
    null,
    12345,
  ]) {
    assert.equal(verifyToken(bad, SECRET, now), false, String(bad));
  }

  // A correctly signed payload that is not {exp: number} is still refused
  const crypto = require('node:crypto');
  const noExp = Buffer.from('{"admin":true}').toString('base64url');
  const noExpSig = crypto.createHmac('sha256', SECRET).update(noExp).digest('base64url');
  assert.equal(verifyToken(`${noExp}.${noExpSig}`, SECRET, now), false);
});

test('safeEqual compares in constant time via crypto.timingSafeEqual', () => {
  const { safeEqual } = load('../api/_lib/dashboard-auth.js');
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abd'), false);
  assert.equal(safeEqual('abc', 'abcd'), false, 'different lengths do not throw');
  assert.equal(safeEqual('', 'abc'), false);
  const src = read('api/_lib/dashboard-auth.js');
  assert.match(src, /function safeEqual[\s\S]*?crypto\.timingSafeEqual\(ha, hb\)/);
  assert.match(read('api/dashboard-login.js'), /safeEqual\(submitted, password\)/);
});

test('a DASHBOARD_SECRET shorter than 32 characters is treated as not configured', async () => {
  const short = 'sld-short-secret';
  await withEnv({ DASHBOARD_SECRET: short }, () => {
    const { dashboardSecret, hasValidDashboardToken, createToken } = load('../api/_lib/dashboard-auth.js');
    assert.equal(dashboardSecret(), null);
    const req = { headers: { 'x-dashboard-key': createToken(short).token } };
    assert.equal(hasValidDashboardToken(req), false);
  });
});

/* ── /api/dashboard-login ── */

test('login: the right password returns a 12-hour token that the APIs accept', async () => {
  const before = Date.now();
  const res = await login({ password: PASSWORD });
  assert.equal(res.statusCode, 200);
  assert.equal(typeof res.body.token, 'string');
  assert.ok(res.body.expiresAt >= before + 12 * HOUR && res.body.expiresAt <= Date.now() + 12 * HOUR);
  assert.equal(JSON.stringify(res.body).includes(PASSWORD), false);
  assert.equal(JSON.stringify(res.body).includes(SECRET), false);

  await withEnv({ DASHBOARD_SECRET: SECRET }, () => {
    const { hasValidDashboardToken } = load('../api/_lib/dashboard-auth.js');
    assert.equal(hasValidDashboardToken({ headers: { 'x-dashboard-key': res.body.token } }), true);
  });
});

test('login: a wrong, missing or non-string password gets 401 and no token', async () => {
  for (const body of [
    { password: 'wrong' },
    { password: PASSWORD + ' ' },
    { password: '' },
    {},
    { password: ['correct horse battery staple'] },
    undefined,
    'not json',
  ]) {
    const res = await login(body);
    assert.equal(res.statusCode, 401, JSON.stringify(body));
    assert.deepEqual(res.body, { error: 'Incorrect password' });
  }
});

test('login: accepts a JSON string body', async () => {
  const res = await login(JSON.stringify({ password: PASSWORD }));
  assert.equal(res.statusCode, 200);
});

test('login: refuses to issue tokens when the password or a strong secret is not configured', async () => {
  for (const env of [
    { DASHBOARD_SECRET: SECRET, DASHBOARD_PASSWORD: undefined },
    { DASHBOARD_SECRET: undefined, DASHBOARD_PASSWORD: PASSWORD },
    { DASHBOARD_SECRET: 'too-short', DASHBOARD_PASSWORD: PASSWORD },
  ]) {
    const res = await login({ password: PASSWORD }, env);
    assert.equal(res.statusCode, 500, JSON.stringify(env));
    assert.deepEqual(res.body, { error: 'Dashboard login is not configured' });
  }
});

test('login: only POST is allowed', async () => {
  await withEnv({ DASHBOARD_SECRET: SECRET, DASHBOARD_PASSWORD: PASSWORD }, async () => {
    const handler = load('../api/dashboard-login.js');
    const res = makeRes();
    await handler({ method: 'GET', headers: {} }, res);
    assert.equal(res.statusCode, 405);
  });
});

/* ── /api/settings ── */

test('settings: POST needs a valid, unexpired token; GET stays public', async () => {
  await withEnv({ DASHBOARD_SECRET: SECRET, SANITY_API_TOKEN: 'sanity-test-token' }, async () => {
    const { createToken } = load('../api/_lib/dashboard-auth.js');
    const handler = load('../api/settings.js');
    const body = { enabled: true, days: ['monday'], time: '10:00' };
    const realFetch = global.fetch;
    let writes = 0;
    global.fetch = async (url, opts = {}) => {
      if (opts.method === 'POST') writes += 1;
      return { ok: true, json: async () => ({ result: { enabled: true } }), text: async () => '' };
    };
    try {
      for (const key of [
        undefined,
        SECRET,
        'wrong',
        createToken(SECRET, Date.now() - 13 * HOUR).token,
        createToken('another-secret-that-is-long-enough-000').token,
      ]) {
        const res = makeRes();
        await handler({ method: 'POST', headers: key ? { 'x-dashboard-key': key } : {}, body }, res);
        assert.equal(res.statusCode, 401, String(key));
      }
      assert.equal(writes, 0, 'nothing is written without a valid token');

      const ok = makeRes();
      await handler({ method: 'POST', headers: { 'x-dashboard-key': createToken(SECRET).token }, body }, ok);
      assert.equal(ok.statusCode, 200);
      assert.equal(writes, 1);

      const get = makeRes();
      await handler({ method: 'GET', headers: {} }, get);
      assert.equal(get.statusCode, 200);
    } finally {
      global.fetch = realFetch;
    }
  });
});

/* ── dashboard.html ── */

test('dashboard.html holds no password or secret and logs in through the server', () => {
  const html = read('dashboard.html');
  assert.doesNotMatch(html, /\bconst PASS\b|DASHBOARD_API_KEY|DASHBOARD_SECRET|DASHBOARD_PASSWORD/);
  assert.doesNotMatch(html, /val === |=== PASS/);
  assert.match(html, /fetch\('\/api\/dashboard-login'/);
  assert.match(html, /sessionStorage\.setItem\(TOKEN_KEY/);
  assert.match(html, /'x-dashboard-key': token/);
  // Every protected call goes through the helper that attaches the token
  assert.doesNotMatch(html, /fetch\('\/api\/(ai-chat|settings)', \{\s*method: 'POST'/);
  assert.equal((html.match(/dashboardFetch\('\/api\/ai-chat'/g) || []).length, 2);
  assert.equal((html.match(/dashboardFetch\('\/api\/settings'/g) || []).length, 1);
});
