import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adjustmentSchema, canTransition, orderSchema, Status, totalKurus } from '../src/domain.js';
import { strongPasswordSchema } from '../../shared/validation.js';

const item = { productId: '000000000000000000000001', sku: 'TEE-M', quantity: 2 };
const email = 'buyer@example.com';

test('only the three permitted order transitions are valid', () => {
  const states: Status[] = ['ODEME_BEKLIYOR', 'ONAYLANDI', 'IPTAL', 'IADE_EDILDI'];
  const allowed = ['ODEME_BEKLIYOR:ONAYLANDI', 'ODEME_BEKLIYOR:IPTAL', 'ONAYLANDI:IADE_EDILDI'];
  for (const from of states) {
    for (const to of states) {
      assert.equal(canTransition(from, to), allowed.includes(`${from}:${to}`));
    }
  }
});

test('totals use integer kuruş and reject overflow', () => {
  assert.equal(totalKurus([{ ...item, priceKurus: 49990 }, { ...item, priceKurus: 159 }]), 100298);
  assert.throws(() => totalKurus([{ ...item, priceKurus: Number.MAX_SAFE_INTEGER }]));
});

test('input rejects client prices, repeated SKUs and invalid quantities', () => {
  for (const items of [
    [], [item, { ...item, sku: ' tee-m ' }], [{ ...item, priceKurus: 1 }],
    ...[0, -1, 0.5, '1', 10001].map(quantity => [{ ...item, quantity }]),
  ]) assert.equal(orderSchema.safeParse({ email, items }).success, false);
  for (const delta of [0, 0.1, 2147483648, -2147483648]) {
    assert.equal(adjustmentSchema.safeParse({ delta }).success, false);
  }
});

test('strongPasswordSchema requires 12+ chars with uppercase, lowercase, digit, and special character', () => {
  for (const valid of ['UgurStore#2026', 'ŞifreGüçlü!99', 'Abcd1234!@#$']) {
    assert.equal(strongPasswordSchema.safeParse(valid).success, true, valid);
  }
  for (const invalid of [
    'Short#123',          // < 12 chars
    'alllowercase#123',   // no uppercase
    'ALLUPPERCASE#123',   // no lowercase
    'NoDigitsHere!@#',    // no digit
    'NoSpecialChars12',   // no special char
    '            ',       // blank
  ]) {
    assert.equal(strongPasswordSchema.safeParse(invalid).success, false, invalid);
  }
});
