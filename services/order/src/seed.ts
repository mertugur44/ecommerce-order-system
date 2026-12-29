import { Database } from './database.js';

export const initialStock: readonly (readonly [string, number])[] = [
  // Existing 3 products (TEE-GRN-L intentionally stays unseeded at 0 for sold-out boundary verification;
  // TEE-GRN-M stays 1 on fresh installs and existing stock rows are never overwritten.)
  ['TEE-GRN-S', 6],
  ['TEE-GRN-M', 1],
  ['CANVAS-CRM-39', 10],
  ['CANVAS-CRM-40', 10],
  ['CANVAS-CRM-41', 10],
  ['VASE-TERRA-20', 12],
  // Cashmere-merino knit
  ...(['S', 'M', 'L', 'XL'] as const).map(s => [`KNIT-ECR-${s}`, 8] as const),
  // Double-breasted wool coat (3 colors x 3 sizes)
  ...(['OLV', 'BLK', 'NVY'] as const).flatMap(c => (['S', 'M', 'L'] as const).map(s => [`COAT-${c}-${s}`, 5] as const)),
  // Italian linen shirt (3 colors x 4 sizes)
  ...(['STN', 'NVY', 'OLV'] as const).flatMap(c => (['S', 'M', 'L', 'XL'] as const).map(s => [`SHIRT-${c}-${s}`, 10] as const)),
  // Pleated wool trousers (3 colors x 4 sizes)
  ...(['ESP', 'ANT', 'NVY'] as const).flatMap(c => (['S', 'M', 'L', 'XL'] as const).map(s => [`PANT-${c}-${s}`, 8] as const)),
];

export async function seedStock(db: Database) {
  let inserted = 0;
  for (const [sku, available] of initialStock) {
    const result = await db.pool.query(
      'INSERT INTO stock (sku, available) VALUES ($1, $2) ON CONFLICT (sku) DO NOTHING',
      [sku, available],
    );
    inserted += result.rowCount ?? 0;
  }
  return { total: initialStock.length, inserted };
}

if (import.meta.main) {
  const db = new Database();
  await db.onModuleInit();
  try {
    const summary = await seedStock(db);
    console.log(`Stock seed complete: ${summary.inserted} new SKUs initialized (${summary.total} configured).`);
  } finally {
    await db.onModuleDestroy();
  }
}
