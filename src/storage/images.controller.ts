import { Controller, Get, Param, ParseUUIDPipe, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../common/auth/decorators';
import { notFound } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from './storage.service';

/**
 * Serves item and share images to the app from this API's own origin. Flutter web (CanvasKit)
 * loads images with XHR, which other sites and private buckets do not allow cross-origin.
 */
@ApiExcludeController()
@Public()
@Controller('images')
export class ImagesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  @Get('items/:id')
  async item(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response): Promise<void> {
    const item = await this.prisma.item.findUnique({ where: { id }, select: { imageUrl: true } });
    await this.send(res, item?.imageUrl ?? null);
  }

  @Get('shares/:id')
  async share(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response): Promise<void> {
    const share = await this.prisma.share.findUnique({ where: { id }, select: { imageUrl: true } });
    await this.send(res, share?.imageUrl ?? null);
  }

  private async send(res: Response, source: string | null): Promise<void> {
    const image = source ? await this.storage.loadImage(source) : null;
    if (!image) throw notFound('Image');
    res.setHeader('Content-Type', image.contentType);
    res.setHeader('Content-Length', String(image.body.length));
    // The link carries ?v=<hash of the source>, so a changed image gets a new URL.
    res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
    res.end(image.body);
  }
}
