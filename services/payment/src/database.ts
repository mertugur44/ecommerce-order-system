import { Injectable } from '@nestjs/common';
import { ServiceDatabase } from '../../shared/database.js';

@Injectable()
export class PaymentDatabase extends ServiceDatabase {
  constructor() {
    super(process.env.PAYMENT_DB_PASSWORD, `
      CREATE TABLE IF NOT EXISTS payments (
        order_id uuid PRIMARY KEY,
        amount_kurus bigint NOT NULL CHECK (amount_kurus BETWEEN 1 AND 9007199254740991),
        status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','SUCCEEDED','FAILED','REFUNDED')),
        cancelled boolean NOT NULL DEFAULT false,
        created_at timestamptz NOT NULL DEFAULT now()
      );
    `);
  }
}
