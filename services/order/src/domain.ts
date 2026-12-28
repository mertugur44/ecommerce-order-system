import { UnprocessableEntityException } from '@nestjs/common';
import { z } from 'zod';
import { skuSchema } from '../../shared/validation.js';

export const keySchema = z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/);
const itemSchema = z.strictObject({
  productId: z.string().regex(/^[a-f0-9]{24}$/i).toLowerCase(),
  sku: skuSchema,
  quantity: z.int().min(1).max(10000),
});

export const orderSchema = z.strictObject({
  email: z.email().max(254),
  items: z.array(itemSchema).min(1).max(50),
}).refine(({ items }) => new Set(items.map(item => item.sku)).size === items.length, {
  message: 'Each SKU must occur once',
}).transform(({ email, items }) => ({
  email,
  // A stable lock order also makes reordered requests equivalent.
  items: items.sort((a, b) => a.sku < b.sku ? -1 : a.sku > b.sku ? 1 : 0),
}));

export const adjustmentSchema = z.strictObject({
  delta: z.int().min(-2147483647).max(2147483647).refine(value => value !== 0),
});

export type OrderInput = z.infer<typeof orderSchema>;
export type PricedItem = OrderInput['items'][number] & { priceKurus: number };

export function totalKurus(items: PricedItem[]) {
  const total = items.reduce((sum, item) => sum + item.priceKurus * item.quantity, 0);
  if (!Number.isSafeInteger(total)) throw new UnprocessableEntityException('Order total exceeds safe integer range');
  return total;
}

export const initialStatus = 'ODEME_BEKLIYOR';
export const transitions = [
  [initialStatus, 'ONAYLANDI'],
  [initialStatus, 'IPTAL'],
  ['ONAYLANDI', 'IADE_EDILDI'],
] as const;
export type Status = typeof transitions[number][number];

export function canTransition(current: Status, next: Status) {
  return transitions.some(([from, to]) => current === from && next === to);
}
