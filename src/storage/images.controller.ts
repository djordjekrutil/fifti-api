import { Controller, Get, Logger, Param, ParseUUIDPipe, Query, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../common/auth/decorators';
import { notFound } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';
import { ImageCache } from './image-cache';
import { normalizeImage, pickWidth } from './image-normalize';
import { StorageService } from './storage.service';

/**
 * Serves item and share images to the app from this API's own origin, always as WebP at most
 * 800 px (`?w=160|400|800` for smaller). Flutter web (CanvasKit) loads images with XHR, which
 * other sites and private buckets do not allow cross-origin, and Flutter cannot decode AVIF.
 */
@ApiExcludeController()
@Public()
@Controller('images')
export class ImagesController {
  private readonly logger = new Logger(ImagesController.name);
  private readonly cache = new ImageCache(64 * 1024 * 1024);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  @Get('items/:id')
  async item(@Param('id', ParseUUIDPipe) id: string, @Query('w') w: unknown, @Res() res: Response): Promise<void> {
    const item = await this.prisma.item.findUnique({ where: { id }, select: { imageUrl: true } });
    await this.send(res, item?.imageUrl ?? null, pickWidth(w));
  }

  @Get('shares/:id')
  async share(@Param('id', ParseUUIDPipe) id: string, @Query('w') w: unknown, @Res() res: Response): Promise<void> {
    const share = await this.prisma.share.findUnique({ where: { id }, select: { imageUrl: true } });
    await this.send(res, share?.imageUrl ?? null, pickWidth(w));
  }

  private async send(res: Response, source: string | null, width: number): Promise<void> {
    if (!source) throw notFound('Image');
    const key = `${width}|${source}`;
    let body = this.cache.get(key);
    if (!body) {
      const original = await this.storage.loadImage(source);
      if (!original) throw notFound('Image');
      try {
        body = await normalizeImage(original.body, width);
      } catch (err) {
        this.logger.warn(`Could not convert image ${source}: ${(err as Error).message}`);
        throw notFound('Image');
      }
      this.cache.set(key, body);
    }
    res.setHeader('Content-Type', 'image/webp');
    res.setHeader('Content-Length', String(body.length));
    // The link carries ?v=<hash of the source and format>, so a changed image gets a new URL.
    res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
    res.end(body);
  }
}
