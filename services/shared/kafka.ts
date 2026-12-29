import { Logger, NotFoundException } from '@nestjs/common';
import { Consumer, Message, Producer, stringDeserializers, stringSerializers } from '@platformatic/kafka';
import { setTimeout as delay } from 'node:timers/promises';
import { PoolClient } from 'pg';
import { z } from 'zod';
import { ServiceDatabase } from './database.js';
import { Event, RejectedEvent } from './events.js';

type Handler<T extends Event> = (client: PoolClient, message: T) => Promise<void>;

export class KafkaWorker<T extends Event> {
  private readonly logger: Logger;
  private readonly options;
  private readonly producer;
  private consumer?: Consumer<string, string, string, string>;
  private stopping = false;
  private jobs: Promise<void>[] = [];

  constructor(
    private readonly db: ServiceDatabase,
    private readonly groupId: string,
    private readonly incoming: string,
    private readonly outgoing: string,
    private readonly schema: z.ZodType<T>,
    private readonly handle: Handler<T>,
  ) {
    this.logger = new Logger(groupId);
    this.options = {
      bootstrapBrokers: (process.env.KAFKA_BROKERS || 'localhost:9092').split(','),
      clientId: groupId, timeout: 5000, retries: 2, retryDelay: 300,
    };
    this.producer = new Producer({
      ...this.options, serializers: stringSerializers, acks: -1, sendTimeout: 5000,
    });
    this.producer.on('error', error => this.logger.error(error.message));
  }

  start(expire?: () => Promise<void>) {
    this.jobs.push(this.consume(), this.poll(() => this.publish(), 250));
    if (expire) this.jobs.push(this.poll(expire, 1000));
  }

  async close() {
    this.stopping = true;
    await this.consumer?.close(true);
    await Promise.all(this.jobs);
    await this.producer.close(true);
  }

  private async poll(work: () => Promise<void>, interval: number) {
    while (!this.stopping) {
      try {
        await work();
      } catch (error) {
        this.logger.error(error);
        await delay(1000);
      }
      if (!this.stopping) await delay(interval);
    }
  }

  private async publish() {
    // The oldest unsent row stays locked until acknowledgement. A crash may replay it.
    for (let i = 0; i < 50 && !this.stopping; i++) {
      const sent = await this.db.transaction(async client => {
        const { rows: [row] } = await client.query<{ payload: Event }>(
          'SELECT payload FROM outbox WHERE published_at IS NULL ORDER BY sequence LIMIT 1 FOR UPDATE',
        );
        if (!row) return false;
        const message = row.payload;
        await this.send(this.outgoing, message.orderId, JSON.stringify(message));
        await client.query('UPDATE outbox SET published_at = now() WHERE event_id = $1', [message.eventId]);
        this.logger.log({ eventId: message.eventId, correlationId: message.correlationId, type: message.type });
        return true;
      });
      if (!sent) break;
    }
  }

  private async send(topic: string, key: string, value: string) {
    const result = await this.producer.send({ messages: [{ topic, key, value }] });
    if (result.unwritableNodes?.length) throw new Error('Kafka write not acknowledged');
  }

  private async consume() {
    while (!this.stopping) {
      const consumer = new Consumer({
        ...this.options, groupId: this.groupId, deserializers: stringDeserializers,
        sessionTimeout: 12000, heartbeatInterval: 2000,
      });
      this.consumer = consumer;
      consumer.on('error', error => this.logger.error(error.message));
      try {
        const stream = await consumer.consume({
          topics: [this.incoming], mode: 'committed', fallbackMode: 'earliest',
          autocommit: false, maxWaitTime: 250, keepPositionsOnRebalance: false,
        });
        for await (const message of stream) {
          if (this.stopping) break;
          await this.deliver(message);
          await message.commit();
        }
      } catch (error) {
        if (!this.stopping) this.logger.error(error instanceof Error ? error.message : 'Consumer failed');
      } finally {
        if (!this.stopping) await consumer.close(true).catch(error => this.logger.error(error));
      }
      if (!this.stopping) await delay(1000);
    }
  }

  private async deliver(message: Message<string, string, string, string>) {
    const { topic, partition, offset, key, value } = message;
    const source = { topic, partition, offset: String(offset) };
    let reason: string;
    try {
      const parsed = this.schema.parse(JSON.parse(value));
      if (parsed.orderId !== key) throw new RejectedEvent('Invalid order key');
      for (let attempt = 1; ; attempt++) {
        try {
          await this.db.process(parsed, this.handle);
          this.logger.log({ ...source, correlationId: parsed.correlationId, eventId: parsed.eventId, type: parsed.type });
          return;
        } catch (error) {
          if (error instanceof RejectedEvent || error instanceof NotFoundException) throw error;
          this.logger.warn({ ...source, attempt, correlationId: parsed.correlationId, eventId: parsed.eventId });
          // Reconnect from the committed offset before processing any later message.
          if (attempt === 3) throw new Error('Event processing failed, retrying from committed offset', { cause: error });
          await delay(100 * attempt);
        }
      }
    } catch (error) {
      if (error instanceof SyntaxError || error instanceof z.ZodError) reason = 'Invalid event payload';
      else if (error instanceof RejectedEvent || error instanceof NotFoundException) reason = error.message;
      else throw error;
    }
    // Failure to publish here must prevent committing the source offset.
    await this.send(topic + '.dlq', key || String(offset), JSON.stringify({ ...source, reason, value }));
    this.logger.error({ ...source, reason, deadLetter: true });
  }
}
