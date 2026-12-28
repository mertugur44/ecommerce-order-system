import { BadRequestException, Injectable, NotFoundException, UnsupportedMediaTypeException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';

export const maxBytes = 5 * 1024 * 1024;

@Injectable()
export class Images {
  private readonly directory = process.env.IMAGE_DIR || 'storage';

  async onModuleInit() {
    await mkdir(this.directory, { recursive: true });
  }

  private path(id: string, thumbnail: boolean) {
    return join(this.directory, id + (thumbnail ? '.thumb.webp' : '.webp'));
  }

  async save(buffer: Buffer, mime: string) {
    const source = sharp(buffer, { limitInputPixels: 16_000_000, failOn: 'warning' });
    let full: Buffer;
    let thumb: Buffer;
    try {
      const { format, pages } = await source.metadata();
      if (!format || !['jpeg', 'png', 'webp'].includes(format) || mime !== `image/${format}` || (pages ?? 1) > 1) {
        throw new UnsupportedMediaTypeException('Expected a static JPEG, PNG or WebP');
      }
      full = await source.rotate().webp().toBuffer();
      thumb = await sharp(full).resize(320, 320, { fit: 'inside', withoutEnlargement: true }).webp().toBuffer();
    } catch (error) {
      if (error instanceof UnsupportedMediaTypeException) throw error;
      throw new BadRequestException('Invalid image or pixel limit exceeded');
    }

    const id = randomUUID();
    try {
      await writeFile(this.path(id, false), full, { flag: 'wx' });
      await writeFile(this.path(id, true), thumb, { flag: 'wx' });
    } catch (error) {
      await this.remove(id);
      throw error;
    }
    return id;
  }

  async read(id: string, thumbnail: boolean) {
    try {
      return await readFile(this.path(id, thumbnail));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new NotFoundException();
      throw error;
    }
  }

  async remove(id: string) {
    await Promise.all([false, true].map(thumb => rm(this.path(id, thumb), { force: true })));
  }
}
