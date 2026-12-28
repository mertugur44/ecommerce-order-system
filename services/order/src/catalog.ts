import { Injectable, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { z } from 'zod';
import { OrderInput, PricedItem } from './domain.js';

const published = z.object({
  id: z.string(),
  status: z.literal('published'),
  variants: z.array(z.object({ sku: z.string(), priceKurus: z.int().positive() })),
});

@Injectable()
export class Catalog {
  private readonly base = process.env.PRODUCT_URL || 'http://127.0.0.1:3000';

  private async product(id: string, correlationId: string, signal: AbortSignal) {
    try {
      const response = await fetch(`${this.base}/products/${id}`, {
        headers: { 'x-correlation-id': correlationId }, signal, redirect: 'error',
      });
      if (!response.ok) {
        await response.body?.cancel();
        if (response.status === 404) throw new UnprocessableEntityException('Product unavailable');
        throw new ServiceUnavailableException('Catalog unavailable');
      }
      const product = published.parse(await response.json());
      if (product.id !== id) throw new ServiceUnavailableException('Unexpected catalog response');
      return product.variants;
    } catch (error) {
      if (error instanceof UnprocessableEntityException) throw error;
      throw new ServiceUnavailableException('Catalog unavailable or invalid');
    }
  }

  async price(items: OrderInput['items'], correlationId: string): Promise<PricedItem[]> {
    const signal = AbortSignal.timeout(2000);
    const products = new Map<string, ReturnType<Catalog['product']>>();
    for (const { productId } of items) {
      if (!products.has(productId)) products.set(productId, this.product(productId, correlationId, signal));
    }
    return Promise.all(items.map(async item => {
      const variants = await products.get(item.productId);
      const variant = variants?.find(v => v.sku === item.sku);
      if (!variant) throw new UnprocessableEntityException('Unknown SKU for product');
      return { ...item, priceKurus: variant.priceKurus };
    }));
  }
}
