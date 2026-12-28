import 'reflect-metadata';
import { Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { AdminController, AdminGuard, CatalogController } from './controllers.js';
import { Products } from './products.js';
import { Images } from './images.js';

@Module({
  controllers: [CatalogController, AdminController],
  providers: [Products, Images, AdminGuard],
})
export class ProductModule {}

export async function createApp() {
  const app = await NestFactory.create(ProductModule, { abortOnError: false });
  const logger = new Logger('ProductHTTP');
  app.use((req: Request, res: Response, next: NextFunction) => {
    const incoming = req.get('x-correlation-id');
    const correlationId = incoming && /^[a-zA-Z0-9_-]{1,64}$/.test(incoming) ? incoming : randomUUID();
    res.setHeader('x-correlation-id', correlationId);
    res.setHeader('Cache-Control', 'no-store');
    res.on('finish', () => logger.log({ correlationId, method: req.method, status: res.statusCode }));
    next();
  });
  return app;
}
