import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PoolClient } from 'pg';
import { enqueue } from '../../shared/database.js';
import { event, PaymentEvent, RejectedEvent } from '../../shared/events.js';
import { Database } from './database.js';
import { initialStatus, Status } from './domain.js';

type Order = {
  id: string;
  status: Status;
  total_kurus: string;
  correlation_id: string;
  refund_requested: boolean;
  expired: boolean;
};

@Injectable()
export class Lifecycle {
  constructor(private readonly db: Database) {}

  private async lock(client: PoolClient, id: string) {
    // Evaluate the deadline after the lock wait, even if the holder made no update.
    const { rows: [order] } = await client.query<Order>(
      `WITH locked AS MATERIALIZED (SELECT * FROM orders WHERE id = $1 FOR UPDATE)
       SELECT *, created_at + interval '15 minutes' <= clock_timestamp() AS expired FROM locked`, [id],
    );
    if (!order) throw new NotFoundException('Order not found');
    return order;
  }

  private async release(client: PoolClient, order: Order, result: 'PAYMENT_FAILED' | 'PAYMENT_EXPIRED' | 'IADE_EDILDI') {
    const status = result === 'IADE_EDILDI' ? result : 'IPTAL';
    await client.query(
      'UPDATE orders SET status = $2, cancellation_reason = $3 WHERE id = $1',
      [order.id, status, status === 'IPTAL' ? result : null],
    );
    const { rows } = await client.query<{ sku: string; quantity: number }>(
      'SELECT sku, quantity FROM order_items WHERE order_id = $1 ORDER BY sku COLLATE "C"', [order.id],
    );
    for (const item of rows) {
      await client.query('UPDATE stock SET available = available + $2 WHERE sku = $1', [item.sku, item.quantity]);
    }
    if (status === 'IPTAL') {
      await enqueue(client, event('OrderCancelled', order.id, Number(order.total_kurus), order.correlation_id));
    }
    order.status = status;
  }

  async expire() {
    const { rows } = await this.db.pool.query<{ id: string }>(
      `SELECT id FROM orders WHERE status = 'ODEME_BEKLIYOR'
       AND created_at <= now() - interval '15 minutes' ORDER BY created_at LIMIT 50`,
    );
    for (const { id } of rows) {
      await this.db.transaction(async client => {
        const order = await this.lock(client, id);
        if (order.status === initialStatus && order.expired) await this.release(client, order, 'PAYMENT_EXPIRED');
      });
    }
  }

  private async requestRefund(client: PoolClient, order: Order, correlationId: string) {
    if (order.refund_requested) return;
    await client.query('UPDATE orders SET refund_requested = true WHERE id = $1', [order.id]);
    await enqueue(client, event('RefundRequested', order.id, Number(order.total_kurus), correlationId));
  }

  async refund(id: string, correlationId: string) {
    await this.db.transaction(async client => {
      const order = await this.lock(client, id);
      if (order.status !== 'ONAYLANDI') throw new ConflictException('Only confirmed orders can be refunded');
      await this.requestRefund(client, order, correlationId);
    });
  }

  async apply(client: PoolClient, message: PaymentEvent) {
    const order = await this.lock(client, message.orderId);
    if (Number(order.total_kurus) !== message.data.amountKurus) throw new RejectedEvent('Payment amount mismatch');
    if (order.status === initialStatus && order.expired) await this.release(client, order, 'PAYMENT_EXPIRED');

    switch (message.type) {
      case 'PaymentSucceeded':
        if (order.status === initialStatus) {
          await client.query("UPDATE orders SET status = 'ONAYLANDI' WHERE id = $1", [order.id]);
        } else if (order.status === 'IPTAL') {
          await this.requestRefund(client, order, message.correlationId);
        }
        break;
      case 'PaymentFailed':
        if (order.status === initialStatus) await this.release(client, order, 'PAYMENT_FAILED');
        break;
      case 'PaymentRefunded':
        if (order.status === 'ONAYLANDI' && order.refund_requested) {
          await this.release(client, order, 'IADE_EDILDI');
        } else if (order.status === initialStatus || order.status === 'ONAYLANDI') {
          throw new RejectedEvent('Unexpected refund');
        }
        break;
    }
  }

  async status(id: string) {
    const { rows: [row] } = await this.db.pool.query(
      `SELECT id, status, refund_requested AS "refundRequested", cancellation_reason AS "cancellationReason"
       FROM orders WHERE id = $1`, [id],
    );
    if (!row) throw new NotFoundException('Order not found');
    return row;
  }
}
