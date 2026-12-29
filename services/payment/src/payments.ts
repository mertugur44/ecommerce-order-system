import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PoolClient } from 'pg';
import { enqueue } from '../../shared/database.js';
import { event, OrderEvent, RejectedEvent } from '../../shared/events.js';
import { PaymentDatabase } from './database.js';
import { decidePayment, Outcome, PaymentProvider, PaymentStatus } from './provider.js';

type Payment = {
  order_id: string;
  amount_kurus: string;
  status: PaymentStatus;
  cancelled: boolean;
};

@Injectable()
export class Payments {
  constructor(
    private readonly db: PaymentDatabase,
    @Inject('PaymentProvider') private readonly provider: PaymentProvider,
  ) {}

  private async lock(client: PoolClient, orderId: string) {
    const { rows: [payment] } = await client.query<Payment>(
      'SELECT * FROM payments WHERE order_id = $1 FOR UPDATE', [orderId],
    );
    if (!payment) throw new NotFoundException('Payment not found');
    return payment;
  }

  private async refund(client: PoolClient, payment: Payment, correlationId: string) {
    const amount = Number(payment.amount_kurus);
    const status = await this.provider.refund(payment.order_id, amount);
    await client.query('UPDATE payments SET status = $2 WHERE order_id = $1', [payment.order_id, status]);
    await enqueue(client, event('PaymentRefunded', payment.order_id, amount, correlationId));
    payment.status = status;
  }

  async apply(client: PoolClient, message: OrderEvent) {
    const { orderId, type, data, correlationId } = message;
    // A cancellation can arrive before creation. Preserve it as a durable marker.
    if (type !== 'RefundRequested') {
      await client.query(
        'INSERT INTO payments (order_id, amount_kurus) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [orderId, data.amountKurus],
      );
    }
    const payment = await this.lock(client, orderId);
    if (Number(payment.amount_kurus) !== data.amountKurus) throw new RejectedEvent('Order amount mismatch');
    if (type === 'OrderCreated') return;
    const action = type === 'OrderCancelled' ? 'cancel' : 'refund';
    if (action === 'cancel') {
      await client.query('UPDATE payments SET cancelled = true WHERE order_id = $1', [orderId]);
    }
    const decision = decidePayment(payment.status, action);
    if (decision === 'conflict') throw new RejectedEvent('Payment cannot be refunded');
    if (decision === 'refund') await this.refund(client, payment, correlationId);
  }

  async settle(orderId: string, outcome: Outcome, correlationId: string) {
    return this.db.transaction(async client => {
      const payment = await this.lock(client, orderId);
      const decision = decidePayment(payment.status, outcome);
      if (decision === 'conflict') throw new ConflictException('Conflicting payment outcome');
      if (decision !== 'ignore') {
        const amount = Number(payment.amount_kurus);
        const status = await this.provider.settle(orderId, amount, outcome);
        await client.query('UPDATE payments SET status = $2 WHERE order_id = $1', [orderId, status]);
        payment.status = status;
        const type = status === 'SUCCEEDED' ? 'PaymentSucceeded' : 'PaymentFailed';
        await enqueue(client, event(type, orderId, amount, correlationId));
        if (status === 'SUCCEEDED' && payment.cancelled) await this.refund(client, payment, correlationId);
      }
      return { orderId, status: payment.status };
    });
  }

  async status(orderId: string) {
    const { rows: [row] } = await this.db.pool.query<Payment>('SELECT * FROM payments WHERE order_id = $1', [orderId]);
    if (!row) throw new NotFoundException('Payment not found');
    return { orderId, status: row.status, cancelled: row.cancelled, amountKurus: Number(row.amount_kurus) };
  }
}
