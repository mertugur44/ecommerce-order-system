import { Injectable } from '@nestjs/common';
import { ServiceDatabase } from '../../shared/database.js';
import { initialStatus, transitions } from './domain.js';

// Only fixed domain constants enter this DDL. Request values always use parameters.
const permitted = transitions.map(([from, to]) => `('${from}', '${to}')`).join(', ');

@Injectable()
export class Database extends ServiceDatabase {
  constructor() {
    super(process.env.POSTGRES_PASSWORD, `
      CREATE TABLE IF NOT EXISTS stock (
        sku text PRIMARY KEY,
        available bigint NOT NULL CHECK (available >= 0)
      );
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema()
                   AND table_name = 'stock' AND column_name = 'available' AND data_type = 'integer') THEN
          ALTER TABLE stock ALTER COLUMN available TYPE bigint;
        END IF;
      END;
      $$;
      CREATE TABLE IF NOT EXISTS customers (
        id uuid PRIMARY KEY,
        email text NOT NULL UNIQUE,
        password_hash text NOT NULL,
        first_name text NOT NULL,
        last_name text NOT NULL,
        phone text NOT NULL DEFAULT '',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS customer_sessions (
        token_hash text PRIMARY KEY,
        customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
        expires_at timestamptz NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS customer_sessions_customer ON customer_sessions (customer_id);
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
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS refund_requested boolean NOT NULL DEFAULT false;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS cancellation_reason text
        CHECK (cancellation_reason IS NULL OR
               (status = 'IPTAL' AND cancellation_reason IN ('PAYMENT_FAILED', 'PAYMENT_EXPIRED')));
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_id uuid REFERENCES customers(id);
      CREATE INDEX IF NOT EXISTS pending_orders ON orders (created_at) WHERE status = 'ODEME_BEKLIYOR';
      CREATE INDEX IF NOT EXISTS orders_customer ON orders (customer_id, created_at DESC, id DESC) WHERE customer_id IS NOT NULL;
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
}
