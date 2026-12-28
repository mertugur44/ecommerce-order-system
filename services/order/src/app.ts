import 'reflect-metadata';
import { Body, Controller, Get, Headers, Module, Param, Patch, Post, Res, UseGuards } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { Response } from 'express';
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

@Module({
  controllers: [OrderController, StockController],
  providers: [AdminGuard, Catalog, Database, Orders],
})
class OrderModule {}

export async function createApp() {
  const app = await NestFactory.create(OrderModule, { abortOnError: false });
  trackRequests(app, 'OrderHTTP');
  return app;
}
