import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listSchema, orderSchema, productSchema } from '../src/schema.js';
import { samples } from '../src/seed.js';

const base = { name: 'T-shirt', material: 'Cotton', description: 'Crew neck' };
const variant = { sku: ' tee-m ', color: 'Green', priceKurus: 49990 };
const shirt = { ...base, category: 'clothing', variants: [{ ...variant, size: 'M' }] };

test('normalizes SKU and rejects duplicates within one product', () => {
  assert.equal(productSchema.parse(shirt).variants[0]?.sku, 'TEE-M');
  const variants = [...shirt.variants, { ...variant, sku: 'TEE-M', size: 'L' }];
  assert.equal(productSchema.safeParse({ ...shirt, variants }).success, false);
});

test('requires positive safe integer prices in kuruş', () => {
  for (const priceKurus of [0, -1, 12.5, '250', Number.MAX_SAFE_INTEGER + 1]) {
    const variants = [{ ...variant, size: 'M', priceKurus }];
    assert.equal(productSchema.safeParse({ ...shirt, variants }).success, false);
  }
});

test('requires category-specific attributes and rejects stock and status injection', () => {
  const dimensionsCm = { width: 10, depth: 10, height: 20 };
  for (const input of [
    { ...shirt, stock: 3 }, { ...shirt, status: 'published' }, { ...shirt, variants: [] },
    { ...shirt, category: 'footwear' },
    { ...shirt, variants: [{ ...variant, size: 'M', stock: 1 }] },
    { ...base, category: 'footwear', variants: [{ ...variant, shoeSize: 42.1 }] },
    { ...base, category: 'home', variants: [{ ...variant, dimensionsCm: { ...dimensionsCm, width: 0 } }] },
  ]) assert.equal(productSchema.safeParse(input).success, false);
  assert.ok(productSchema.parse({ ...base, category: 'home', variants: [{ ...variant, dimensionsCm }] }));
});

test('bounds pagination and rejects malformed image orders', () => {
  assert.deepEqual(listSchema.parse({}), { page: 1, limit: 20 });
  for (const query of [{ limit: '101' }, { page: '0' }, { category: 'other' }, { q: '  ' }]) {
    assert.equal(listSchema.safeParse(query).success, false);
  }
  const id = 'fb7603eb-6fea-4068-8427-77cceebda8ea';
  assert.equal(orderSchema.safeParse({ imageIds: [id, id] }).success, false);
  assert.equal(orderSchema.safeParse({ imageIds: ['../file'] }).success, false);
});

test('seeded catalog samples have unique SKUs across all products and consistent color media', () => {
  const allSkus = new Set<string>();
  for (const entry of samples) {
    const parsed = productSchema.parse(entry.product);
    const variantColors = new Set(parsed.variants.map(v => v.color));
    for (const v of parsed.variants) {
      assert.ok(!allSkus.has(v.sku), `Duplicate SKU across catalog: ${v.sku}`);
      allSkus.add(v.sku);
    }
    for (const media of entry.media) {
      if (media.color) assert.ok(variantColors.has(media.color), `Unmatched media color ${media.color}`);
    }
  }
  assert.ok(samples.length >= 7);
  assert.ok(allSkus.size >= 40);
});
