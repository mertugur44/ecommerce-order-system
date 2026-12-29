import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import type { INestApplication } from '@nestjs/common';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { createApp } from '../src/app.js';
import { Database } from '../src/database.js';
import { Customers } from '../src/customers.js';
import { Lifecycle } from '../src/lifecycle.js';
import { seedStock } from '../src/seed.js';
import { event, paymentEvent } from '../../shared/events.js';

let container: StartedPostgreSqlContainer;
let app: INestApplication;
let base: string;
const token = randomUUID();
const productId = '000000000000000000000001';
const secondId = '000000000000000000000002';
const email = 'buyer@example.com';
const item = (sku: string, quantity = 1) => ({ sku, productId, quantity });
const order = (sku: string, quantity = 1) => ({ email, items: [item(sku, quantity)] });
let price = 49990;
let catalogStatus = 200;
let correlationId = '';
const calls: string[] = [];
const catalog = createServer((req, res) => {
  correlationId = String(req.headers['x-correlation-id']);
  const id = req.url?.split('/').at(-1) ?? '';
  calls.push(id);
  if (catalogStatus === 0) return;
  if (id !== productId && id !== secondId) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(catalogStatus, { 'content-type': 'application/json' });
  res.end(JSON.stringify({
    id, status: 'published',
    variants: (id === secondId ? ['C'] : [
      'A', 'B', 'RACE', 'RETRY', 'FAIL', 'LOAD', 'STATE', 'PAIR', 'OUTAGE', 'INVALID', 'EARLY', 'DEADLINE', 'ACCT',
    ])
      .map(sku => ({ sku, priceKurus: price })),
  }));
});

async function start() {
  // Exercise the HTTP and transaction paths independently of the Kafka suite.
  app = await createApp(false);
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();
}

before(async () => {
  container = await new PostgreSqlContainer('postgres:18-alpine').withPassword(randomUUID()).start();
  await new Promise<void>(resolve => catalog.listen(0, '127.0.0.1', resolve));
  const address = catalog.address();
  assert.ok(address && typeof address !== 'string');
  Object.assign(process.env, {
    PGHOST: container.getHost(), PGPORT: String(container.getPort()),
    PGUSER: container.getUsername(), PGDATABASE: container.getDatabase(),
    POSTGRES_PASSWORD: container.getPassword(), ADMIN_TOKEN: token,
    PRODUCT_URL: 'http://127.0.0.1:' + address.port,
  });
  await start();
});

after(async () => {
  catalog.close();
  catalog.closeAllConnections();
  await app?.close();
  await container?.stop();
});

async function request(path: string, headers: Record<string, string>, body?: unknown) {
  const start = performance.now();
  const response = await fetch(base + path, {
    headers: { 'content-type': 'application/json', ...headers },
    method: body ? (path === '/orders' ? 'POST' : 'PATCH') : 'GET',
    body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  const data = await response.json();
  const elapsed = performance.now() - start;
  assert.ok(response.headers.get('x-correlation-id'));
  return { status: response.status, data, elapsed, id: response.headers.get('x-correlation-id') };
}

const buy = (body: unknown, key: string = randomUUID()) =>
  request('/orders', { 'idempotency-key': key, 'x-correlation-id': 'order-test' }, body);

async function stock(sku: string, delta?: number, expected = 200) {
  const result = await request('/admin/stock/' + sku, { authorization: 'Bearer ' + token },
    delta === undefined ? undefined : { delta });
  assert.equal(result.status, expected, JSON.stringify(result.data));
  return result.data.available;
}

test('inventory requires authorization and rejects underflow and overflow even under contention', async () => {
  assert.equal((await request('/admin/stock/A', {}, { delta: 1 })).status, 401);
  assert.equal((await request('/admin/stock/A', { authorization: 'Bearer wrong' })).status, 401);
  await stock('ADMIN', undefined, 404);
  await stock('ADMIN', -1, 409);
  assert.equal(await stock('admin', 1), 1);
  const changes = await Promise.all([0, 1].map(() =>
    request('/admin/stock/ADMIN', { authorization: 'Bearer ' + token }, { delta: -1 })));
  assert.deepEqual(changes.map(r => r.status).sort(), [200, 409]);
  assert.equal(await stock('ADMIN'), 0);
  await stock('ADMIN', 2147483647);
  await stock('ADMIN', 1, 409);
  await stock('ADMIN', -2147483647);
});

test('snapshots, order and replay survive restart and catalog price changes', async () => {
  await stock('A', 4);
  await stock('B', 4);
  await stock('C', 1);
  const key = randomUUID();
  const items = [item('B'), item('A', 2), { ...item('C'), productId: secondId }];
  calls.length = 0;
  const first = await buy({ email, items }, key);
  assert.deepEqual(calls.sort(), [productId, secondId]);
  assert.equal(first.status, 201);
  assert.equal(first.data.status, 'ODEME_BEKLIYOR');
  assert.equal(first.data.totalKurus, 199960);
  assert.equal(first.data.items[0].priceKurus, 49990);
  assert.equal(first.id, 'order-test');
  assert.equal(correlationId, 'order-test');
  assert.equal(await stock('A'), 2);
  assert.equal(await stock('B'), 3);
  await assert.rejects(app.get(Database).pool.query(
    'UPDATE order_items SET price_kurus = 1 WHERE order_id = $1', [first.data.id],
  ), { code: '23514' });
  await app.close();
  await start();
  price = 100;
  calls.length = 0;
  try {
    const replay = await buy({ email, items: items.reverse() }, key);
    assert.deepEqual(replay.data, first.data);
    assert.equal((await buy(order('B'), key)).status, 409);
    assert.equal(calls.length, 0);
    assert.equal(await stock('C'), 0);
    assert.equal(await stock('A'), 2);
    assert.equal(await stock('B'), 3);
  } finally {
    price = 49990;
  }
});

test('one unit and 50 concurrent buyers produce exactly one persisted reservation', async t => {
  await stock('RACE', 1);
  const results = await Promise.all(Array.from({ length: 50 }, () => buy(order('RACE'))));
  const successes = results.filter(r => r.status === 201).length;
  const conflicts = results.filter(r => r.status === 409).length;
  const { rows } = await app.get(Database).pool.query(
    "SELECT count(*)::int AS orders, sum(quantity)::int AS reserved FROM order_items WHERE sku = 'RACE'");
  const remaining = await stock('RACE');
  t.diagnostic(JSON.stringify({ successes, conflicts, ...rows[0], remaining, oversold: Math.max(0, rows[0].reserved - 1) }));
  assert.equal(successes, 1);
  assert.equal(conflicts, 49);
  assert.deepEqual(rows[0], { orders: 1, reserved: 1 });
  assert.equal(remaining, 0);
});

test('concurrent duplicate requests return one order and reserve exactly once', async () => {
  await stock('RETRY', 3);
  const key = randomUUID();
  const results = await Promise.all(Array.from({ length: 20 }, () => buy(order('RETRY', 2), key)));
  for (const result of results) {
    assert.equal(result.status, 201);
    assert.deepEqual(result.data, results[0]?.data);
  }
  assert.equal(await stock('RETRY'), 1);
  assert.equal((await buy(order('RETRY'), key)).status, 409);
  const count = await app.get(Database).pool.query("SELECT count(*)::int AS n FROM order_items WHERE sku = 'RETRY'");
  assert.equal(count.rows[0].n, 1);
});

test('competing payloads with the same key cannot reserve twice', async () => {
  await stock('PAIR', 3);
  const key = randomUUID();
  const results = await Promise.all([buy(order('PAIR'), key), buy(order('PAIR', 2), key)]);
  assert.deepEqual(results.map(r => r.status).sort(), [201, 409]);
  const winner = results.find(r => r.status === 201);
  assert.equal(await stock('PAIR'), 3 - winner?.data.items[0].quantity);
});

test('insufficient stock rolls back earlier lines, order and key', async () => {
  await stock('EARLY', 2);
  await stock('FAIL', 1);
  const key = randomUUID();
  const input = { email, items: [item('EARLY'), item('FAIL', 2)] };
  for (const n of [2, 3, 10]) assert.equal((await buy(order('FAIL', n))).status, 409);
  assert.equal((await buy(input, key)).status, 409);
  assert.equal(await stock('EARLY'), 2);
  assert.equal(await stock('FAIL'), 1);
  const count = await app.get(Database).pool.query(
    "SELECT count(*)::int AS n FROM order_items WHERE sku IN ('FAIL', 'EARLY')");
  assert.equal(count.rows[0].n, 0);
  await stock('FAIL', 1);
  assert.equal((await buy(input, key)).status, 201);
  assert.equal(await stock('EARLY'), 1);
  assert.equal(await stock('FAIL'), 0);
});

test('invalid inputs, missing product and unknown SKU cannot reserve inventory', async () => {
  await stock('INVALID', 3);
  assert.equal((await request('/orders', {}, order('B'))).status, 400);
  assert.equal((await buy(order('B'), 'bad key')).status, 400);
  assert.equal((await buy(order('INVALID', -1))).status, 400);
  assert.equal((await buy({ email, items: [{ ...item('INVALID'), priceKurus: 1 }] })).status, 400);
  assert.equal((await buy(order('UNKNOWN'))).status, 422);
  assert.equal((await buy({ email, items: [{ ...item('B'), productId: 'ffffffffffffffffffffffff' }] })).status, 422);
  assert.equal(await stock('INVALID'), 3);
});

test('catalog failure, timeout and invalid price leave stock untouched', async () => {
  await stock('OUTAGE', 3);
  const key = randomUUID();
  try {
    for (const status of [503, 0]) {
      catalogStatus = status;
      const result = await buy(order('OUTAGE'), key);
      assert.equal(result.status, 503);
      if (!status) assert.ok(result.elapsed >= 1900 && result.elapsed < 5000);
    }
    catalogStatus = 200;
    price = 1.5;
    assert.equal((await buy(order('OUTAGE'), key)).status, 503);
    assert.equal(await stock('OUTAGE'), 3);
    price = 49990;
    assert.equal((await buy(order('OUTAGE'), key)).status, 201);
    catalogStatus = 503;
    assert.equal((await buy(order('OUTAGE'), key)).status, 201);
    assert.equal(await stock('OUTAGE'), 2);
  } finally {
    catalogStatus = 200;
    price = 49990;
  }
});

test('database enforces the initial state and valid transitions', async () => {
  await stock('STATE', 2);
  const one = await buy(order('STATE'));
  const two = await buy(order('STATE'));
  const db = app.get(Database).pool;
  await assert.rejects(db.query(
    `INSERT INTO orders (id, idempotency_key, request_hash, email, correlation_id, status, total_kurus)
     VALUES ($1, $2, $3, $4, $5, 'ONAYLANDI', 1)`, [randomUUID(), randomUUID(), randomUUID(), email, 'test'],
  ), { code: '23514' });
  const change = (id: string, status: string) => db.query('UPDATE orders SET status = $1 WHERE id = $2', [status, id]);
  await assert.rejects(change(one.data.id, 'IADE_EDILDI'), { code: '23514' });
  await change(one.data.id, 'IPTAL');
  await assert.rejects(change(one.data.id, 'ONAYLANDI'), { code: '23514' });
  await change(two.data.id, 'ONAYLANDI');
  await change(two.data.id, 'IADE_EDILDI');
  await assert.rejects(change(two.data.id, 'ODEME_BEKLIYOR'), { code: '23514' });
});

test('payment waiting on a row lock across the deadline cancels and restores stock once', async () => {
  await stock('DEADLINE', 1);
  const { data } = await buy(order('DEADLINE'));
  const db = app.get(Database);
  const lifecycle = app.get(Lifecycle);
  const message = paymentEvent.parse(event('PaymentSucceeded', data.id, data.totalKurus, 'deadline'));
  const apply = () => db.process(message, lifecycle.apply.bind(lifecycle));
  // Hold the row without changing its version, so PostgreSQL cannot re-evaluate
  // the projection just because another transaction updated the order.
  await db.pool.query("UPDATE orders SET created_at = now() - interval '899 seconds' WHERE id = $1", [data.id]);
  let pending: Promise<void> | undefined;
  await db.transaction(async client => {
    await client.query('SELECT id FROM orders WHERE id = $1 FOR UPDATE', [data.id]);
    pending = apply();
    for (;;) {
      const { rows: [wait] } = await client.query(
        `SELECT EXISTS (
           SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))
         ) AS blocked,
                EXTRACT(epoch FROM created_at + interval '15 minutes' - clock_timestamp()) AS remaining
         FROM orders WHERE id = $1`, [data.id],
      );
      assert.ok(Number(wait.remaining) > 0, 'Payment must reach the lock before expiry');
      if (wait.blocked) {
        await client.query('SELECT pg_sleep($1)', [wait.remaining]);
        break;
      }
      await client.query('SELECT pg_sleep(0.01)');
    }
  });
  await Promise.all([pending, apply(), lifecycle.expire()]);
  assert.equal((await lifecycle.status(data.id)).status, 'IPTAL');
  assert.equal(await stock('DEADLINE'), 1);
  const { rows } = await db.pool.query(
    "SELECT payload->>'type' AS type FROM outbox WHERE payload->>'orderId' = $1 ORDER BY sequence", [data.id],
  );
  assert.deepEqual(rows.map(row => row.type), ['OrderCreated', 'OrderCancelled', 'RefundRequested']);
});

test('measure successful order creation p95 under concurrent load', async t => {
  await stock('LOAD', 50);
  const results = await Promise.all(Array.from({ length: 50 }, () => buy(order('LOAD'))));
  assert.ok(results.every(r => r.status === 201));
  const durations = results.map(r => r.elapsed).sort((a, b) => a - b);
  const p95 = durations[Math.ceil(durations.length * 0.95) - 1];
  t.diagnostic(`50 successful concurrent orders, p95=${p95?.toFixed(2)} ms`);
  assert.equal(await stock('LOAD'), 0);
});

test('customer auth uses scrypt hashes, persists sessions across restart, and revokes on logout/password change', async () => {
  const adminCall = async (path: string, method = 'GET', body?: unknown, key?: string) => {
    const headers: Record<string, string> = { authorization: 'Bearer ' + token };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (key) headers['idempotency-key'] = key;
    const res = await fetch(base + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    const data = res.status === 204 ? undefined : await res.json().catch(() => undefined);
    return { status: res.status, data };
  };

  assert.equal((await fetch(base + '/admin/customers/register', { method: 'POST' })).status, 401);

  const custEmail = `member-${randomUUID().slice(0, 8)}@example.com`;
  // Weak password rejected with 400
  assert.equal((await adminCall('/admin/customers/register', 'POST', {
    email: custEmail, password: 'weakpassword', firstName: 'Ada', lastName: 'Yılmaz',
  })).status, 400);

  const reg = await adminCall('/admin/customers/register', 'POST', {
    email: custEmail.toUpperCase(),
    password: 'StrongPass#2026',
    firstName: 'Ada',
    lastName: 'Yılmaz',
    phone: '+90 555 000 00 00',
  });
  assert.equal(reg.status, 201);
  assert.equal(reg.data.customer.email, custEmail);
  assert.equal(reg.data.customer.passwordHash, undefined);

  // Duplicate email rejected with 409
  assert.equal((await adminCall('/admin/customers/register', 'POST', {
    email: custEmail, password: 'AnotherPass#2026', firstName: 'A', lastName: 'B',
  })).status, 409);

  // Verify scrypt hash and hashed session token in PostgreSQL (no plaintext secrets)
  const db = app.get(Database).pool;
  const { rows: [stored] } = await db.query('SELECT password_hash FROM customers WHERE id = $1', [reg.data.customer.id]);
  assert.match(stored.password_hash, /^scrypt\$16384\$8\$1\$[a-f0-9]{32}\$[a-f0-9]{128}$/);
  assert.ok(!stored.password_hash.includes('StrongPass#2026'));
  const { rows: sessions } = await db.query('SELECT token_hash FROM customer_sessions WHERE customer_id = $1', [reg.data.customer.id]);
  assert.equal(sessions.length, 1);
  assert.notEqual(sessions[0].token_hash, reg.data.token);

  // Second login creates a second persistent session
  const second = await adminCall('/admin/customers/login', 'POST', { email: custEmail, password: 'StrongPass#2026' });
  assert.equal(second.status, 200);
  assert.equal((await adminCall('/admin/customers/login', 'POST', { email: custEmail, password: 'WrongPassword' })).status, 401);

  // Restart service to verify session persistence in PostgreSQL
  await app.close();
  await start();

  const verified = await adminCall('/admin/customers/sessions/verify', 'POST', { token: reg.data.token });
  assert.equal(verified.status, 200);
  assert.equal(verified.data.id, reg.data.customer.id);

  // Profile update
  const updated = await adminCall(`/admin/customers/${reg.data.customer.id}/profile`, 'PATCH', {
    firstName: 'Deniz', lastName: 'Kaya', phone: '+90 555 111 22 33',
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.data.firstName, 'Deniz');

  // Password change enforces policy and revokes other sessions while keeping current token
  assert.equal((await adminCall(`/admin/customers/${reg.data.customer.id}/password`, 'POST', {
    currentPassword: 'StrongPass#2026', newPassword: 'short', keepToken: reg.data.token,
  })).status, 400);
  assert.equal((await adminCall(`/admin/customers/${reg.data.customer.id}/password`, 'POST', {
    currentPassword: 'WrongPassword', newPassword: 'NewStrong#2026', keepToken: reg.data.token,
  })).status, 401);
  assert.equal((await adminCall(`/admin/customers/${reg.data.customer.id}/password`, 'POST', {
    currentPassword: 'StrongPass#2026', newPassword: 'NewStrong#2026', keepToken: reg.data.token,
  })).status, 204);
  assert.equal((await adminCall('/admin/customers/sessions/verify', 'POST', { token: second.data.token })).status, 401);
  assert.equal((await adminCall('/admin/customers/sessions/verify', 'POST', { token: reg.data.token })).status, 200);

  // Explicit logout revokes current session
  assert.equal((await adminCall('/admin/customers/sessions/revoke', 'POST', { token: reg.data.token })).status, 204);
  assert.equal((await adminCall('/admin/customers/sessions/verify', 'POST', { token: reg.data.token })).status, 401);
});

test('a login using a stale password snapshot cannot survive password rotation', { timeout: 10000 }, async t => {
  const customers = app.get(Customers);
  const pool = app.get(Database).pool;
  const credentials = { email: randomUUID() + '@example.com', password: 'OldPassword#2026' };
  const { customer, token } = await customers.register({ ...credentials, firstName: 'A', lastName: 'B', phone: '' });
  const read = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const query = pool.query.bind(pool);
  // Pause after the real SELECT, before the login can use its password snapshot.
  t.mock.method(pool, 'query', async (sql: string, args: unknown[]) => {
    const result = await query(sql, args);
    if (sql.includes('FROM customers WHERE email')) {
      read.resolve();
      await resume.promise;
    }
    return result;
  });
  const login = customers.login(credentials);
  try {
    await read.promise;
    await customers.changePassword(customer.id, {
      currentPassword: credentials.password, newPassword: 'NewPassword#2026', keepToken: token,
    });
  } finally {
    resume.resolve();
  }
  await assert.rejects(login, { name: 'UnauthorizedException' });
  const { rows } = await pool.query('SELECT token_hash FROM customer_sessions WHERE customer_id = $1', [customer.id]);
  assert.equal(rows.length, 1);
  assert.equal((await customers.verifySession(token)).id, customer.id);
  await customers.login({ ...credentials, password: 'NewPassword#2026' });
});

test('customer orders enforce strict ownership and never auto-link historical guest orders', async () => {
  await stock('ACCT', 3);
  const adminCall = async (path: string, method = 'GET', body?: unknown, key?: string) => {
    const headers: Record<string, string> = { authorization: 'Bearer ' + token };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (key) headers['idempotency-key'] = key;
    const res = await fetch(base + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    const data = res.status === 204 ? undefined : await res.json().catch(() => undefined);
    return { status: res.status, data };
  };

  const aliceEmail = `alice-${randomUUID().slice(0, 8)}@example.com`;
  const bobEmail = `bob-${randomUUID().slice(0, 8)}@example.com`;

  // Guest order placed BEFORE Alice creates an account using the same email
  const guestOrder = await buy({ email: aliceEmail, items: [item('ACCT', 1)] });
  assert.equal(guestOrder.status, 201);

  const alice = await adminCall('/admin/customers/register', 'POST', {
    email: aliceEmail, password: 'AlicePass#2026', firstName: 'Alice', lastName: 'One',
  });
  const bob = await adminCall('/admin/customers/register', 'POST', {
    email: bobEmail, password: 'BobPass#20261!', firstName: 'Bob', lastName: 'Two',
  });

  // Historical guest order is NOT linked to Alice's account
  const aliceBefore = await adminCall(`/admin/customers/${alice.data.customer.id}/orders`);
  assert.equal(aliceBefore.status, 200);
  assert.equal(aliceBefore.data.items.length, 0);
  assert.equal((await adminCall(`/admin/customers/${alice.data.customer.id}/orders/${guestOrder.data.id}`)).status, 404);

  // Guest order remains trackable via orderId + email
  const guestLookup = await adminCall(`/admin/orders/${guestOrder.data.id}/lookup`, 'POST', { email: aliceEmail });
  assert.equal(guestLookup.status, 201);

  // Authenticated orders for Alice and Bob
  const aliceOrder = await adminCall(
    `/admin/customers/${alice.data.customer.id}/orders`,
    'POST',
    { email: aliceEmail, items: [item('ACCT', 1)] },
    randomUUID(),
  );
  const bobOrder = await adminCall(
    `/admin/customers/${bob.data.customer.id}/orders`,
    'POST',
    { email: bobEmail, items: [item('ACCT', 1)] },
    randomUUID(),
  );
  assert.equal(aliceOrder.status, 201);
  assert.equal(bobOrder.status, 201);

  const db = app.get(Database);
  const failure = paymentEvent.parse(event('PaymentFailed', aliceOrder.data.id, aliceOrder.data.totalKurus, 'rejected'));
  const lifecycle = app.get(Lifecycle);
  await db.process(failure, lifecycle.apply.bind(lifecycle));
  const aliceList = await adminCall(`/admin/customers/${alice.data.customer.id}/orders`);
  assert.equal(aliceList.data.items[0].cancellationReason, 'PAYMENT_FAILED');
  const detail = await adminCall(`/admin/customers/${alice.data.customer.id}/orders/${aliceOrder.data.id}`);
  assert.equal(detail.data.cancellationReason, 'PAYMENT_FAILED');
  const adminList = await adminCall('/admin/orders');
  assert.equal(adminList.data.items.find((o: { id: string }) => o.id === aliceOrder.data.id).cancellationReason, 'PAYMENT_FAILED');
  assert.deepEqual(aliceList.data.items.map((o: { id: string }) => o.id), [aliceOrder.data.id]);
  assert.equal((await adminCall(`/admin/customers/${alice.data.customer.id}/orders/${aliceOrder.data.id}`)).status, 200);

  // Cross-customer access is strictly denied with 404
  assert.equal((await adminCall(`/admin/customers/${bob.data.customer.id}/orders/${aliceOrder.data.id}`)).status, 404);
  assert.equal((await adminCall(`/admin/customers/${alice.data.customer.id}/orders/${bobOrder.data.id}`)).status, 404);
});

test('repeatable stock seed initializes missing SKUs without overwriting existing inventory and keeps variants isolated', async () => {
  const db = app.get(Database);
  const firstRun = await seedStock(db);
  assert.ok(firstRun.inserted > 30);
  assert.equal(await stock('COAT-OLV-M'), 5);
  assert.equal(await stock('COAT-BLK-M'), 5);

  // Legitimate inventory adjustment is preserved when seedStock runs again
  await stock('COAT-OLV-M', -2);
  assert.equal(await stock('COAT-OLV-M'), 3);
  const secondRun = await seedStock(db);
  assert.equal(secondRun.inserted, 0);
  assert.equal(await stock('COAT-OLV-M'), 3);
  assert.equal(await stock('COAT-BLK-M'), 5);
});
