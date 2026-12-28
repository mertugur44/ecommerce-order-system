import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

export const skuSchema = z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{0,63}$/);

export function validate<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new BadRequestException(result.error.issues.map(issue =>
      `${issue.path.join('.')}: ${issue.message}`,
    ));
  }
  return result.data;
}
