import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

export const skuSchema = z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{0,63}$/);

export const strongPasswordSchema = z.string()
  .min(12)
  .max(128)
  .refine(
    value => value.trim().length > 0
      && /\p{Lu}/u.test(value)
      && /\p{Ll}/u.test(value)
      && /[0-9]/.test(value)
      && /[^0-9\p{L}\s]/u.test(value),
    { message: 'Password must be at least 12 characters with uppercase, lowercase, number, and special character' },
  );

export function validate<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new BadRequestException(result.error.issues.map(issue =>
      `${issue.path.join('.')}: ${issue.message}`,
    ));
  }
  return result.data;
}
