import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AdminGuard, trackRequests } from '../../shared/http.js';
import { AdminController, CatalogController } from './controllers.js';
import { Products } from './products.js';
import { Images } from './images.js';

@Module({
  controllers: [CatalogController, AdminController],
  providers: [Products, Images, AdminGuard],
})
export class ProductModule {}

export async function createApp() {
  const app = await NestFactory.create(ProductModule, { abortOnError: false });
  trackRequests(app, 'ProductHTTP');
  return app;
}
