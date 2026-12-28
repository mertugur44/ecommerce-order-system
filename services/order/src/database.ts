import { Injectable, Logger } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { initialStatus, transitions } from './domain.js';

// Only fixed domain constants enter this DDL. Request values always use parameters.
const permitted = transitions.map(([from, to]) => `('${from}', '${to}')`).join(', ');

@Injectable()
export class Database {
  readonly pool = new Pool({
    password: process.env.POSTGRES_PASSWORD,
    connectionTimeoutMillis: 5000,
    statement_timeout: 5000,
  });

  async onModuleInit() {
    this.pool.on('error', () => Logger.error('Idle database connection failed', 'PostgreSQL'));
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS stock (
        sku text PRIMARY KEY,
        available integer NOT NULL CHECK (available >= 0)
      );
      CREATE TABLE IF NOT EXISTS orders (
        id uuid PRIMARY KEY,
        idempotency_key text NOT NULL UNIQUE,
        request_hash text NOT NULL,
        email text NOT NULL,
        correlation_id text NOT NULL,
        status text NOT NULL CHECK (status IN ('ODEME_BEKLIYOR','ONAYLANDI','IPTAL','IADE_EDILDI')),
        total_kurus bigint NOT NULL CHECK (total_kurus BETWEEN 1 AND 9007199254740991),
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS order_items (
        order_id uuid REFERENCES orders(id),
        sku text REFERENCES stock(sku),
        product_id text NOT NULL,
        quantity integer NOT NULL CHECK (quantity > 0),
        price_kurus bigint NOT NULL CHECK (price_kurus BETWEEN 1 AND 9007199254740991),
        PRIMARY KEY (order_id, sku)
      );
      CREATE OR REPLACE FUNCTION check_order_status() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF TG_OP = 'INSERT' THEN
          IF NEW.status = '${initialStatus}' THEN RETURN NEW; END IF;
        ELSIF (OLD.status, NEW.status) IN (${permitted}) THEN
          RETURN NEW;
        END IF;
        RAISE EXCEPTION 'Invalid order status transition' USING ERRCODE = '23514';
      END;
      $$;
      CREATE OR REPLACE TRIGGER order_status_guard BEFORE INSERT OR UPDATE OF status ON orders
        FOR EACH ROW EXECUTE FUNCTION check_order_status();
      CREATE OR REPLACE FUNCTION reject_item_change() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'Order items are immutable' USING ERRCODE = '23514';
      END;
      $$;
      CREATE OR REPLACE TRIGGER order_item_guard BEFORE UPDATE OR DELETE ON order_items
        FOR EACH ROW EXECUTE FUNCTION reject_item_change();
    `);
  }

  async onModuleDestroy() {
    await this.pool.end();
  }

  async transaction<T>(action: (client: PoolClient) => Promise<T>) {
    const client = await this.pool.connect();
    let discard = false;
    try {
      await client.query('BEGIN');
      const result = await action(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => { discard = true; });
      throw error;
    } finally {
      client.release(discard);
    }
  }
}
