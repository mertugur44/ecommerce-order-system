import { readFile } from 'node:fs/promises';
import { ObjectId } from 'mongodb';
import { NestFactory } from '@nestjs/core';
import { ProductModule } from './app.js';
import { Products } from './products.js';
import { productSchema } from './schema.js';

type SeedMedia = { color?: string; file: string };
type SeedEntry = {
  id: string;
  media: SeedMedia[];
  product: unknown;
};

export const samples: SeedEntry[] = [
  {
    id: '000000000000000000000001',
    media: [{ color: 'Yeşil', file: 'shirt' }],
    product: {
      category: 'clothing',
      name: 'Yeşil Pamuklu Tişört',
      material: 'Pamuk',
      description: 'Bisiklet yaka, kısa kollu günlük tişört.',
      variants: ['S', 'M', 'L'].map(size => ({ sku: `TEE-GRN-${size}`, color: 'Yeşil', size, priceKurus: 49990 })),
    },
  },
  {
    id: '000000000000000000000002',
    media: [{ color: 'Krem', file: 'sneaker' }],
    product: {
      category: 'footwear',
      name: 'Krem Kanvas Spor Ayakkabı',
      material: 'Kanvas',
      description: 'Bağcıklı, kauçuk tabanlı günlük ayakkabı.',
      variants: [39, 40, 41].map(shoeSize => ({
        sku: `CANVAS-CRM-${shoeSize}`, color: 'Krem', shoeSize, priceKurus: 129990,
      })),
    },
  },
  {
    id: '000000000000000000000003',
    media: [{ color: 'Kiremit', file: 'vase' }],
    product: {
      category: 'home',
      name: 'Dikey Çizgili Seramik Vazo',
      material: 'Seramik',
      description: 'Dar ağızlı, mat yüzeyli dekoratif vazo.',
      variants: [{
        sku: 'VASE-TERRA-20', color: 'Kiremit', priceKurus: 74900,
        dimensionsCm: { width: 10, height: 20, depth: 10 },
      }],
    },
  },
  {
    id: '000000000000000000000004',
    media: [{ color: 'Ekru', file: 'knit-ecru' }],
    product: {
      category: 'clothing',
      name: 'Kaşmir Karışımlı Triko Kazak',
      material: '%70 Merinos Yünü, %30 Kaşmir',
      description: 'İnce fitilli dokusu ve rahat kalıbıyla serin günler için yumuşak dokulu bisiklet yaka triko.',
      variants: ['S', 'M', 'L', 'XL'].map(size => ({
        sku: `KNIT-ECR-${size}`, color: 'Ekru', size, priceKurus: 485000,
      })),
    },
  },
  {
    id: '000000000000000000000005',
    media: [
      { color: 'Zeytin', file: 'coat-olive' },
      { color: 'Siyah', file: 'coat-black' },
      { color: 'Lacivert', file: 'coat-navy' },
    ],
    product: {
      category: 'clothing',
      name: 'Kruvaze Yün Kaban',
      material: '%100 İşlenmemiş Yün',
      description: 'Yapılandırılmış omuz hattı, geniş kırlangıç yakası ve astarlı iç işçiliğiyle zamansız kruvaze palto.',
      variants: [
        ...['S', 'M', 'L'].map(size => ({ sku: `COAT-OLV-${size}`, color: 'Zeytin', size, priceKurus: 1490000 })),
        ...['S', 'M', 'L'].map(size => ({ sku: `COAT-BLK-${size}`, color: 'Siyah', size, priceKurus: 1490000 })),
        ...['S', 'M', 'L'].map(size => ({ sku: `COAT-NVY-${size}`, color: 'Lacivert', size, priceKurus: 1490000 })),
      ],
    },
  },
  {
    id: '000000000000000000000006',
    media: [
      { color: 'Taş', file: 'linen-stone' },
      { color: 'Lacivert', file: 'linen-navy' },
      { color: 'Zeytin', file: 'linen-olive' },
    ],
    product: {
      category: 'clothing',
      name: 'İtalyan Keten Gömlek',
      material: '%100 Doğal Keten',
      description: 'Nefes alan hafif dokulu İtalyan keteninden, sedef düğmeli uzun kollu gömlek.',
      variants: [
        ...['S', 'M', 'L', 'XL'].map(size => ({ sku: `SHIRT-STN-${size}`, color: 'Taş', size, priceKurus: 329000 })),
        ...['S', 'M', 'L', 'XL'].map(size => ({ sku: `SHIRT-NVY-${size}`, color: 'Lacivert', size, priceKurus: 329000 })),
        ...['S', 'M', 'L', 'XL'].map(size => ({ sku: `SHIRT-OLV-${size}`, color: 'Zeytin', size, priceKurus: 329000 })),
      ],
    },
  },
  {
    id: '000000000000000000000007',
    media: [
      { color: 'Koyu Kahve', file: 'trouser-espresso' },
      { color: 'Antrasit', file: 'trouser-anthracite' },
      { color: 'Lacivert', file: 'trouser-navy' },
    ],
    product: {
      category: 'clothing',
      name: 'Pilili Yün Kumaş Pantolon',
      material: 'Soğuk Yün Gabardin',
      description: 'Tek pilili ön kesimi ve akışkan dökümüyle dört mevsim kullanıma uygun klasik yün pantolon.',
      variants: [
        ...['S', 'M', 'L', 'XL'].map(size => ({ sku: `PANT-ESP-${size}`, color: 'Koyu Kahve', size, priceKurus: 549000 })),
        ...['S', 'M', 'L', 'XL'].map(size => ({ sku: `PANT-ANT-${size}`, color: 'Antrasit', size, priceKurus: 549000 })),
        ...['S', 'M', 'L', 'XL'].map(size => ({ sku: `PANT-NVY-${size}`, color: 'Lacivert', size, priceKurus: 549000 })),
      ],
    },
  },
];

export async function seed(products: Products) {
  for (const { id, media, product } of samples) {
    const buffers = await Promise.all(
      media.map(async entry => ({
        color: entry.color,
        buffer: await readFile(`services/product/samples/${entry.file}.webp`),
      })),
    );
    await products.seed(new ObjectId(id), productSchema.parse(product), buffers);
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
