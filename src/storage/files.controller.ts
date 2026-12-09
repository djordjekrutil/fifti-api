import { Controller, Get, Param, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../common/auth/decorators';
import { StorageService } from './storage.service';

/** Stable public image links for private buckets: redirect to a presigned URL. */
@ApiExcludeController()
@Public()
@Controller('files')
export class FilesController {
  constructor(private readonly storage: StorageService) {}

  @Get('uploads/:year/:month/:name')
  async get(
    @Param('year') year: string,
    @Param('month') month: string,
    @Param('name') name: string,
    @Res() res: Response,
  ): Promise<void> {
    const url = await this.storage.presignDownload(`uploads/${year}/${month}/${name}`);
    res.setHeader('Cache-Control', 'public, max-age=3000');
    res.redirect(302, url);
  }
}
