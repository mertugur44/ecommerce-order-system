import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import sharp from 'sharp';
import { createApp } from '../src/app.js';
import { maxBytes } from '../src/images.js';
import { Products } from '../src/products.js';
import { seed, samples } from '../src/seed.js';

let container: StartedMongoDBContainer;
let app: INestApplication;
let base: string;
let directory: string;
const token = randomUUID();
const admin = '/admin/products';
const shirt = {
  name: 'Blue shirt', description: 'Cotton crew neck', category: 'clothing', material: 'Cotton',
  variants: [{ size: 'M', color: 'Blue', sku: 'BLUE-M', priceKurus: 32990 }],
};

async function start() {
  app = await createApp();
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();
}

before(async () => {
  container = await new MongoDBContainer('mongo:8.0').start();
  directory = await mkdtemp(join(tmpdir(), 'product-test-'));
  process.env.MONGODB_URI = container.getConnectionString() + '/?directConnection=true';
  process.env.IMAGE_DIR = directory;
  process.env.ADMIN_TOKEN = token;
  await start();
});

after(async () => {
  await app?.close();
  await container?.stop();
  if (directory) await rm(directory, { recursive: true, force: true });
});

async function request(path: string, status = 200, method = 'GET', body?: unknown) {
  const headers: Record<string, string> = {};
  if (path.startsWith(admin)) headers.authorization = 'Bearer ' + token;
  if (body && !(body instanceof FormData)) headers['content-type'] = 'application/json';
  const response = await fetch(base + path, {
    method, headers, body: body instanceof FormData ? body : JSON.stringify(body),
  });
  assert.ok(response.headers.get('x-correlation-id'));
  const data = Buffer.from(await response.arrayBuffer());
  assert.equal(response.status, status, `${method} ${path}: ${data.toString('utf8', 0, 256)}`);
  if (response.headers.get('content-type') === 'image/webp') return data;
  return data.length ? JSON.parse(data.toString()) : undefined;
}

function upload(data: Uint8Array<ArrayBuffer>, type = 'image/png') {
  const form = new FormData();
  form.set('file', new Blob([data], { type }), 'sample.png');
  return form;
}

test('admin routes fail closed, including without a configured token', async () => {
  for (const authorization of ['', 'Bearer wrong']) {
    const response = await fetch(base + admin, {
      method: 'POST', headers: { authorization, 'x-correlation-id': 'check-1' },
    });
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('x-correlation-id'), 'check-1');
    await response.text();
  }
  delete process.env.ADMIN_TOKEN;
  try {
    await request(admin, 401);
  } finally {
    process.env.ADMIN_TOKEN = token;
  }
});

test('seed is repeatable and catalog and images persist across restarts', async () => {
  await seed(app.get(Products));
  await seed(app.get(Products));
  await app.close();
  await start();
  const { items } = await request('/products');
  assert.equal(items.length, samples.length);
  for (const item of items) {
    const filtered = await request('/products?category=' + item.category);
    assert.ok(filtered.items.some((entry: { id: string }) => entry.id === item.id));
    assert.ok(filtered.items.every((entry: { category: string }) => entry.category === item.category));
    const detail = await request('/products/' + item.id);
    assert.equal(detail.images[0].thumbnailUrl, item.thumbnailUrl);
    assert.ok(detail.variants.length);
    const full = await sharp(await request(detail.images[0].url)).metadata();
    const thumb = await sharp(await request(item.thumbnailUrl)).metadata();
    assert.equal(full.format, 'webp');
    assert.equal(thumb.format, 'webp');
    assert.equal(Math.max(thumb.width, thumb.height), 320);
  }
  const multiColor = await request('/products/000000000000000000000005');
  assert.deepEqual(multiColor.images.map((img: { color?: string }) => img.color), ['Zeytin', 'Siyah', 'Lacivert']);
  assert.equal((await request('/products?q=canvas-crm-39')).items[0].category, 'footwear');
  assert.equal((await request('/products?q=seramik&category=home')).items.length, 1);
  assert.equal((await request('/products?q=.*')).items.length, 0);
  assert.equal((await request('/products?limit=1&page=2')).items[0].id, items[1].id);
});

test('drafts remain private, edits persist, publishing and unpublishing control access', async () => {
  const draft = await request(admin, 201, 'POST', shirt);
  const path = '/products/' + draft.id;
  assert.equal(draft.status, 'draft');
  await request(path, 404);
  assert.equal((await request('/products?q=BLUE-M')).items.length, 0);
  assert.equal((await request(admin + '?q=BLUE-M')).items.length, 1);
  const updated = { ...shirt, name: 'Blue cotton shirt' };
  await request('/admin' + path, 200, 'PUT', updated);
  await request('/admin' + path + '/publish', 200, 'POST');
  assert.equal((await request(path)).name, updated.name);
  assert.equal((await request('/products?q=BLUE-M')).items[0].priceFromKurus, 32990);
  await request('/admin' + path + '/unpublish', 200, 'POST');
  await request(path, 404);
  assert.equal((await request('/products?q=BLUE-M')).items.length, 0);
});

test('unique SKU index rejects concurrent inserts and conflicting edits', async () => {
  const input = { ...shirt, variants: [{ ...shirt.variants[0], sku: 'RACE' }] };
  const results = await Promise.all([0, 1].map(() => fetch(base + admin, {
    method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify(input),
  })));
  assert.deepEqual(results.map(r => r.status).sort(), [201, 409]);
  const entries = await Promise.all(results.map(r => r.json()));
  const id = entries.find(entry => entry.id).id;
  await request(admin + '/' + id, 409, 'PUT', shirt);
  assert.equal((await request(admin + '/' + id)).variants[0].sku, 'RACE');
});

test('invalid inputs fail before writes', async () => {
  await request(admin, 400, 'POST', { ...shirt, inventory: 5 });
  await request('/products?category=invalid', 400);
  await request('/products?limit=0', 400);
  await request('/products/bad-id', 400);
  await request(admin + '/ffffffffffffffffffffffff/publish', 404, 'POST');
});

test('image validation, draft preview, ordering and deletion', async () => {
  const draft = await request(admin, 201, 'POST', { ...shirt, variants: [{ ...shirt.variants[0], sku: 'IMG' }] });
  const path = admin + '/' + draft.id;
  const images = path + '/images';
  const beforeFiles = await readdir(directory);
  const png = await sharp({ create: { width: 640, height: 400, channels: 3, background: 'blue' } }).png().toBuffer();
  await request(images, 400, 'POST', new FormData());
  await request(images, 400, 'POST', upload(new Uint8Array([1, 2, 3])));
  await request(images, 415, 'POST', upload(new Uint8Array(png), 'image/jpeg'));
  await request(images, 413, 'POST', upload(new Uint8Array(maxBytes + 1)));
  assert.deepEqual(await readdir(directory), beforeFiles);
  const first = (await request(images, 201, 'POST', upload(new Uint8Array(png)))).images[0];
  const second = (await request(images, 201, 'POST', upload(new Uint8Array(png)))).images[1];
  await request(first.url, 404);
  await request(first.thumbnailUrl, 404);
  await request('/admin' + first.url);
  await request(images + '/order', 400, 'PUT', { imageIds: [first.id, first.id] });
  await request(images + '/order', 409, 'PUT', { imageIds: [first.id] });
  await request(images + '/order', 200, 'PUT', { imageIds: [second.id, first.id] });
  await request(path + '/publish', 200, 'POST');
  assert.equal((await request('/products?q=IMG')).items[0].thumbnailUrl, second.thumbnailUrl);
  await request(second.thumbnailUrl);
  await request('/admin' + second.url, 204, 'DELETE');
  await request(second.thumbnailUrl, 404);
  await request(second.url, 404);
  assert.equal((await request(path)).images.length, 1);
  await request(path + '/unpublish', 200, 'POST');
  await request(first.url, 404);
  await request('/admin' + first.url, 204, 'DELETE');
  assert.deepEqual(await readdir(directory), beforeFiles);
});

test('concurrent uploads respect the cap and clean rejected files', async () => {
  const draft = await request(admin, 201, 'POST', { ...shirt, variants: [{ ...shirt.variants[0], sku: 'CAP' }] });
  const path = admin + '/' + draft.id;
  const files = await readdir(directory);
  const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'green' } }).png().toBuffer();
  const results = await Promise.all(Array.from({ length: 11 }, async () => {
    const response = await fetch(base + path + '/images', {
      method: 'POST', headers: { authorization: 'Bearer ' + token }, body: upload(new Uint8Array(png)),
    });
    await response.text();
    return response.status;
  }));
  assert.equal(results.filter(status => status === 201).length, 10);
  assert.equal(results.filter(status => status === 409).length, 1);
  assert.equal((await request(path)).images.length, 10);
  assert.equal((await readdir(directory)).length, files.length + 20);
});
