export type PaymentStatus = 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'REFUNDED';

export type Outcome = 'success' | 'failure';

export interface PaymentProvider {
  settle(orderId: string, amountKurus: number, outcome: Outcome): Promise<'SUCCEEDED' | 'FAILED'>;
  refund(orderId: string, amountKurus: number): Promise<'REFUNDED'>;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertNever(label: string, value: never): never {
  throw new RangeError(`Invalid ${label}: ${String(value)}`);
}

function validateOrderId(orderId: string): void {
  if (typeof orderId !== 'string' || !UUID_PATTERN.test(orderId)) {
    throw new RangeError('Invalid orderId: expected canonical UUID');
  }
}

function validateAmountKurus(amountKurus: number): void {
  if (typeof amountKurus !== 'number' || !Number.isSafeInteger(amountKurus) || amountKurus <= 0) {
    throw new RangeError('Invalid amountKurus: expected positive safe integer');
  }
}

function validateOutcome(outcome: Outcome): void {
  if (outcome !== 'success' && outcome !== 'failure') {
    throw new RangeError(`Invalid outcome: ${String(outcome)}`);
  }
}

export class FakePaymentProvider implements PaymentProvider {
  async settle(
    orderId: string,
    amountKurus: number,
    outcome: Outcome,
  ): Promise<'SUCCEEDED' | 'FAILED'> {
    validateOrderId(orderId);
    validateAmountKurus(amountKurus);
    validateOutcome(outcome);
    return outcome === 'success' ? 'SUCCEEDED' : 'FAILED';
  }

  async refund(orderId: string, amountKurus: number): Promise<'REFUNDED'> {
    validateOrderId(orderId);
    validateAmountKurus(amountKurus);
    return 'REFUNDED';
  }
}

export function decidePayment(
  status: PaymentStatus,
  action: Outcome | 'refund' | 'cancel',
): 'success' | 'failure' | 'refund' | 'ignore' | 'conflict' {
  switch (status) {
    case 'PENDING':
      switch (action) {
        case 'success':
          return 'success';
        case 'failure':
          return 'failure';
        case 'refund':
          return 'conflict';
        case 'cancel':
          return 'ignore';
        default:
          return assertNever('payment action', action);
      }
    case 'SUCCEEDED':
      switch (action) {
        case 'cancel':
        case 'refund':
          return 'refund';
        case 'success':
          return 'ignore';
        case 'failure':
          return 'conflict';
        default:
          return assertNever('payment action', action);
      }
    case 'FAILED':
      switch (action) {
        case 'failure':
        case 'cancel':
          return 'ignore';
        case 'success':
        case 'refund':
          return 'conflict';
        default:
          return assertNever('payment action', action);
      }
    case 'REFUNDED':
      switch (action) {
        case 'refund':
        case 'cancel':
        case 'success':
          return 'ignore';
        case 'failure':
          return 'conflict';
        default:
          return assertNever('payment action', action);
      }
    default:
      return assertNever('payment status', status);
  }
}
