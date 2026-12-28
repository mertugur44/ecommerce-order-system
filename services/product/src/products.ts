import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Collection, Filter, MongoClient, MongoServerError, ObjectId } from 'mongodb';
import { z } from 'zod';
import { Images } from './images.js';
import { listSchema, Product } from './schema.js';

type StoredProduct = Product & {
  _id: ObjectId;
  status: 'draft' | 'published';
  images: string[];
};

function present({ _id, images, ...product }: StoredProduct) {
  const id = _id.toHexString();
  return {
    id,
    ...product,
    images: images.map(imageId => ({
      id: imageId,
      url: `/products/${id}/images/${imageId}`,
      thumbnailUrl: `/products/${id}/images/${imageId}/thumbnail`,
    })),
  };
}

function handleWriteError(error: unknown): never {
  if (error instanceof MongoServerError && error.code === 11000) {
    throw new ConflictException('SKU already exists');
  }
  throw error;
}

@Injectable()
export class Products {
  private readonly client = new MongoClient(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017', {
    serverSelectionTimeoutMS: 5000,
  });
  private readonly collection: Collection<StoredProduct> = this.client.db('catalog').collection('products');

  constructor(private readonly images: Images) {}

  async onModuleInit() {
    await this.client.connect();
    await this.collection.createIndex({ 'variants.sku': 1 }, { unique: true });
    await this.collection.createIndex({ status: 1, _id: -1 });
    await this.collection.createIndex({ status: 1, category: 1, _id: -1 });
  }

  async onModuleDestroy() {
    await this.client.close();
  }

  async list({ category, q, page, limit }: z.infer<typeof listSchema>, admin: boolean) {
    const filter: Filter<StoredProduct> = {};
    if (!admin) filter.status = 'published';
    if (category) filter.category = category;
    if (q) {
      const search = new RegExp(RegExp.escape(q), 'i');
      filter.$or = [{ name: search }, { description: search }, { 'variants.sku': search }];
    }
    const items = await this.collection.find(filter).sort({ _id: -1 })
      .skip((page - 1) * limit).limit(limit).toArray();
    return { page, limit, items: items.map(item => {
      const product = present(item);
      return {
        id: product.id,
        name: product.name,
        category: product.category,
        status: product.status,
        priceFromKurus: Math.min(...product.variants.map(v => v.priceKurus)),
        thumbnailUrl: product.images[0]?.thumbnailUrl ?? null,
      };
    }) };
  }

  async detail(_id: ObjectId, admin: boolean) {
    const item = await this.collection.findOne(admin ? { _id } : { _id, status: 'published' });
    if (!item) throw new NotFoundException();
    return present(item);
  }

  async create(product: Product) {
    const item: StoredProduct = { ...product, _id: new ObjectId(), status: 'draft', images: [] };
    await this.collection.insertOne(item).catch(handleWriteError);
    return present(item);
  }

  async edit(_id: ObjectId, product: Product) {
    const item = await this.collection.findOneAndUpdate({ _id }, { $set: product }, { returnDocument: 'after' })
      .catch(handleWriteError);
    if (!item) throw new NotFoundException();
    return present(item);
  }

  async setStatus(_id: ObjectId, status: StoredProduct['status']) {
    const item = await this.collection.findOneAndUpdate({ _id }, { $set: { status } }, { returnDocument: 'after' });
    if (!item) throw new NotFoundException();
    return present(item);
  }

  async upload(_id: ObjectId, file: Express.Multer.File) {
    await this.detail(_id, true);
    const id = await this.images.save(file.buffer, file.mimetype);
    const item = await this.collection.findOneAndUpdate(
      { _id, 'images.9': { $exists: false } },
      { $push: { images: id } },
      { returnDocument: 'after' },
    );
    if (!item) {
      await this.images.remove(id);
      throw new ConflictException('Maximum of 10 images per product');
    }
    return present(item);
  }

  async reorder(_id: ObjectId, images: string[]) {
    const current = await this.collection.findOne({ _id });
    if (!current) throw new NotFoundException();
    if (images.length !== current.images.length || !images.every(id => current.images.includes(id))) {
      throw new ConflictException('Supply every current image ID once');
    }
    const item = await this.collection.findOneAndUpdate(
      { _id, images: current.images }, { $set: { images } }, { returnDocument: 'after' },
    );
    if (!item) throw new ConflictException('Images changed during reorder');
    return present(item);
  }

  async removeImage(_id: ObjectId, id: string) {
    const result = await this.collection.updateOne({ _id, images: id }, { $pull: { images: id } });
    if (!result.matchedCount) throw new NotFoundException();
    await this.images.remove(id);
  }

  async image(_id: ObjectId, id: string, thumbnail: boolean, admin: boolean) {
    const filter: Filter<StoredProduct> = { _id, images: id };
    if (!admin) filter.status = 'published';
    if (!await this.collection.findOne(filter, { projection: { _id: 1 } })) throw new NotFoundException();
    return this.images.read(id, thumbnail);
  }

  async seed(_id: ObjectId, product: Product, buffer: Buffer) {
    if (await this.collection.findOne({ _id })) return;
    const id = await this.images.save(buffer, 'image/webp');
    try {
      await this.collection.insertOne({ _id, ...product, status: 'published', images: [id] });
    } catch (error) {
      if (error instanceof MongoServerError && error.code === 11000) {
        await this.images.remove(id);
        if (await this.collection.findOne({ _id })) return;
      }
      handleWriteError(error);
    }
  }
}
