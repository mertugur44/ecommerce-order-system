import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { INestApplication } from '@nestjs/common';
import { Admin, Consumer, Producer, stringDeserializers, stringSerializers } from '@platformatic/kafka';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { GenericContainer, StartedTestContainer, Wait } from 'testcontainers';
import { createApp as createOrder } from '../../order/src/app.js';
import { Database } from '../../order/src/database.js';
import { Lifecycle } from '../../order/src/lifecycle.js';
import { createApp as createPayment } from '../src/app.js';
import { PaymentDatabase } from '../src/database.js';
import { event, Event, orderTopic, paymentTopic } from '../../shared/events.js';

let orderDb: StartedPostgreSqlContainer;
let paymentDb: StartedPostgreSqlContainer;
let kafka: StartedTestContainer;
let orders: INestApplication;
let payments: INestApplication;
let producer: Producer<string, string, string, string>;
const token = randomUUID();
const productId = '000000000000000000000001';
const catalog = createServer((_req, res) => res.end(JSON.stringify({
  id: productId, status: 'published', variants: [{ sku: 'SHIRT', priceKurus: 49990 }],
})));

function configure(db: StartedPostgreSqlContainer) {
  Object.assign(process.env, {
    PGHOST: db.getHost(), PGPORT: String(db.getPort()), PGUSER: db.getUsername(), PGDATABASE: db.getDatabase(),
    POSTGRES_PASSWORD: db.getPassword(), PAYMENT_DB_PASSWORD: db.getPassword(),
  });
}

async function startOrder(withKafka = true) {
  configure(orderDb);
  orders = await createOrder(withKafka);
  await orders.listen(0, '127.0.0.1');
}

async function startPayment() {
  configure(paymentDb);
  payments = await createPayment();
  await payments.listen(0, '127.0.0.1');
}

async function startKafka() {
  const socket = createServer();
  await new Promise<void>(resolve => socket.listen(0, '127.0.0.1', resolve));
  const address = socket.address();
  assert.ok(address && typeof address !== 'string');
  const port = address.port;
  await new Promise<void>(resolve => socket.close(() => resolve()));
  kafka = await new GenericContainer('apache/kafka:4.1.2')
    .withExposedPorts({ container: 9092, host: port })
    .withEnvironment({
      KAFKA_NODE_ID: '1', KAFKA_PROCESS_ROLES: 'broker,controller',
      KAFKA_LISTENERS: 'PLAINTEXT://:9092,CONTROLLER://:9093',
      KAFKA_ADVERTISED_LISTENERS: 'PLAINTEXT://127.0.0.1:' + port,
      KAFKA_CONTROLLER_LISTENER_NAMES: 'CONTROLLER',
      KAFKA_LISTENER_SECURITY_PROTOCOL_MAP: 'PLAINTEXT:PLAINTEXT,CONTROLLER:PLAINTEXT',
      KAFKA_CONTROLLER_QUORUM_VOTERS: '1@localhost:9093',
      KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR: '1', KAFKA_OFFSETS_TOPIC_NUM_PARTITIONS: '1',
      KAFKA_GROUP_INITIAL_REBALANCE_DELAY_MS: '0', KAFKA_AUTO_CREATE_TOPICS_ENABLE: 'false',
    }).withWaitStrategy(Wait.forLogMessage(/Kafka Server started/)).start();
  process.env.KAFKA_BROKERS = '127.0.0.1:' + port;
  const config = { clientId: 'integration', bootstrapBrokers: [process.env.KAFKA_BROKERS] };
  const admin = new Admin(config);
  try {
    await admin.createTopics({
      topics: [orderTopic, paymentTopic, orderTopic + '.dlq', paymentTopic + '.dlq'], partitions: 3, replicas: 1,
    });
  } finally {
    await admin.close();
  }
  producer = new Producer({ ...config, serializers: stringSerializers, acks: -1 });
}

before(async () => {
  await new Promise<void>(resolve => catalog.listen(0, '127.0.0.1', resolve));
  const address = catalog.address();
  assert.ok(address && typeof address !== 'string');
  process.env.PRODUCT_URL = 'http://127.0.0.1:' + address.port;
  process.env.ADMIN_TOKEN = token;
  orderDb = await new PostgreSqlContainer('postgres:18-alpine').withPassword(randomUUID()).start();
  paymentDb = await new PostgreSqlContainer('postgres:18-alpine').withPassword(randomUUID()).start();
  await startKafka();
  await startOrder(false);
});

after(async () => {
  catalog.close();
  catalog.closeAllConnections();
  await Promise.all([orders?.close(), payments?.close(), producer?.close(true)]);
  await Promise.all([orderDb?.stop(), paymentDb?.stop(), kafka?.stop()]);
});

async function request(app: INestApplication, path: string, body?: unknown, status = 200, authenticated = true) {
  const response = await fetch(await app.getUrl() + path, {
    method: body ? (path.includes('stock') ? 'PATCH' : 'POST') : 'GET',
    headers: {
      'content-type': 'application/json', 'idempotency-key': randomUUID(),
      'x-correlation-id': 'phase-three-test', authorization: authenticated ? 'Bearer ' + token : '',
    },
    body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
  });
  const data = await response.json();
  assert.equal(response.status, status, JSON.stringify(data));
  return data;
}

async function until(check: () => Promise<boolean>, description: string) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await delay(100);
  }
  assert.fail('Timed out waiting for ' + description);
}

const orderPool = () => orders.get(Database).pool;
const paymentPool = () => payments.get(PaymentDatabase).pool;
const stock = async () => (await request(orders, '/admin/stock/SHIRT')).available;
const buy = async () => (await request(orders, '/orders', {
  email: 'buyer@example.com', items: [{ sku: 'SHIRT', productId, quantity: 1 }],
}, 201)).id as string;
const settle = (id: string, outcome: string) => request(payments, '/admin/payments/' + id + '/settle', { outcome }, 201);
const refund = (id: string) => request(orders, '/admin/orders/' + id + '/refund', {}, 201);
const state = (id: string, status: string) => until(async () =>
  (await request(orders, '/admin/orders/' + id)).status === status, status);
const paymentState = (id: string, status: string) => until(async () =>
  (await paymentPool().query('SELECT status FROM payments WHERE order_id=$1', [id])).rows[0]?.status === status, status);
async function send(topic: string, message: Event) {
  await producer.send({ messages: [{ topic, key: message.orderId, value: JSON.stringify(message) }] });
}
async function processed(db: ReturnType<typeof orderPool>, message: Event) {
  await until(async () => Boolean((await db.query(
    'SELECT 1 FROM processed_events WHERE event_id=$1', [message.eventId],
  )).rowCount), message.type);
}
async function published(db: ReturnType<typeof orderPool>, id: string, type: string) {
  const get = () => db.query(
    "SELECT payload FROM outbox WHERE payload->>'orderId'=$1 AND payload->>'type'=$2 AND published_at IS NOT NULL",
    [id, type],
  );
  await until(async () => (await get()).rowCount === 1, type);
  return (await get()).rows[0].payload as Event;
}

test('committed outbox survives order restart and payment downtime', async t => {
  await request(orders, '/admin/stock/SHIRT', { delta: 20 });
  const first = await buy();
  assert.equal((await orderPool().query('SELECT * FROM outbox WHERE published_at IS NULL')).rowCount, 1);
  await orders.close();
  await startOrder();
  const created = await published(orderPool(), first, 'OrderCreated');
  assert.equal(created.correlationId, 'phase-three-test');
  await startPayment();
  await paymentState(first, 'PENDING');
  const connection = await orderPool().connect();
  try {
    const { rows } = await orderPool().query('SELECT current_database() AS db, inet_server_port() AS port');
    assert.equal(rows[0].db, orderDb.getDatabase());
    assert.equal(rows[0].port, 5432);
  } finally {
    connection.release();
  }
  await payments.close();
  const ids = await Promise.all([buy(), buy(), buy()]);
  for (const id of ids) await published(orderPool(), id, 'OrderCreated');
  await startPayment();
  let recovered = 0;
  for (const id of ids) {
    await paymentState(id, 'PENDING');
    await settle(id, 'success');
    await state(id, 'ONAYLANDI');
    recovered++;
  }
  t.diagnostic(`Recovered ${recovered}/${ids.length} orders after payment downtime`);
  assert.equal(recovered, 3);
  assert.equal(await stock(), 16);
  await send(orderTopic, created);
  const duplicate = { ...created, eventId: randomUUID() };
  await send(orderTopic, duplicate);
  await processed(paymentPool(), duplicate);
  assert.equal((await paymentPool().query('SELECT * FROM payments WHERE order_id=$1', [first])).rowCount, 1);
  await settle(first, 'success');
  await state(first, 'ONAYLANDI');
});

test('payment rejects card data and unauthorized access, then confirms exactly once', async () => {
  const id = await buy();
  await paymentState(id, 'PENDING');
  const path = '/admin/payments/' + id + '/settle';
  await request(payments, path, { outcome: 'success' }, 401, false);
  await request(payments, path, { outcome: 'success', card: 'invalid' }, 400);
  await Promise.all([settle(id, 'success'), settle(id, 'success')]);
  await state(id, 'ONAYLANDI');
  const success = await published(paymentPool(), id, 'PaymentSucceeded');
  await send(paymentTopic, success);
  const duplicate = { ...success, eventId: randomUUID() };
  await send(paymentTopic, duplicate);
  await processed(orderPool(), duplicate);
  assert.equal(await stock(), 15);
  await request(payments, path, { outcome: 'failure' }, 409);
});

test('failed payment restores inventory once across duplicate and delayed events', async () => {
  const before = await stock();
  const id = await buy();
  await paymentState(id, 'PENDING');
  await settle(id, 'failure');
  await state(id, 'IPTAL');
  const path = '/admin/orders/' + id;
  assert.equal((await request(orders, path)).cancellationReason, 'PAYMENT_FAILED');
  assert.equal((await request(orders, path + '/lookup', { email: 'buyer@example.com' }, 201)).cancellationReason, 'PAYMENT_FAILED');
  await published(orderPool(), id, 'OrderCancelled');
  const failed = await published(paymentPool(), id, 'PaymentFailed');
  await send(paymentTopic, failed);
  const duplicate = { ...failed, eventId: randomUUID() };
  await send(paymentTopic, duplicate);
  await processed(orderPool(), duplicate);
  assert.equal(await stock(), before);
  assert.equal((await orderPool().query('SELECT * FROM processed_events WHERE event_id=$1', [failed.eventId])).rowCount, 1);
});

test('expiration and late settlement compensate without reconfirming or releasing twice', async () => {
  const before = await stock();
  const id = await buy();
  await paymentState(id, 'PENDING');
  await orderPool().query("UPDATE orders SET created_at=now()-interval '16 minutes' WHERE id=$1", [id]);
  await Promise.all([orders.get(Lifecycle).expire(), orders.get(Lifecycle).expire()]);
  await state(id, 'IPTAL');
  const cancelled = await published(orderPool(), id, 'OrderCancelled');
  await processed(paymentPool(), cancelled);
  assert.equal(await stock(), before);
  assert.equal((await settle(id, 'success')).status, 'REFUNDED');
  const compensation = await published(orderPool(), id, 'RefundRequested');
  await processed(paymentPool(), compensation);
  const refunded = await published(paymentPool(), id, 'PaymentRefunded');
  await processed(orderPool(), refunded);
  await state(id, 'IPTAL');
  assert.equal((await request(orders, '/admin/orders/' + id)).cancellationReason, 'PAYMENT_EXPIRED');
  assert.equal(await stock(), before);
});

test('a late success before the expiry worker runs still cancels and compensates', async () => {
  const before = await stock();
  const id = await buy();
  await paymentState(id, 'PENDING');
  await orders.close();
  await settle(id, 'success');
  await published(paymentPool(), id, 'PaymentSucceeded');
  await startOrder(false);
  await orderPool().query("UPDATE orders SET created_at=now()-interval '16 minutes' WHERE id=$1", [id]);
  await orders.close();
  await startOrder();
  await state(id, 'IPTAL');
  await paymentState(id, 'REFUNDED');
  const refunded = await published(paymentPool(), id, 'PaymentRefunded');
  await processed(orderPool(), refunded);
  assert.equal(await stock(), before);
});

test('the background sweep expires an unpaid order without a payment callback', async () => {
  const before = await stock();
  const id = await buy();
  await paymentState(id, 'PENDING');
  await orderPool().query("UPDATE orders SET created_at=now()-interval '16 minutes' WHERE id=$1", [id]);
  await state(id, 'IPTAL');
  const cancelled = await published(orderPool(), id, 'OrderCancelled');
  await processed(paymentPool(), cancelled);
  assert.equal(await stock(), before);
  assert.equal((await request(payments, '/admin/payments/' + id)).cancelled, true);
});

test('administrator refund releases stock only after payment refund confirmation', async () => {
  const before = await stock();
  const id = await buy();
  await paymentState(id, 'PENDING');
  await request(orders, '/admin/orders/' + id + '/refund', {}, 409);
  await settle(id, 'success');
  await state(id, 'ONAYLANDI');
  await request(orders, '/admin/orders/' + id + '/refund', {}, 401, false);
  assert.equal(await stock(), before - 1);
  await payments.close();
  await Promise.all([refund(id), refund(id)]);
  assert.equal(await stock(), before - 1);
  await startPayment();
  await state(id, 'IADE_EDILDI');
  await request(orders, '/admin/orders/' + id + '/refund', {}, 409);
  await published(orderPool(), id, 'RefundRequested');
  await paymentState(id, 'REFUNDED');
  const refunded = await published(paymentPool(), id, 'PaymentRefunded');
  const duplicate = { ...refunded, eventId: randomUUID() };
  await send(paymentTopic, duplicate);
  await processed(orderPool(), duplicate);
  assert.equal(await stock(), before);
});

test('PaymentRefunded survives three PostgreSQL failures and releases stock exactly once', async () => {
  const before = await stock();
  const id = await buy();
  await paymentState(id, 'PENDING');
  await settle(id, 'success');
  await state(id, 'ONAYLANDI');
  const db = orderPool();
  // Sequence increments survive rollback. Fail after the order update, before releasing stock.
  await db.query(`
    CREATE SEQUENCE refund_attempts;
    CREATE FUNCTION fail_stock_update() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF nextval('refund_attempts') <= 3 THEN
        RAISE EXCEPTION 'stock temporarily locked' USING ERRCODE = '55P03';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER fail_stock_update BEFORE UPDATE ON stock
      FOR EACH ROW EXECUTE FUNCTION fail_stock_update();
  `);
  try {
    await refund(id);
    const refunded = await published(paymentPool(), id, 'PaymentRefunded');
    await processed(db, refunded);
    assert.equal((await db.query('SELECT last_value FROM refund_attempts')).rows[0].last_value, '4');
    await state(id, 'IADE_EDILDI');
    assert.equal(await stock(), before);
    await send(paymentTopic, refunded);
    const marker = { ...refunded, eventId: randomUUID() };
    await send(paymentTopic, marker);
    await processed(db, marker);
    assert.equal(await stock(), before);
  } finally {
    await db.query('DROP TRIGGER fail_stock_update ON stock; DROP FUNCTION fail_stock_update(); DROP SEQUENCE refund_attempts');
  }
});

test('cancellation before creation preserves the marker for late success', async () => {
  const id = randomUUID();
  const cancel = event('OrderCancelled', id, 49990, 'out-of-order');
  await send(orderTopic, cancel);
  await processed(paymentPool(), cancel);
  const create = event('OrderCreated', id, 49990, 'out-of-order');
  await send(orderTopic, create);
  await processed(paymentPool(), create);
  assert.equal((await request(payments, '/admin/payments/' + id)).cancelled, true);
});

test('poison messages reach the dead-letter topic and the next valid event is processed', async () => {
  const consumer = new Consumer({
    clientId: 'dlq-test', groupId: 'dlq-test', bootstrapBrokers: [process.env.KAFKA_BROKERS!],
    deserializers: stringDeserializers,
  });
  try {
    const stream = await consumer.consume({
      topics: [orderTopic + '.dlq'], mode: 'earliest', autocommit: false, maxWaitTime: 250,
    });
    const id = randomUUID();
    const invalid = event('OrderCreated', id, 0, 'invalid');
    await send(orderTopic, invalid);
    const next = event('OrderCreated', id, 200, 'valid');
    await send(orderTopic, next);
    await processed(paymentPool(), next);
    const result = await stream[Symbol.asyncIterator]().next();
    assert.equal(result.value?.key, id);
    const dead = JSON.parse(result.value!.value);
    assert.equal(dead.topic, orderTopic);
    assert.equal(JSON.parse(dead.value).eventId, invalid.eventId);
    assert.equal((await paymentPool().query('SELECT 1 FROM processed_events WHERE event_id=$1', [invalid.eventId])).rowCount, 0);
    const mismatch = event('OrderCreated', id, 201, 'wrong-amount');
    await send(orderTopic, mismatch);
    const followUp = event('OrderCreated', id, 200, 'valid');
    await send(orderTopic, followUp);
    await processed(paymentPool(), followUp);
    const failed = await stream[Symbol.asyncIterator]().next();
    assert.equal(JSON.parse(failed.value!.value).reason, 'Order amount mismatch');
    assert.equal((await paymentPool().query('SELECT 1 FROM processed_events WHERE event_id=$1', [mismatch.eventId])).rowCount, 0);
    assert.equal((await request(payments, '/admin/payments/' + id)).amountKurus, 200);
  } finally {
    await consumer.close(true);
  }
});
