import 'reflect-metadata';
import { Body, Controller, Get, Headers, Module, Param, Patch, Post, Res, UseGuards } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { Response } from 'express';
import { z } from 'zod';
import { orderTopic, paymentEvent, paymentTopic } from '../../shared/events.js';
import { KafkaWorker } from '../../shared/kafka.js';
import { Lifecycle } from './lifecycle.js';
import { AdminGuard, trackRequests } from '../../shared/http.js';
import { skuSchema, validate } from '../../shared/validation.js';
import { Catalog } from './catalog.js';
import { Database } from './database.js';
import { adjustmentSchema, keySchema, orderSchema } from './domain.js';
import { Orders } from './orders.js';

@Controller()
class OrderController {
  constructor(private readonly orders: Orders, private readonly db: Database) {}

  @Get('health')
  async health() {
    await this.db.pool.query('SELECT 1');
    return { status: 'ok' };
  }

  @Post('orders')
  create(@Body() body: unknown, @Headers('idempotency-key') key: unknown, @Res({ passthrough: true }) res: Response) {
    return this.orders.create(validate(orderSchema, body), validate(keySchema, key), String(res.getHeader('x-correlation-id')));
  }
}

@Controller('admin/stock')
@UseGuards(AdminGuard)
class StockController {
  constructor(private readonly orders: Orders) {}

  @Get(':sku')
  stock(@Param('sku') sku: string) {
    return this.orders.stock(validate(skuSchema, sku));
  }

  @Patch(':sku')
  adjust(@Param('sku') sku: string, @Body() body: unknown) {
    return this.orders.adjust(validate(skuSchema, sku), validate(adjustmentSchema, body).delta);
  }
}

@Controller('admin/orders')
@UseGuards(AdminGuard)
class OrderAdmin {
  constructor(private readonly lifecycle: Lifecycle) {}

  @Get(':id')
  status(@Param('id') id: string) {
    return this.lifecycle.status(validate(z.uuidv4(), id));
  }

  @Post(':id/refund')
  async refund(@Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    await this.lifecycle.refund(validate(z.uuidv4(), id), String(res.getHeader('x-correlation-id')));
    return { refundRequested: true };
  }
}

@Module({
  controllers: [OrderController, StockController, OrderAdmin],
  providers: [AdminGuard, Catalog, Database, Orders, Lifecycle],
})
class OrderModule {}

export async function createApp(withKafka = true) {
  const app = await NestFactory.create(OrderModule, { abortOnError: false });
  trackRequests(app, 'OrderHTTP');
  if (withKafka) {
    await app.init();
    const lifecycle = app.get(Lifecycle);
    const worker = new KafkaWorker(app.get(Database), 'orders', paymentTopic, orderTopic,
      paymentEvent, lifecycle.apply.bind(lifecycle));
    app.get(Database).worker = worker;
    worker.start(() => lifecycle.expire());
  }
  return app;
}
