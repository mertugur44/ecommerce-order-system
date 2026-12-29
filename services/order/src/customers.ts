import { ConflictException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes, randomUUID, scrypt as scryptCb, type ScryptOptions, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { Database } from './database.js';
import { strongPasswordSchema } from '../../shared/validation.js';

function scryptAsync(password: string, salt: string, keylen: number, options: ScryptOptions) {
  return new Promise<Buffer>((resolve, reject) => {
    scryptCb(password, salt, keylen, options, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 64;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DUMMY_SALT = '00112233445566778899aabbccddeeff';
const DUMMY_HASH = '0'.repeat(KEY_LEN * 2);

const trimmedText = (min: number, max: number) => z.string().trim().min(min).max(max);
const phoneSchema = z.string().trim().max(32).regex(/^[0-9+\-\s()]*$/);

export const registerSchema = z.strictObject({
  email: z.email().max(254).transform(v => v.trim().toLowerCase()),
  password: strongPasswordSchema,
  firstName: trimmedText(1, 80),
  lastName: trimmedText(1, 80),
  phone: phoneSchema.optional().default(''),
});

export const loginSchema = z.strictObject({
  email: z.email().max(254).transform(v => v.trim().toLowerCase()),
  password: z.string().min(1).max(128),
});

export const profileSchema = z.strictObject({
  firstName: trimmedText(1, 80),
  lastName: trimmedText(1, 80),
  phone: phoneSchema,
});

export const passwordChangeSchema = z.strictObject({
  currentPassword: z.string().min(1).max(128),
  newPassword: strongPasswordSchema,
  keepToken: z.string().min(32).max(128).optional(),
});

export const tokenSchema = z.strictObject({
  token: z.string().regex(/^[a-f0-9]{64}$/),
});

export type CustomerProfile = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  phone: string;
  createdAt: Date;
};

type CustomerRow = {
  id: string;
  email: string;
  password_hash: string;
  first_name: string;
  last_name: string;
  phone: string;
  created_at: Date;
};

function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  const derived = await scryptAsync(password, salt, KEY_LEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt}$${derived.toString('hex')}`;
}

async function verifyPassword(password: string, stored: string) {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, nStr, rStr, pStr, salt, expectedHex] = parts;
  const N = Number(nStr);
  const r = Number(rStr);
  const p = Number(pStr);
  if (!salt || !expectedHex || !Number.isFinite(N) || !Number.isFinite(r) || !Number.isFinite(p)) return false;
  const expected = Buffer.from(expectedHex, 'hex');
  const derived = await scryptAsync(password, salt, expected.length, { N, r, p });
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

function present(row: Omit<CustomerRow, 'password_hash'>): CustomerProfile {
  return {
    id: row.id,
    email: row.email,
    firstName: row.first_name,
    lastName: row.last_name,
    phone: row.phone,
    createdAt: row.created_at,
  };
}

@Injectable()
export class Customers {
  constructor(private readonly db: Database) {}

  private async issueSession(customerId: string, passwordHash: string) {
    const token = randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    await this.db.transaction(async client => {
      // Recheck after scrypt and serialize insertion with password rotation.
      const current = await client.query(
        'SELECT id FROM customers WHERE id = $1 AND password_hash = $2 FOR UPDATE',
        [customerId, passwordHash],
      );
      if (!current.rowCount) throw new UnauthorizedException('Invalid credentials');
      await client.query('DELETE FROM customer_sessions WHERE expires_at <= now()');
      await client.query(
        'INSERT INTO customer_sessions (token_hash, customer_id, expires_at) VALUES ($1, $2, $3)',
        [hashToken(token), customerId, expiresAt],
      );
    });
    return { token, expiresAt };
  }

  async register(input: z.infer<typeof registerSchema>) {
    const passwordHash = await hashPassword(input.password);
    const id = randomUUID();
    try {
      const { rows: [row] } = await this.db.pool.query<Omit<CustomerRow, 'password_hash'>>(
        `INSERT INTO customers (id, email, password_hash, first_name, last_name, phone)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, email, first_name, last_name, phone, created_at`,
        [id, input.email, passwordHash, input.firstName, input.lastName, input.phone],
      );
      if (!row) throw new Error('Failed to create customer');
      const session = await this.issueSession(row.id, passwordHash);
      return { customer: present(row), token: session.token, expiresAt: session.expiresAt };
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        throw new ConflictException('Email is already registered');
      }
      throw error;
    }
  }

  async login(input: z.infer<typeof loginSchema>) {
    const { rows: [row] } = await this.db.pool.query<CustomerRow>(
      'SELECT id, email, password_hash, first_name, last_name, phone, created_at FROM customers WHERE email = $1',
      [input.email],
    );
    if (!row) {
      // Equalize timing to avoid trivial email enumeration.
      await verifyPassword(input.password, `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${DUMMY_SALT}$${DUMMY_HASH}`);
      throw new UnauthorizedException('Invalid credentials');
    }
    const ok = await verifyPassword(input.password, row.password_hash);
    if (!ok) throw new UnauthorizedException('Invalid credentials');
    const session = await this.issueSession(row.id, row.password_hash);
    return { customer: present(row), token: session.token, expiresAt: session.expiresAt };
  }

  async verifySession(token: string) {
    const { rows: [row] } = await this.db.pool.query<Omit<CustomerRow, 'password_hash'>>(
      `SELECT c.id, c.email, c.first_name, c.last_name, c.phone, c.created_at
       FROM customer_sessions s
       JOIN customers c ON c.id = s.customer_id
       WHERE s.token_hash = $1 AND s.expires_at > now()`,
      [hashToken(token)],
    );
    if (!row) throw new UnauthorizedException('Session invalid or expired');
    return present(row);
  }

  async revokeSession(token: string) {
    await this.db.pool.query('DELETE FROM customer_sessions WHERE token_hash = $1', [hashToken(token)]);
  }

  async updateProfile(customerId: string, input: z.infer<typeof profileSchema>) {
    const { rows: [row] } = await this.db.pool.query<Omit<CustomerRow, 'password_hash'>>(
      `UPDATE customers
       SET first_name = $2, last_name = $3, phone = $4, updated_at = now()
       WHERE id = $1
       RETURNING id, email, first_name, last_name, phone, created_at`,
      [customerId, input.firstName, input.lastName, input.phone],
    );
    if (!row) throw new NotFoundException('Customer not found');
    return present(row);
  }

  async changePassword(customerId: string, input: z.infer<typeof passwordChangeSchema>) {
    const { rows: [row] } = await this.db.pool.query<{ password_hash: string }>(
      'SELECT password_hash FROM customers WHERE id = $1',
      [customerId],
    );
    if (!row) throw new NotFoundException('Customer not found');
    const ok = await verifyPassword(input.currentPassword, row.password_hash);
    if (!ok) throw new UnauthorizedException('Current password is incorrect');
    const nextHash = await hashPassword(input.newPassword);
    await this.db.transaction(async client => {
      const updated = await client.query(
        'UPDATE customers SET password_hash = $2, updated_at = now() WHERE id = $1 AND password_hash = $3',
        [customerId, nextHash, row.password_hash],
      );
      if (!updated.rowCount) throw new UnauthorizedException('Current password is incorrect');
      if (input.keepToken) {
        await client.query(
          'DELETE FROM customer_sessions WHERE customer_id = $1 AND token_hash <> $2',
          [customerId, hashToken(input.keepToken)],
        );
      } else {
        await client.query('DELETE FROM customer_sessions WHERE customer_id = $1', [customerId]);
      }
    });
  }
}
