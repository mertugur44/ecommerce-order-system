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
    const { rows } = await connection.query<PricedItem>(
      `SELECT product_id AS "productId", sku, quantity, price_kurus AS "priceKurus"
       FROM order_items WHERE order_id = $1 ORDER BY sku COLLATE "C"`, [order.id],
    );
    return {
      id: order.id, status: order.status, createdAt: order.created_at,
      totalKurus: Number(order.total_kurus),
      items: rows.map(item => ({ ...item, priceKurus: Number(item.priceKurus) })),
    };
  }

  async create(input: OrderInput, key: string, correlationId: string) {
    const keyHash = digest(key);
    const hash = digest(JSON.stringify(input));
    const saved = await this.existing(keyHash, hash);
    if (saved) return saved;

    const items = await this.catalog.price(input.items, correlationId);
    const total = totalKurus(items);
    return this.db.transaction(async client => {
      const id = randomUUID();
      const { rows: [inserted] } = await client.query<{ created_at: Date }>(
        `INSERT INTO orders (id, idempotency_key, request_hash, email, correlation_id, status, total_kurus)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (idempotency_key) DO NOTHING RETURNING created_at`,
        [id, keyHash, hash, input.email, correlationId, initialStatus, total],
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
      return { id, status: initialStatus, createdAt: inserted.created_at, totalKurus: total, items };
    });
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
