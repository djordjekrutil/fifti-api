import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Patch, Query, Res } from '@nestjs/common';
import { ApiHeader, ApiOkResponse, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { ZodResponse } from 'nestjs-zod';
import type { UserPrincipal } from '../common/auth/auth.types';
import { CurrentUser, UserAuth } from '../common/auth/decorators';
import {
  IdParamDto,
  ListSharesQueryDto,
  PatchMembershipDto,
  ShareDetailDto,
  ShareSummaryDto,
} from '../contract/schemas';
import { SharesService } from './shares.service';

/**
 * Bump when the share detail response changes shape or content for the same data (for example
 * image links), so clients holding an old body get a fresh one instead of 304.
 */
export const SHARE_DETAIL_FORMAT = 2;
export const etagOf = (version: number) => `"v${version}-f${SHARE_DETAIL_FORMAT}"`;

@ApiTags('shares')
@UserAuth()
@Controller('shares')
export class SharesController {
  constructor(private readonly shares: SharesService) {}

  @Get()
  @ZodResponse({ type: [ShareSummaryDto] })
  list(@CurrentUser() p: UserPrincipal, @Query() q: ListSharesQueryDto) {
    return this.shares.list(p, q.status);
  }

  @Get(':id')
  @ApiHeader({ name: 'If-None-Match', required: false, description: 'ETag from a previous response' })
  @ApiResponse({ status: 304, description: 'Not modified' })
  @ApiOkResponse({ type: ShareDetailDto.Output })
  async detail(
    @CurrentUser() p: UserPrincipal,
    @Param() params: IdParamDto,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const version = await this.shares.version(p, params.id);
    const etag = etagOf(version);
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'private, no-cache');
    if (ifNoneMatch && ifNoneMatch.split(',').map((s) => s.trim().replace(/^W\//, '')).includes(etag)) {
      res.status(304);
      return undefined;
    }
    const detail = await this.shares.detail(p, params.id);
    res.setHeader('ETag', etagOf(detail.version));
    return detail;
  }

  @Patch(':id/membership')
  @ZodResponse({ type: ShareDetailDto })
  updateMembership(@CurrentUser() p: UserPrincipal, @Param() params: IdParamDto, @Body() body: PatchMembershipDto) {
    return this.shares.updateMembership(p, params.id, body);
  }

  @Delete(':id/membership')
  @HttpCode(204)
  async leave(@CurrentUser() p: UserPrincipal, @Param() params: IdParamDto): Promise<void> {
    await this.shares.leave(p, params.id);
  }
}
