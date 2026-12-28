import { CanActivate, ExecutionContext, Injectable, INestApplication, Logger, UnauthorizedException } from '@nestjs/common';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const token = process.env.ADMIN_TOKEN?.trim();
    const authorization = context.switchToHttp().getRequest().headers.authorization;
    if (token && typeof authorization === 'string') {
      const expected = Buffer.from(`Bearer ${token}`);
      const supplied = Buffer.from(authorization);
      if (expected.length === supplied.length && timingSafeEqual(expected, supplied)) return true;
    }
    throw new UnauthorizedException();
  }
}

export function trackRequests(app: INestApplication, service: string) {
  const logger = new Logger(service);
  app.use((req: Request, res: Response, next: NextFunction) => {
    const incoming = req.get('x-correlation-id');
    const correlationId = incoming && /^[a-zA-Z0-9_-]{1,64}$/.test(incoming) ? incoming : randomUUID();
    res.setHeader('x-correlation-id', correlationId);
    res.setHeader('Cache-Control', 'no-store');
    res.on('finish', () => logger.log({ correlationId, method: req.method, status: res.statusCode }));
    next();
  });
}
