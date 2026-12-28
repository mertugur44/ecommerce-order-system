import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

const text = z.string().trim().min(1).max(100);
const variant = {
  sku: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{0,63}$/),
  priceKurus: z.int().positive(),
  color: text,
};
const product = {
  name: text,
  description: z.string().trim().min(1).max(2000),
  material: text,
};
const dimension = z.number().positive().max(10000);
const categories = z.discriminatedUnion('category', [
  z.strictObject({
    ...product,
    category: z.literal('clothing'),
    variants: z.array(z.strictObject({ ...variant, size: text })).min(1).max(100),
  }),
  z.strictObject({
    ...product,
    category: z.literal('footwear'),
    variants: z.array(z.strictObject({
      ...variant,
      shoeSize: z.number().min(15).max(55).multipleOf(0.5),
    })).min(1).max(100),
  }),
  z.strictObject({
    ...product,
    category: z.literal('home'),
    variants: z.array(z.strictObject({
      ...variant,
      dimensionsCm: z.strictObject({ width: dimension, height: dimension, depth: dimension }),
    })).min(1).max(100),
  }),
]);

export const productSchema = categories.refine(
  ({ variants }) => new Set(variants.map(v => v.sku)).size === variants.length,
  { message: 'Duplicate SKU', path: ['variants'] },
);
export type Product = z.infer<typeof productSchema>;
export const listSchema = z.strictObject({
  category: z.enum(['clothing', 'footwear', 'home']).optional(),
  q: text.optional(),
  page: z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.int().max(100000)).default(1),
  limit: z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.int().max(100)).default(20),
});
export const imageId = z.uuidv4();
export const orderSchema = z.strictObject({
  imageIds: z.array(imageId).max(10).refine(ids => new Set(ids).size === ids.length),
});

export function validate<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new BadRequestException(result.error.issues.map(issue =>
      `${issue.path.join('.')}: ${issue.message}`,
    ));
  }
  return result.data;
}
