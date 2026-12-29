import { randomUUID } from 'node:crypto';
import { z } from 'zod';

export const orderTopic = 'order.events';
export const paymentTopic = 'payment.events';
const orderTypes = ['OrderCreated', 'OrderCancelled', 'RefundRequested'] as const;
const paymentTypes = ['PaymentSucceeded', 'PaymentFailed', 'PaymentRefunded'] as const;
const envelope = {
  eventId: z.uuidv4(),
  version: z.literal(1),
  occurredAt: z.iso.datetime(),
  correlationId: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
  orderId: z.uuidv4(),
  data: z.strictObject({ amountKurus: z.int().positive() }),
};
export const orderEvent = z.strictObject({ ...envelope, type: z.enum(orderTypes) });
export const paymentEvent = z.strictObject({ ...envelope, type: z.enum(paymentTypes) });
export type OrderEvent = z.infer<typeof orderEvent>;
export type PaymentEvent = z.infer<typeof paymentEvent>;
export type Event = OrderEvent | PaymentEvent;

export class RejectedEvent extends Error {}

export function event(type: Event['type'], orderId: string, amountKurus: number, correlationId: string) {
  return {
    eventId: randomUUID(), type, version: 1 as const, occurredAt: new Date().toISOString(),
    correlationId, orderId, data: { amountKurus },
  };
}
