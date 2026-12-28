import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FakePaymentProvider, decidePayment } from '../src/provider.js';
import type { Outcome, PaymentProvider, PaymentStatus } from '../src/provider.js';

const ORDER_ID = '123e4567-e89b-12d3-a456-426614174000';
const UPPER_ORDER_ID = '123E4567-E89B-12D3-A456-426614174000';

type Action = Outcome | 'refund' | 'cancel';
type Decision = ReturnType<typeof decidePayment>;

describe('decidePayment', () => {
  const cases: ReadonlyArray<readonly [PaymentStatus, Action, Decision]> = [
    ['PENDING', 'success', 'success'],
    ['PENDING', 'failure', 'failure'],
    ['PENDING', 'refund', 'conflict'],
    ['PENDING', 'cancel', 'ignore'],

    ['SUCCEEDED', 'success', 'ignore'],
    ['SUCCEEDED', 'failure', 'conflict'],
    ['SUCCEEDED', 'refund', 'refund'],
    ['SUCCEEDED', 'cancel', 'refund'],

    ['FAILED', 'success', 'conflict'],
    ['FAILED', 'failure', 'ignore'],
    ['FAILED', 'refund', 'conflict'],
    ['FAILED', 'cancel', 'ignore'],

    ['REFUNDED', 'success', 'ignore'],
    ['REFUNDED', 'failure', 'conflict'],
    ['REFUNDED', 'refund', 'ignore'],
    ['REFUNDED', 'cancel', 'ignore'],
  ];

  for (const [status, action, expected] of cases) {
    it(`maps ${status} + ${action} -> ${expected}`, () => {
      assert.equal(decidePayment(status, action), expected);
    });
  }

  it('throws on invalid runtime status or action', () => {
    assert.throws(() => decidePayment('UNKNOWN' as unknown as PaymentStatus, 'success'), RangeError);
    assert.throws(() => decidePayment('PENDING', 'void' as unknown as Action), RangeError);
  });
});

describe('FakePaymentProvider', () => {
  it('returns deterministic and stable settlement results', async () => {
    const provider: PaymentProvider = new FakePaymentProvider();
    const otherInstance: PaymentProvider = new FakePaymentProvider();

    assert.equal(await provider.settle(ORDER_ID, 1, 'success'), 'SUCCEEDED');
    assert.equal(await provider.settle(ORDER_ID, 1, 'success'), 'SUCCEEDED');
    assert.equal(await otherInstance.settle(UPPER_ORDER_ID, Number.MAX_SAFE_INTEGER, 'success'), 'SUCCEEDED');

    assert.equal(await provider.settle(ORDER_ID, 2500, 'failure'), 'FAILED');
    assert.equal(await provider.settle(ORDER_ID, 2500, 'failure'), 'FAILED');
    assert.equal(await otherInstance.settle(UPPER_ORDER_ID, 2500, 'failure'), 'FAILED');
  });

  it('returns deterministic refund results', async () => {
    const provider: PaymentProvider = new FakePaymentProvider();

    assert.equal(await provider.refund(ORDER_ID, 1), 'REFUNDED');
    assert.equal(await provider.refund(ORDER_ID, 1), 'REFUNDED');
    assert.equal(await provider.refund(UPPER_ORDER_ID, Number.MAX_SAFE_INTEGER), 'REFUNDED');
  });

  it('rejects invalid UUID orderIds for settle and refund', async () => {
    const provider: PaymentProvider = new FakePaymentProvider();
    const invalidOrderIds: ReadonlyArray<string> = [
      '',
      'order-123',
      '123e4567-e89b-12d3-a456',
      '123e4567-e89b-12d3-a456-42661417400g',
      '123e4567e89b12d3a456426614174000',
      ` ${ORDER_ID}`,
      `${ORDER_ID} `,
      null as unknown as string,
    ];

    for (const badId of invalidOrderIds) {
      await assert.rejects(() => provider.settle(badId, 100, 'success'), RangeError);
      await assert.rejects(() => provider.refund(badId, 100), RangeError);
    }
  });

  it('rejects non-positive and unsafe amounts for settle and refund', async () => {
    const provider: PaymentProvider = new FakePaymentProvider();
    const invalidAmounts: ReadonlyArray<number> = [
      0,
      -1,
      -10_000,
      Number.MIN_SAFE_INTEGER,
      0.5,
      99.99,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
      '100' as unknown as number,
    ];

    for (const badAmount of invalidAmounts) {
      await assert.rejects(() => provider.settle(ORDER_ID, badAmount, 'success'), RangeError);
      await assert.rejects(() => provider.refund(ORDER_ID, badAmount), RangeError);
    }
  });

  it('rejects invalid outcomes for settle', async () => {
    const provider: PaymentProvider = new FakePaymentProvider();
    const invalidOutcomes: ReadonlyArray<Outcome> = [
      '' as Outcome,
      'refund' as unknown as Outcome,
      'cancel' as unknown as Outcome,
      'SUCCEEDED' as unknown as Outcome,
      undefined as unknown as Outcome,
    ];

    for (const badOutcome of invalidOutcomes) {
      await assert.rejects(() => provider.settle(ORDER_ID, 500, badOutcome), RangeError);
    }
  });
});
