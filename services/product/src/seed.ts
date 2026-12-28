import { readFile } from 'node:fs/promises';
import { ObjectId } from 'mongodb';
import { NestFactory } from '@nestjs/core';
import { ProductModule } from './app.js';
import { Products } from './products.js';
import { productSchema } from './schema.js';

const samples = [
  {
    id: '000000000000000000000001', file: 'shirt',
    product: {
      category: 'clothing', name: 'Yeşil Pamuklu Tişört', material: 'Pamuk',
      description: 'Bisiklet yaka, kısa kollu günlük tişört.',
      variants: ['S', 'M', 'L'].map(size => ({ sku: `TEE-GRN-${size}`, color: 'Yeşil', size, priceKurus: 49990 })),
    },
  },
  {
    id: '000000000000000000000002', file: 'sneaker',
    product: {
      category: 'footwear', name: 'Krem Kanvas Spor Ayakkabı', material: 'Kanvas',
      description: 'Bağcıklı, kauçuk tabanlı günlük ayakkabı.',
      variants: [39, 40, 41].map(shoeSize => ({
        sku: `CANVAS-CRM-${shoeSize}`, color: 'Krem', shoeSize, priceKurus: 129990,
      })),
    },
  },
  {
    id: '000000000000000000000003', file: 'vase',
    product: {
      category: 'home', name: 'Dikey Çizgili Seramik Vazo', material: 'Seramik',
      description: 'Dar ağızlı, mat yüzeyli dekoratif vazo.',
      variants: [{
        sku: 'VASE-TERRA-20', color: 'Kiremit', priceKurus: 74900,
        dimensionsCm: { width: 10, height: 20, depth: 10 },
      }],
    },
  },
];

export async function seed(products: Products) {
  for (const { id, file, product } of samples) {
    const buffer = await readFile(`services/product/samples/${file}.webp`);
    await products.seed(new ObjectId(id), productSchema.parse(product), buffer);
  }
}

if (import.meta.main) {
  const app = await NestFactory.createApplicationContext(ProductModule);
  try {
    await seed(app.get(Products));
  } finally {
    await app.close();
  }
}
