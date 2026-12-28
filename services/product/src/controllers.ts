import {
  BadRequestException, Body, CanActivate, Controller, Delete, ExecutionContext, Get, Header,
  HttpCode, Injectable, Param, Post, Put, Query, StreamableFile, UnauthorizedException,
  UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { timingSafeEqual } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { Products } from './products.js';
import { imageId, listSchema, orderSchema, productSchema, validate } from './schema.js';
import { maxBytes } from './images.js';

function productId(id: string) {
  if (!/^[a-f0-9]{24}$/i.test(id)) throw new BadRequestException('Invalid product ID');
  return new ObjectId(id);
}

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

@Controller('products')
export class CatalogController {
  constructor(private readonly products: Products) {}

  @Get()
  list(@Query() query: unknown) {
    return this.products.list(validate(listSchema, query), false);
  }

  @Get(':id')
  detail(@Param('id') id: string) {
    return this.products.detail(productId(id), false);
  }

  @Get(':id/images/:image')
  @Header('Cache-Control', 'no-store')
  async image(@Param('id') id: string, @Param('image') image: string) {
    const data = await this.products.image(productId(id), validate(imageId, image), false, false);
    return new StreamableFile(data, { type: 'image/webp' });
  }

  @Get(':id/images/:image/thumbnail')
  @Header('Cache-Control', 'no-store')
  async thumbnail(@Param('id') id: string, @Param('image') image: string) {
    const data = await this.products.image(productId(id), validate(imageId, image), true, false);
    return new StreamableFile(data, { type: 'image/webp' });
  }
}

@Controller('admin/products')
@UseGuards(AdminGuard)
export class AdminController {
  constructor(private readonly products: Products) {}

  @Get()
  list(@Query() query: unknown) {
    return this.products.list(validate(listSchema, query), true);
  }

  @Get(':id')
  detail(@Param('id') id: string) {
    return this.products.detail(productId(id), true);
  }

  @Post()
  create(@Body() body: unknown) {
    return this.products.create(validate(productSchema, body));
  }

  @Put(':id')
  edit(@Param('id') id: string, @Body() body: unknown) {
    return this.products.edit(productId(id), validate(productSchema, body));
  }

  @Post(':id/publish')
  @HttpCode(200)
  publish(@Param('id') id: string) {
    return this.products.setStatus(productId(id), 'published');
  }

  @Post(':id/unpublish')
  @HttpCode(200)
  unpublish(@Param('id') id: string) {
    return this.products.setStatus(productId(id), 'draft');
  }

  @Post(':id/images')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: maxBytes, files: 1, fields: 0 } }))
  upload(@Param('id') id: string, @UploadedFile() file?: Express.Multer.File) {
    if (!file?.buffer.length) throw new BadRequestException('Missing image');
    return this.products.upload(productId(id), file);
  }

  @Put(':id/images/order')
  reorder(@Param('id') id: string, @Body() body: unknown) {
    return this.products.reorder(productId(id), validate(orderSchema, body).imageIds);
  }

  @Delete(':id/images/:image')
  @HttpCode(204)
  remove(@Param('id') id: string, @Param('image') image: string) {
    return this.products.removeImage(productId(id), validate(imageId, image));
  }

  @Get(':id/images/:image')
  @Header('Cache-Control', 'no-store')
  async image(@Param('id') id: string, @Param('image') image: string) {
    const data = await this.products.image(productId(id), validate(imageId, image), false, true);
    return new StreamableFile(data, { type: 'image/webp' });
  }
}
