import 'reflect-metadata';
import { Body, Controller, Get, Module, Param, Post, Res, UseGuards } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { Response } from 'express';
import { z } from 'zod';
import { orderEvent, orderTopic, paymentTopic } from '../../shared/events.js';
import { AdminGuard, trackRequests } from '../../shared/http.js';
import { KafkaWorker } from '../../shared/kafka.js';
import { validate } from '../../shared/validation.js';
import { PaymentDatabase } from './database.js';
import { Payments } from './payments.js';
import { FakePaymentProvider } from './provider.js';

@Controller()
class Health {
  constructor(private readonly db: PaymentDatabase) {}

  @Get('health')
  async health() {
    await this.db.pool.query('SELECT 1');
    return { status: 'ok' };
  }
}

@Controller('admin/payments')
@UseGuards(AdminGuard)
class PaymentController {
  constructor(private readonly payments: Payments) {}

  @Get(':id')
  status(@Param('id') id: string) {
    return this.payments.status(validate(z.uuidv4(), id));
  }

  @Post(':id/settle')
  settle(@Param('id') id: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const { outcome } = validate(z.strictObject({ outcome: z.enum(['success', 'failure']) }), body);
    return this.payments.settle(validate(z.uuidv4(), id), outcome, String(res.getHeader('x-correlation-id')));
  }
}

@Module({
  controllers: [Health, PaymentController],
  providers: [AdminGuard, PaymentDatabase, Payments, { provide: 'PaymentProvider', useClass: FakePaymentProvider }],
})
class PaymentModule {}

export async function createApp() {
  const app = await NestFactory.create(PaymentModule, { abortOnError: false });
  trackRequests(app, 'PaymentHTTP');
  await app.init();
  const db = app.get(PaymentDatabase);
  const payments = app.get(Payments);
  const worker = new KafkaWorker(db, 'payments', orderTopic, paymentTopic, orderEvent, payments.apply.bind(payments));
  db.worker = worker;
  worker.start();
  return app;
}
