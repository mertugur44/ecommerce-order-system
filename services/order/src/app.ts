import 'reflect-metadata';
import { Body, Controller, Get, Headers, HttpCode, Module, Param, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { Response } from 'express';
import { z } from 'zod';
import { orderTopic, paymentEvent, paymentTopic } from '../../shared/events.js';
import { KafkaWorker } from '../../shared/kafka.js';
import { Lifecycle } from './lifecycle.js';
import { AdminGuard, trackRequests } from '../../shared/http.js';
import { skuSchema, validate } from '../../shared/validation.js';
import { Catalog } from './catalog.js';
import {
  Customers, loginSchema, passwordChangeSchema, profileSchema, registerSchema, tokenSchema,
} from './customers.js';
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

  @Post('lookup')
  lookup(@Body() body: unknown) {
    const { skus } = validate(z.strictObject({ skus: z.array(skuSchema).min(1).max(100) }), body);
    return this.orders.availability(skus);
  }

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
  constructor(private readonly lifecycle: Lifecycle, private readonly orders: Orders) {}

  @Get()
  list(@Query('page') page = '1') {
    return this.orders.list(validate(z.coerce.number().int().min(1).max(100000), page));
  }

  @Get(':id/details')
  details(@Param('id') id: string) {
    return this.orders.detail(validate(z.uuidv4(), id));
  }

  @Post(':id/lookup')
  lookup(@Param('id') id: string, @Body() body: unknown) {
    const { email } = validate(z.strictObject({ email: z.email().max(254) }), body);
    return this.orders.detail(validate(z.uuidv4(), id), email);
  }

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

@Controller('admin/customers')
@UseGuards(AdminGuard)
class CustomerAdmin {
  constructor(private readonly customers: Customers, private readonly orders: Orders) {}

  @Post('register')
  register(@Body() body: unknown) {
    return this.customers.register(validate(registerSchema, body));
  }

  @Post('login')
  @HttpCode(200)
  login(@Body() body: unknown) {
    return this.customers.login(validate(loginSchema, body));
  }

  @Post('sessions/verify')
  @HttpCode(200)
  verify(@Body() body: unknown) {
    return this.customers.verifySession(validate(tokenSchema, body).token);
  }

  @Post('sessions/revoke')
  @HttpCode(204)
  revoke(@Body() body: unknown) {
    return this.customers.revokeSession(validate(tokenSchema, body).token);
  }

  @Patch(':id/profile')
  updateProfile(@Param('id') id: string, @Body() body: unknown) {
    return this.customers.updateProfile(validate(z.uuidv4(), id), validate(profileSchema, body));
  }

  @Post(':id/password')
  @HttpCode(204)
  changePassword(@Param('id') id: string, @Body() body: unknown) {
    return this.customers.changePassword(validate(z.uuidv4(), id), validate(passwordChangeSchema, body));
  }

  @Post(':id/orders')
  createOrder(
    @Param('id') id: string,
    @Body() body: unknown,
    @Headers('idempotency-key') key: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.orders.create(
      validate(orderSchema, body),
      validate(keySchema, key),
      String(res.getHeader('x-correlation-id')),
      validate(z.uuidv4(), id),
    );
  }

  @Get(':id/orders')
  listOrders(@Param('id') id: string, @Query('page') page = '1') {
    return this.orders.listByCustomer(
      validate(z.uuidv4(), id),
      validate(z.coerce.number().int().min(1).max(100000), page),
    );
  }

  @Get(':id/orders/:orderId')
  orderDetail(@Param('id') id: string, @Param('orderId') orderId: string) {
    return this.orders.detailForCustomer(validate(z.uuidv4(), id), validate(z.uuidv4(), orderId));
  }
}

@Module({
  controllers: [OrderController, StockController, OrderAdmin, CustomerAdmin],
  providers: [AdminGuard, Catalog, Customers, Database, Orders, Lifecycle],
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
