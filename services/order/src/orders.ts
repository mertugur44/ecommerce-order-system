import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { PoolClient } from 'pg';
import { enqueue } from '../../shared/database.js';
import { event } from '../../shared/events.js';
import { Catalog } from './catalog.js';
import { Database } from './database.js';
import { initialStatus, OrderInput, PricedItem, Status, totalKurus } from './domain.js';

type StoredOrder = {
  id: string;
  status: Status;
  request_hash: string;
  cancellation_reason: string | null;
  total_kurus: string;
  created_at: Date;
};

function digest(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

@Injectable()
export class Orders {
  constructor(private readonly db: Database, private readonly catalog: Catalog) {}

  private async existing(key: string, hash: string, client?: PoolClient) {
    const connection = client ?? this.db.pool;
    const { rows: [order] } = await connection.query<StoredOrder>(
      'SELECT * FROM orders WHERE idempotency_key = $1', [key],
    );
    if (!order) return;
    if (order.request_hash !== hash) throw new ConflictException('Idempotency key reused with different input');
    return this.present(order, client);
  }

  private async present(order: StoredOrder, client?: PoolClient) {
    const connection = client ?? this.db.pool;
    const { rows } = await connection.query<PricedItem>(
      `SELECT product_id AS "productId", sku, quantity, price_kurus AS "priceKurus"
       FROM order_items WHERE order_id = $1 ORDER BY sku COLLATE "C"`, [order.id],
    );
    return {
      id: order.id, status: order.status, createdAt: order.created_at,
      cancellationReason: order.cancellation_reason,
      totalKurus: Number(order.total_kurus),
      items: rows.map(item => ({ ...item, priceKurus: Number(item.priceKurus) })),
    };
  }

  async create(input: OrderInput, key: string, correlationId: string, customerId?: string) {
    const keyHash = digest(key);
    const hash = digest(JSON.stringify(customerId ? { ...input, customerId } : input));
    const saved = await this.existing(keyHash, hash);
    if (saved) return saved;

    const items = await this.catalog.price(input.items, correlationId);
    const total = totalKurus(items);
    return this.db.transaction(async client => {
      const id = randomUUID();
      const { rows: [inserted] } = await client.query<{ created_at: Date }>(
        `INSERT INTO orders (id, idempotency_key, request_hash, email, customer_id, correlation_id, status, total_kurus)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (idempotency_key) DO NOTHING RETURNING created_at`,
        [id, keyHash, hash, input.email, customerId ?? null, correlationId, initialStatus, total],
      );
      if (!inserted) {
        // A separate statement sees the winner's committed rows under READ COMMITTED.
        const winner = await this.existing(keyHash, hash, client);
        if (!winner) throw new ConflictException('Order changed during retry');
        return winner;
      }
      for (const item of items) {
        const result = await client.query(
          'UPDATE stock SET available = available - $2 WHERE sku = $1 AND available >= $2',
          [item.sku, item.quantity],
        );
        if (!result.rowCount) throw new ConflictException(`Insufficient stock for ${item.sku}`);
        await client.query(
          `INSERT INTO order_items (order_id, sku, product_id, quantity, price_kurus)
           VALUES ($1, $2, $3, $4, $5)`,
          [id, item.sku, item.productId, item.quantity, item.priceKurus],
        );
      }
      await enqueue(client, event('OrderCreated', id, total, correlationId));
      return { id, status: initialStatus, cancellationReason: null, createdAt: inserted.created_at, totalKurus: total, items };
    });
  }

  async availability(skus: string[]) {
    const { rows } = await this.db.pool.query(
      'SELECT sku, available FROM stock WHERE sku = ANY($1::text[])', [skus],
    );
    const available = new Map(rows.map(row => [row.sku, Number(row.available)]));
    return skus.map(sku => ({ sku, available: available.get(sku) ?? 0 }));
  }

  async list(page: number) {
    const limit = 20;
    const { rows } = await this.db.pool.query(
      `SELECT id, status, email, total_kurus AS "totalKurus", created_at AS "createdAt",
              refund_requested AS "refundRequested", cancellation_reason AS "cancellationReason"
       FROM orders ORDER BY created_at DESC, id DESC LIMIT $1 OFFSET $2`, [limit, (page - 1) * limit],
    );
    return { page, limit, items: rows.map(row => ({ ...row, totalKurus: Number(row.totalKurus) })) };
  }

  async listByCustomer(customerId: string, page: number) {
    const limit = 20;
    const { rows } = await this.db.pool.query(
      `SELECT id, status, email, total_kurus AS "totalKurus", created_at AS "createdAt",
              refund_requested AS "refundRequested", cancellation_reason AS "cancellationReason"
       FROM orders WHERE customer_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2 OFFSET $3`,
      [customerId, limit, (page - 1) * limit],
    );
    return { page, limit, items: rows.map(row => ({ ...row, totalKurus: Number(row.totalKurus) })) };
  }

  async detailForCustomer(customerId: string, orderId: string) {
    const { rows: [order] } = await this.db.pool.query<StoredOrder & { email: string; refund_requested: boolean }>(
      'SELECT * FROM orders WHERE id = $1 AND customer_id = $2',
      [orderId, customerId],
    );
    if (!order) throw new NotFoundException('Order not found');
    const result = await this.present(order);
    return { ...result, email: order.email, refundRequested: order.refund_requested };
  }

  async detail(id: string, email?: string) {
    const { rows: [order] } = await this.db.pool.query<StoredOrder & { email: string; refund_requested: boolean }>(
      'SELECT * FROM orders WHERE id = $1 AND ($2::text IS NULL OR email = $2)', [id, email ?? null],
    );
    if (!order) throw new NotFoundException('Order not found');
    const result = await this.present(order);
    return { ...result, refundRequested: order.refund_requested, ...(email ? {} : { email: order.email }) };
  }

  async stock(sku: string) {
    const { rows: [row] } = await this.db.pool.query('SELECT sku, available FROM stock WHERE sku = $1', [sku]);
    if (!row) throw new NotFoundException('Unknown stock record');
    return { sku: row.sku, available: Number(row.available) };
  }

  async adjust(sku: string, delta: number) {
    const sql = delta > 0
      ? `INSERT INTO stock (sku, available) VALUES ($1, $2)
         ON CONFLICT (sku) DO UPDATE SET available = stock.available + EXCLUDED.available
         WHERE stock.available <= 2147483647 - EXCLUDED.available RETURNING sku, available`
      : `UPDATE stock SET available = available + $2
         WHERE sku = $1 AND available >= -$2::bigint RETURNING sku, available`;
    const { rows: [row] } = await this.db.pool.query(sql, [sku, delta]);
    if (!row) throw new ConflictException('Adjustment outside stock limits');
    return { sku: row.sku, available: Number(row.available) };
  }
}
