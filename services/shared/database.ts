import { Logger } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { Event } from './events.js';

export class ServiceDatabase {
  readonly pool: Pool;
  worker?: { close(): Promise<void> };

  constructor(password: string | undefined, private readonly schema: string) {
    // Bind new connections to the same database even if another service starts in this process.
    this.pool = new Pool({
      host: process.env.PGHOST, port: Number(process.env.PGPORT || 5432),
      user: process.env.PGUSER, database: process.env.PGDATABASE, password,
      connectionTimeoutMillis: 5000, statement_timeout: 5000,
    });
    this.pool.on('error', () => Logger.error('Idle database connection failed', 'PostgreSQL'));
  }

  async onModuleInit() {
    await this.pool.query(`
      ${this.schema}
      CREATE TABLE IF NOT EXISTS outbox (
        sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        event_id uuid NOT NULL UNIQUE,
        payload jsonb NOT NULL,
        published_at timestamptz
      );
      CREATE INDEX IF NOT EXISTS outbox_pending ON outbox (sequence) WHERE published_at IS NULL;
      CREATE TABLE IF NOT EXISTS processed_events (
        event_id uuid PRIMARY KEY,
        processed_at timestamptz NOT NULL DEFAULT now()
      );
    `);
  }

  async onModuleDestroy() {
    await this.worker?.close();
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

  async process<T extends Event>(message: T, handle: (client: PoolClient, message: T) => Promise<void>) {
    await this.transaction(async client => {
      const result = await client.query(
        'INSERT INTO processed_events (event_id) VALUES ($1) ON CONFLICT DO NOTHING', [message.eventId],
      );
      if (result.rowCount) await handle(client, message);
    });
  }
}

export async function enqueue(client: PoolClient, message: Event) {
  await client.query('INSERT INTO outbox (event_id, payload) VALUES ($1, $2)', [message.eventId, message]);
}
