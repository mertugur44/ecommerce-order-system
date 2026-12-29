import 'reflect-metadata';
import {
  BadRequestException, Body, Controller, Delete, Get, Headers, HttpCode, HttpException, Module,
  Param, Patch, Post, Put, Query, Req, Res, UnauthorizedException, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { FileInterceptor, NestExpressApplication } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { resolve } from 'node:path';
import { z } from 'zod';
import { trackRequests } from '../../shared/http.js';
import { skuSchema, strongPasswordSchema, validate } from '../../shared/validation.js';
import {
  AdminSession, CustomerProfile, CustomerRequest, CustomerSession, CustomerSessions, RateLimiter,
  SameOrigin, Sessions,
} from './access.js';
import { Services } from './services.js';

const id = (input: string) => validate(z.uuidv4(), input);
const productId = (input: string) => validate(z.string().regex(/^[a-f0-9]{24}$/i), input);
const correlation = (res: Response) => String(res.getHeader('x-correlation-id'));
const email = z.email().max(254);
const trimmedName = z.string().trim().min(1).max(80);
const phone = z.string().trim().max(32).regex(/^[0-9+\-\s()]*$/);
const listing = z.strictObject({
  page: z.string().regex(/^\d+$/).optional(), limit: z.string().regex(/^\d+$/).optional(),
  q: z.string().optional(), category: z.string().optional(),
});
const query = (input: unknown) => new URLSearchParams(validate(listing, input)).toString();
type Product = { variants: { sku: string }[] };
type Stock = { sku: string; available: number };
type AuthPayload = { customer: CustomerProfile; token: string; expiresAt: string };

@Controller('api')
class Store {
  constructor(
    private readonly services: Services,
    private readonly customers: CustomerSessions,
  ) {}

  @Get('products')
  list(@Query() params: unknown, @Res({ passthrough: true }) res: Response) {
    return this.services.call('product', '/products?' + query(params), correlation(res));
  }

  @Get('products/:id')
  async detail(@Param('id') value: string, @Res({ passthrough: true }) res: Response) {
    const trace = correlation(res);
    const product = await this.services.call<Product>('product', '/products/' + productId(value), trace);
    const stock = await this.services.call<Stock[]>('order', '/admin/stock/lookup', trace, {
      method: 'POST', body: { skus: product.variants.map(v => v.sku) },
    }).catch(() => []);
    const quantities = new Map(stock.map(s => [s.sku, s.available]));
    return { ...product, variants: product.variants.map(v => ({ ...v, available: quantities.get(v.sku) ?? null })) };
  }

  @Get(['products/:id/images/:image', 'products/:id/images/:image/thumbnail'])
  image(@Param() params: { id: string; image: string }, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const path = '/products/' + productId(params.id) + '/images/' + id(params.image);
    return this.services.call('product', path + (req.path.endsWith('/thumbnail') ? '/thumbnail' : ''), correlation(res));
  }

  @Post('orders')
  async order(
    @Body() body: unknown,
    @Headers('idempotency-key') key: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!key) throw new BadRequestException();
    const trace = correlation(res);
    if (this.customers.hasCookie(req)) {
      const auth = await this.customers.verify(req, res, trace);
      if (!auth) throw new UnauthorizedException();
      return this.services.call('order', `/admin/customers/${auth.customer.id}/orders`, trace, {
        method: 'POST', body, key,
      });
    }
    return this.services.call('order', '/orders', trace, { method: 'POST', body, key });
  }

  private async lookup(orderId: string, address: string, trace: string) {
    return this.services.call<{ status: string }>('order', '/admin/orders/' + id(orderId) + '/lookup', trace,
      { method: 'POST', body: { email: address } });
  }

  @Post('orders/track')
  @HttpCode(200)
  async track(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const input = validate(z.strictObject({ orderId: z.uuidv4(), email }), body);
    const trace = correlation(res);
    const order = await this.lookup(input.orderId, input.email, trace);
    return { ...order, payment: await payment(this.services, input.orderId, trace) };
  }

  @Post('orders/:id/settle')
  async settle(@Param('id') value: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const { email: address, outcome } = validate(z.strictObject({ email, outcome: z.enum(['success', 'failure']) }), body);
    const trace = correlation(res);
    await this.lookup(value, address, trace);
    return this.services.call('payment', '/admin/payments/' + id(value) + '/settle', trace, {
      method: 'POST', body: { outcome },
    });
  }
}

@Controller('api/auth')
class Auth {
  constructor(
    private readonly services: Services,
    private readonly customers: CustomerSessions,
    private readonly limiter: RateLimiter,
  ) {}

  @Get('session')
  async session(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const auth = await this.customers.verify(req, res, correlation(res));
    return { customer: auth?.customer ?? null };
  }

  @Post('register')
  async register(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.limiter.consume('customer-register', req, 10, 60_000);
    const input = validate(z.strictObject({
      email,
      password: strongPasswordSchema,
      firstName: trimmedName,
      lastName: trimmedName,
      phone: phone.optional().default(''),
    }), body);
    const trace = correlation(res);
    await this.customers.revokeTokenOnly(req, trace).catch(() => undefined);
    const result = await this.services.call<AuthPayload>('order', '/admin/customers/register', trace, {
      method: 'POST', body: input,
    });
    this.customers.setCookie(req, res, result.token);
    return { customer: result.customer };
  }

  @Post('login')
  @HttpCode(200)
  async login(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.limiter.consume('customer-login', req, 10, 60_000);
    const input = validate(z.strictObject({
      email,
      password: z.string().min(1).max(128),
    }), body);
    const trace = correlation(res);
    const result = await this.services.call<AuthPayload>('order', '/admin/customers/login', trace, {
      method: 'POST', body: input, passUnauthorized: true,
    });
    await this.customers.revokeTokenOnly(req, trace).catch(() => undefined);
    this.customers.setCookie(req, res, result.token);
    return { customer: result.customer };
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.customers.revoke(req, res, correlation(res));
  }
}

@Controller('api/account')
@UseGuards(CustomerSession)
class Account {
  constructor(
    private readonly services: Services,
    private readonly limiter: RateLimiter,
  ) {}

  @Get('me')
  me(@Req() req: CustomerRequest) {
    return { customer: req.customerAuth!.customer };
  }

  @Patch('me')
  async updateProfile(@Body() body: unknown, @Req() req: CustomerRequest, @Res({ passthrough: true }) res: Response) {
    const input = validate(z.strictObject({
      firstName: trimmedName,
      lastName: trimmedName,
      phone,
    }), body);
    const customer = await this.services.call<CustomerProfile>(
      'order',
      `/admin/customers/${req.customerAuth!.customer.id}/profile`,
      correlation(res),
      { method: 'PATCH', body: input },
    );
    return { customer };
  }

  @Post('password')
  @HttpCode(204)
  async changePassword(@Body() body: unknown, @Req() req: CustomerRequest, @Res({ passthrough: true }) res: Response) {
    this.limiter.consume('customer-password', req, 10, 60_000);
    const input = validate(z.strictObject({
      currentPassword: z.string().min(1).max(128),
      newPassword: strongPasswordSchema,
    }), body);
    await this.services.call<void>(
      'order',
      `/admin/customers/${req.customerAuth!.customer.id}/password`,
      correlation(res),
      { method: 'POST', body: { ...input, keepToken: req.customerAuth!.token }, passUnauthorized: true },
    );
  }

  @Get('orders')
  orders(@Query() params: unknown, @Req() req: CustomerRequest, @Res({ passthrough: true }) res: Response) {
    return this.services.call(
      'order',
      `/admin/customers/${req.customerAuth!.customer.id}/orders?` + query(params),
      correlation(res),
    );
  }

  @Get('orders/:id')
  async orderDetail(@Param('id') value: string, @Req() req: CustomerRequest, @Res({ passthrough: true }) res: Response) {
    const trace = correlation(res);
    const orderId = id(value);
    const order = await this.services.call<object>(
      'order',
      `/admin/customers/${req.customerAuth!.customer.id}/orders/${orderId}`,
      trace,
    );
    return { ...order, payment: await payment(this.services, orderId, trace) };
  }
}

async function payment(services: Services, orderId: string, trace: string) {
  try {
    return await services.call('payment', '/admin/payments/' + orderId, trace);
  } catch (error) {
    if (error instanceof HttpException && error.getStatus() === 404) return null;
    if (error instanceof HttpException && error.getStatus() === 503) return undefined;
    throw error;
  }
}

@Controller('api/admin')
class Login {
  constructor(private readonly sessions: Sessions) {}

  @Post('login')
  @HttpCode(204)
  login(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { password } = validate(z.strictObject({ password: z.string().min(1).max(256) }), body);
    this.sessions.login(password, req, res);
  }

  @Post('logout')
  @HttpCode(204)
  logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.sessions.logout(req, res);
  }
}

@Controller('api/admin')
@UseGuards(AdminSession)
class Admin {
  constructor(private readonly services: Services) {}

  @Get('session')
  @HttpCode(204)
  session() {}

  @Get('products')
  list(@Query() params: unknown, @Res({ passthrough: true }) res: Response) {
    return this.services.call('product', '/admin/products?' + query(params), correlation(res));
  }

  @Get('products/:id')
  detailProduct(@Param('id') value: string, @Res({ passthrough: true }) res: Response) {
    return this.services.call('product', '/admin/products/' + productId(value), correlation(res));
  }

  @Put('products/:id')
  product(@Param('id') value: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.services.call('product', '/admin/products/' + productId(value), correlation(res), { method: 'PUT', body });
  }

  @Post('products')
  create(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.services.call('product', '/admin/products', correlation(res), { method: 'POST', body });
  }

  @Post(['products/:id/publish', 'products/:id/unpublish'])
  publish(@Param('id') value: string, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const action = req.path.endsWith('/unpublish') ? '/unpublish' : '/publish';
    return this.services.call('product', '/admin/products/' + productId(value) + action, correlation(res), { method: 'POST' });
  }

  @Post('products/:id/images')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0 } }))
  upload(@Param('id') value: string, @UploadedFile() file: Express.Multer.File, @Res({ passthrough: true }) res: Response) {
    if (!file?.buffer.length) throw new BadRequestException();
    const body = new FormData();
    body.set('file', new Blob([new Uint8Array(file.buffer)], { type: file.mimetype }), 'upload');
    return this.services.call('product', '/admin/products/' + productId(value) + '/images', correlation(res), { method: 'POST', body });
  }

  @Put('products/:id/images/order')
  reorder(@Param('id') value: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.services.call('product', '/admin/products/' + productId(value) + '/images/order', correlation(res), { method: 'PUT', body });
  }

  @Get('products/:id/images/:image')
  preview(@Param() params: { id: string; image: string }, @Res({ passthrough: true }) res: Response) {
    return this.services.call('product', '/admin/products/' + productId(params.id) + '/images/' + id(params.image), correlation(res));
  }

  @Delete('products/:id/images/:image')
  @HttpCode(204)
  remove(@Param() params: { id: string; image: string }, @Res({ passthrough: true }) res: Response) {
    return this.services.call('product', '/admin/products/' + productId(params.id) + '/images/' + id(params.image),
      correlation(res), { method: 'DELETE' });
  }

  @Get('stock/:sku')
  available(@Param('sku') sku: string, @Res({ passthrough: true }) res: Response) {
    return this.services.call('order', '/admin/stock/' + validate(skuSchema, sku), correlation(res));
  }

  @Patch('stock/:sku')
  stock(@Param('sku') sku: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.services.call('order', '/admin/stock/' + validate(skuSchema, sku), correlation(res), { method: 'PATCH', body });
  }

  @Get('orders')
  orders(@Query() params: unknown, @Res({ passthrough: true }) res: Response) {
    return this.services.call('order', '/admin/orders?' + query(params), correlation(res));
  }

  @Get('orders/:id')
  async detail(@Param('id') value: string, @Res({ passthrough: true }) res: Response) {
    const trace = correlation(res);
    const order = await this.services.call<object>('order', '/admin/orders/' + id(value) + '/details', trace);
    return { ...order, payment: await payment(this.services, value, trace) };
  }

  @Post('orders/:id/refund')
  refund(@Param('id') value: string, @Res({ passthrough: true }) res: Response) {
    return this.services.call('order', '/admin/orders/' + id(value) + '/refund', correlation(res), { method: 'POST' });
  }
}

@Module({
  controllers: [Store, Auth, Account, Login, Admin],
  providers: [
    Services, Sessions, CustomerSessions, CustomerSession, RateLimiter,
    { provide: APP_GUARD, useClass: SameOrigin },
  ],
})
class BffModule {}

export async function createApp() {
  const app = await NestFactory.create<NestExpressApplication>(BffModule, { abortOnError: false });
  trackRequests(app, 'BffHTTP');
  app.useStaticAssets(resolve('dist/web'));
  return app;
}
