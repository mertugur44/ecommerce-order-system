import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import type { INestApplication } from '@nestjs/common';

const password = randomUUID();
const token = randomUUID();
const id = '000000000000000000000001';
const orderId = randomUUID();
const customerId = randomUUID();
const otherOrderId = randomUUID();
const customerToken = 'a'.repeat(64);
const customerProfile = {
  id: customerId, email: 'member@example.com', firstName: 'Ece', lastName: 'Demir', phone: '', createdAt: new Date().toISOString(),
};
const activeTokens = new Set<string>();
const trace = 'bff-test';
let app: INestApplication;
let base: string;
let offline = false;
let revokeOffline = false;
const calls: string[] = [];
const upstream = createServer(async (req, res) => {
  calls.push(req.url!);
  assert.equal(req.headers['x-correlation-id'], trace);
  if (req.url?.startsWith('/admin/')) assert.equal(req.headers.authorization, 'Bearer ' + token);
  else assert.equal(req.headers.authorization, undefined);
  res.setHeader('content-type', 'application/json');
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const parsed = raw ? JSON.parse(raw) : undefined;
  if (req.url === '/products/' + id) {
    res.end(JSON.stringify({ id, variants: [{ sku: 'A' }, { sku: 'B' }] }));
  } else if (req.url === '/admin/stock/lookup') {
    if (offline) res.writeHead(503).end();
    else res.end(JSON.stringify([{ sku: 'A', available: 1 }, { sku: 'B', available: 0 }]));
  } else if (req.url === '/orders') {
    assert.equal(req.headers['idempotency-key'], 'test-key');
    res.end(JSON.stringify({ id: orderId }));
  } else if (req.url === `/admin/customers/${customerId}/orders` && req.method === 'POST') {
    assert.equal(req.headers['idempotency-key'], 'cust-key');
    res.writeHead(201).end(JSON.stringify({ id: orderId }));
  } else if (req.url?.startsWith(`/admin/customers/${customerId}/orders?`)) {
    res.end(JSON.stringify({ page: 1, limit: 20, items: [{ id: orderId, status: 'ODEME_BEKLIYOR', totalKurus: 49990 }] }));
  } else if (req.url === `/admin/customers/${customerId}/orders/${orderId}`) {
    res.end(JSON.stringify({ id: orderId, status: 'ODEME_BEKLIYOR', totalKurus: 49990, items: [] }));
  } else if (req.url === `/admin/customers/${customerId}/orders/${otherOrderId}`) {
    res.writeHead(404).end();
  } else if (req.url === '/admin/customers/register') {
    activeTokens.add(customerToken);
    res.writeHead(201).end(JSON.stringify({ customer: customerProfile, token: customerToken, expiresAt: new Date(Date.now() + 3600_000).toISOString() }));
  } else if (req.url === '/admin/customers/login') {
    if (parsed?.password !== 'ValidPass#2026') res.writeHead(401).end();
    else {
      activeTokens.add(customerToken);
      res.end(JSON.stringify({ customer: customerProfile, token: customerToken, expiresAt: new Date(Date.now() + 3600_000).toISOString() }));
    }
  } else if (req.url === '/admin/customers/sessions/verify') {
    if (!activeTokens.has(parsed?.token)) res.writeHead(401).end();
    else res.end(JSON.stringify(customerProfile));
  } else if (req.url === '/admin/customers/sessions/revoke') {
    if (revokeOffline) return res.writeHead(503).end();
    activeTokens.delete(parsed?.token);
    res.writeHead(204).end();
  } else if (req.url === '/admin/orders/' + orderId + '/lookup') {
    if (parsed?.email !== 'buyer@example.com') res.writeHead(404).end();
    else res.end(JSON.stringify({ id: orderId, status: 'ODEME_BEKLIYOR' }));
  } else if (req.url === '/admin/payments/' + orderId) {
    if (paymentOffline) return res.writeHead(503).end();
    res.end(JSON.stringify({ status: 'PENDING' }));
  } else res.end('{}');
});

before(async () => {
  await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const address = upstream.address();
  assert.ok(address && typeof address !== 'string');
  const url = 'http://127.0.0.1:' + address.port;
  Object.assign(process.env, {
    ADMIN_PASSWORD: password, ADMIN_TOKEN: token, PRODUCT_URL: url, ORDER_URL: url, PAYMENT_URL: url,
  });
  const { createApp } = await import('../src/app.js');
  app = await createApp();
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl() + '/api';
});

after(async () => {
  await app?.close();
  upstream.close();
  upstream.closeAllConnections();
});

function request(path: string, body?: unknown, headers: Record<string, string> = {}) {
  return fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', 'x-storefront': '1', 'x-correlation-id': trace, ...headers },
    body: JSON.stringify(body),
  });
}

test('one product lookup and one stock batch distinguish zero stock from a service outage', async () => {
  const path = '/products/' + id;
  const product = await (await request(path)).json();
  assert.deepEqual(product.variants.map((v: { available: number }) => v.available), [1, 0]);
  assert.deepEqual(calls, [path, '/admin/stock/lookup']);
  offline = true;
  const unavailable = await request(path);
  assert.equal(unavailable.status, 200);
  assert.deepEqual((await unavailable.json()).variants, [{ sku: 'A', available: null }, { sku: 'B', available: null }]);
});

test('server session is required, protected against cross-site writes and revoked on logout', async () => {
  assert.equal((await request('/admin/orders', undefined, { authorization: 'Bearer ' + token })).status, 401);
  assert.equal((await request('/admin/login', { password: 'wrong' })).status, 401);
  const login = await request('/admin/login', { password });
  assert.equal(login.status, 204);
  const header = login.headers.get('set-cookie')!;
  assert.match(header, /HttpOnly/);
  assert.match(header, /SameSite=Strict/);
  assert.match(header, /Max-Age=28800/);
  assert.ok(!header.includes(token));
  const cookie = header.split(';')[0]!;
  assert.equal((await request('/admin/orders', undefined, { cookie })).status, 200);
  const refund = '/admin/orders/' + orderId + '/refund';
  assert.equal((await request(refund, {})).status, 401);
  assert.equal((await request(refund, {}, { cookie, 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await request(refund, {}, { cookie, 'x-storefront': '' })).status, 403);
  assert.equal((await request('/admin/logout', {}, { cookie, 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await request('/admin/logout', {}, { cookie })).status, 204);
  assert.equal((await request('/admin/orders', undefined, { cookie })).status, 401);
});

let paymentOffline = false;

test('tracking keeps the verified order visible while payment is offline', async () => {
  paymentOffline = true;
  try {
    const result = await request('/orders/track', { orderId, email: 'buyer@example.com' });
    assert.equal(result.status, 200);
    const order = await result.json();
    assert.equal(order.status, 'ODEME_BEKLIYOR');
    assert.equal(order.payment, undefined);
  } finally {
    paymentOffline = false;
  }
});

test('checkout forwards its key and only verified customers can track or settle an order', async () => {
  assert.equal((await request('/orders', {})).status, 400);
  assert.equal((await request('/orders', {}, { 'idempotency-key': 'test-key' })).status, 201);
  const wrong = { email: 'wrong@example.com' };
  assert.equal((await request('/orders/track', { ...wrong, orderId })).status, 404);
  const path = '/orders/' + orderId + '/settle';
  assert.equal((await request(path, { ...wrong, outcome: 'success' })).status, 404);
  assert.equal((await request(path, { ...wrong, outcome: 'success', card: 'invalid' })).status, 400);
  assert.ok(!calls.some(url => url.endsWith('/settle')));
  const order = await (await request('/orders/track', { email: 'buyer@example.com', orderId })).json();
  assert.equal(order.payment.status, 'PENDING');
});

test('customer auth isolates cookies from admin, enforces CSRF, ownership, secure flags, and rate limiting', async () => {
  // Unauthenticated account endpoints reject with 401
  assert.equal((await request('/account/me')).status, 401);
  assert.equal((await request('/account/orders')).status, 401);
  assert.deepEqual(await (await request('/auth/session')).json(), { customer: null });

  // Weak registration password rejected with 400 before calling upstream
  assert.equal((await request('/auth/register', {
    email: 'weak@example.com', password: 'weak', firstName: 'Ece', lastName: 'Demir',
  })).status, 400);

  // Register over HTTPS proxy sets Secure + HttpOnly + SameSite=Strict cookie
  const reg = await request('/auth/register', {
    email: 'member@example.com', password: 'ValidPass#2026', firstName: 'Ece', lastName: 'Demir',
  }, { 'x-forwarded-proto': 'https' });
  assert.equal(reg.status, 201);
  const setCookie = reg.headers.get('set-cookie')!;
  assert.match(setCookie, /doku_customer=/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Strict/);
  assert.match(setCookie, /Secure/);
  const custCookie = setCookie.split(';')[0]!;

  // Customer cookie cannot access admin routes; admin cookie cannot access customer account routes
  assert.equal((await request('/admin/orders', undefined, { cookie: custCookie })).status, 401);
  assert.equal((await request('/admin/orders/' + orderId + '/refund', {}, { cookie: custCookie })).status, 401);
  const adminLogin = await request('/admin/login', { password });
  const adminCookie = adminLogin.headers.get('set-cookie')!.split(';')[0]!;
  assert.equal((await request('/account/me', undefined, { cookie: adminCookie })).status, 401);

  // Authenticated customer can read profile, place customer-bound order, view own order, and gets 404 on another order
  assert.equal((await request('/account/me', undefined, { cookie: custCookie })).status, 200);
  assert.equal((await request('/orders', {}, { cookie: custCookie, 'idempotency-key': 'cust-key' })).status, 201);
  const ownDetail = await request('/account/orders/' + orderId, undefined, { cookie: custCookie });
  assert.equal(ownDetail.status, 200);
  assert.equal((await ownDetail.json()).payment.status, 'PENDING');
  assert.equal((await request('/account/orders/' + otherOrderId, undefined, { cookie: custCookie })).status, 404);

  // Cross-site write rejected with 403
  assert.equal((await request('/auth/logout', {}, { cookie: custCookie, 'sec-fetch-site': 'cross-site' })).status, 403);

  revokeOffline = true;
  const failed = await request('/auth/logout', {}, { cookie: custCookie });
  revokeOffline = false;
  assert.equal(failed.status, 503);
  assert.equal(failed.headers.get('set-cookie'), null);
  assert.equal((await request('/account/me', undefined, { cookie: custCookie })).status, 200);

  const logout = await request('/auth/logout', {}, { cookie: custCookie });
  assert.equal(logout.status, 204);
  assert.match(logout.headers.get('set-cookie')!, /^doku_customer=;/);
  assert.equal((await request('/account/me', undefined, { cookie: custCookie })).status, 401);
  assert.equal((await request('/auth/logout', {}, { cookie: custCookie })).status, 204);

  // Rate limiting triggers 429 after 10 login attempts in a minute
  let lastStatus = 0;
  for (let i = 0; i < 11; i++) {
    lastStatus = (await request('/auth/login', { email: 'member@example.com', password: 'WrongPassword' })).status;
  }
  assert.equal(lastStatus, 429);
});
