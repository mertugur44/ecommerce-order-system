import {
  CanActivate, ExecutionContext, ForbiddenException, HttpException, Injectable, UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import { Services } from './services.js';

const adminLifetime = 8 * 60 * 60 * 1000;
const customerLifetime = 7 * 24 * 60 * 60 * 1000;
const adminCookie = 'doku_admin';
const customerCookie = 'doku_customer';
const digest = (value: string) => createHash('sha256').update(value).digest();

export type CustomerProfile = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  phone: string;
  createdAt: string;
};

export type CustomerRequest = Request & {
  customerAuth?: { customer: CustomerProfile; token: string };
};

function isSecureCookie(req: Request) {
  return req.secure || req.get('x-forwarded-proto') === 'https' || process.env.COOKIE_SECURE === 'true';
}

function readCookie(req: Request, name: string) {
  return req.headers.cookie?.split(';').map(field => field.trim())
    .find(field => field.startsWith(name + '='))?.slice(name.length + 1);
}

function adminCookieFlags(req: Request) {
  return { httpOnly: true, sameSite: 'strict' as const, secure: isSecureCookie(req), path: '/api/admin' };
}

function customerCookieFlags(req: Request) {
  return { httpOnly: true, sameSite: 'strict' as const, secure: isSecureCookie(req), path: '/api' };
}

@Injectable()
export class RateLimiter {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();

  consume(scope: string, req: Request, limit = 10, windowMs = 60_000) {
    const now = Date.now();
    if (this.buckets.size > 1000) {
      for (const [k, entry] of this.buckets) {
        if (entry.resetAt <= now) this.buckets.delete(k);
      }
    }
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${scope}:${ip}`;
    const current = this.buckets.get(key);
    if (!current || current.resetAt <= now) {
      this.buckets.set(key, { count: 1, resetAt: now + windowMs });
      return;
    }
    if (current.count >= limit) throw new HttpException('Too many attempts', 429);
    current.count++;
  }
}

@Injectable()
export class Sessions {
  private readonly sessions = new Map<string, number>();
  private failures = 0;
  private resetAt = 0;

  valid(req: Request) {
    const id = readCookie(req, adminCookie);
    return !!id && (this.sessions.get(id) ?? 0) > Date.now();
  }

  login(password: string, req: Request, res: Response) {
    const now = Date.now();
    if (now >= this.resetAt) {
      this.failures = 0;
      this.resetAt = now + 60000;
    }
    if (this.failures >= 10) throw new HttpException('Too many attempts', 429);
    const expected = process.env.ADMIN_PASSWORD;
    if (!expected || !process.env.ADMIN_TOKEN || !timingSafeEqual(digest(password), digest(expected))) {
      this.failures++;
      throw new UnauthorizedException();
    }
    for (const [id, expires] of this.sessions) if (expires <= now) this.sessions.delete(id);
    const old = readCookie(req, adminCookie);
    if (old) this.sessions.delete(old);
    const id = randomBytes(32).toString('hex');
    this.sessions.set(id, now + adminLifetime);
    res.cookie(adminCookie, id, { ...adminCookieFlags(req), maxAge: adminLifetime });
  }

  logout(req: Request, res: Response) {
    const id = readCookie(req, adminCookie);
    if (id) this.sessions.delete(id);
    res.clearCookie(adminCookie, adminCookieFlags(req));
  }
}

@Injectable()
export class CustomerSessions {
  constructor(private readonly services: Services) {}

  readToken(req: Request) {
    const token = readCookie(req, customerCookie);
    return token && /^[a-f0-9]{64}$/.test(token) ? token : undefined;
  }

  hasCookie(req: Request) {
    return readCookie(req, customerCookie) !== undefined;
  }

  setCookie(req: Request, res: Response, token: string) {
    res.cookie(customerCookie, token, { ...customerCookieFlags(req), maxAge: customerLifetime });
  }

  clearCookie(req: Request, res: Response) {
    res.clearCookie(customerCookie, customerCookieFlags(req));
  }

  async verify(req: Request, res: Response, trace: string) {
    const token = this.readToken(req);
    if (!token) {
      if (this.hasCookie(req)) this.clearCookie(req, res);
      return null;
    }
    try {
      const customer = await this.services.call<CustomerProfile>(
        'order',
        '/admin/customers/sessions/verify',
        trace,
        { method: 'POST', body: { token }, passUnauthorized: true },
      );
      return { customer, token };
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() === 401) {
        this.clearCookie(req, res);
        return null;
      }
      throw error;
    }
  }

  async revokeTokenOnly(req: Request, trace: string) {
    const token = this.readToken(req);
    if (!token) return;
    await this.services.call<void>(
      'order',
      '/admin/customers/sessions/revoke',
      trace,
      { method: 'POST', body: { token } },
    ).catch(() => undefined);
  }

  async revoke(req: Request, res: Response, trace: string) {
    await this.revokeTokenOnly(req, trace);
    this.clearCookie(req, res);
  }
}

@Injectable()
export class AdminSession implements CanActivate {
  constructor(private readonly sessions: Sessions) {}

  canActivate(context: ExecutionContext) {
    if (!this.sessions.valid(context.switchToHttp().getRequest<Request>())) throw new UnauthorizedException();
    return true;
  }
}

@Injectable()
export class CustomerSession implements CanActivate {
  constructor(private readonly customers: CustomerSessions) {}

  async canActivate(context: ExecutionContext) {
    const http = context.switchToHttp();
    const req = http.getRequest<CustomerRequest>();
    const res = http.getResponse<Response>();
    const trace = String(res.getHeader('x-correlation-id') || '');
    const auth = await this.customers.verify(req, res, trace);
    if (!auth) throw new UnauthorizedException();
    req.customerAuth = auth;
    return true;
  }
}

@Injectable()
export class SameOrigin implements CanActivate {
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<Request>();
    if (['GET', 'HEAD'].includes(req.method)) return true;
    if (req.get('x-storefront') !== '1' || req.get('sec-fetch-site') === 'cross-site') {
      throw new ForbiddenException();
    }
    return true;
  }
}
