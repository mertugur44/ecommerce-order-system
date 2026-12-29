import { HttpException, Injectable, ServiceUnavailableException, StreamableFile } from '@nestjs/common';
import { Readable } from 'node:stream';


const endpoints = {
  product: process.env.PRODUCT_URL || 'http://127.0.0.1:3000',
  order: process.env.ORDER_URL || 'http://127.0.0.1:3001',
  payment: process.env.PAYMENT_URL || 'http://127.0.0.1:3002',
};

export type Service = keyof typeof endpoints;
export type RequestOptions = { method?: string; body?: unknown; key?: string; passUnauthorized?: boolean };

@Injectable()
export class Services {
  async call<T>(service: Service, path: string, correlationId: string, options: RequestOptions = {}): Promise<T> {
    const headers = new Headers({ 'x-correlation-id': correlationId });
    if (path.startsWith('/admin/')) headers.set('authorization', 'Bearer ' + process.env.ADMIN_TOKEN);
    if (options.key) headers.set('idempotency-key', options.key);
    const file = options.body instanceof FormData;
    if (options.body !== undefined && !file) headers.set('content-type', 'application/json');
    try {
      const response = await fetch(endpoints[service] + path, {
        method: options.method ?? 'GET', headers, redirect: 'error',
        body: file ? options.body as FormData : JSON.stringify(options.body),
        signal: AbortSignal.timeout(file ? 10000 : 3500),
      });
      if (!response.ok) {
        await response.body?.cancel();
        if (response.status >= 500 || response.status === 403 || (response.status === 401 && !options.passUnauthorized)) {
          throw new ServiceUnavailableException();
        }
        throw new HttpException('Request rejected', response.status);
      }
      if (response.status === 204) return undefined as T;
      if (response.headers.get('content-type') === 'image/webp' && response.body) {
        return new StreamableFile(Readable.from(response.body), { type: 'image/webp' }) as T;
      }
      return await response.json() as T;
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException();
    }
  }
}
