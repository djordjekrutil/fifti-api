import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Res } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { ZodResponse } from 'nestjs-zod';
import type { UserPrincipal } from '../common/auth/auth.types';
import { CurrentUser, UserAuth } from '../common/auth/decorators';
import {
  CreateUsageDto,
  IdParamDto,
  ListUsagesQueryDto,
  ShareOnlyDto,
  UpdateUsageDto,
  UsagePageDto,
  UsageWithShareDto,
  UsageWithShareSchema,
} from '../contract/schemas';
import { UsagesService } from './usages.service';

@ApiTags('usages')
@UserAuth()
@Controller()
export class UsagesController {
  constructor(private readonly usages: UsagesService) {}

  @Get('shares/:id/usages')
  @ZodResponse({ type: UsagePageDto })
  list(@CurrentUser() p: UserPrincipal, @Param() params: IdParamDto, @Query() q: ListUsagesQueryDto) {
    return this.usages.list(p, params.id, q);
  }

  /** 201 on create; 200 with the original usage when the same clientId is retried. */
  @Post('shares/:id/usages')
  @ApiOkResponse({ type: UsageWithShareDto.Output, description: 'Idempotent replay of an earlier clientId' })
  @ZodResponse({ status: 201, type: UsageWithShareDto })
  async create(
    @CurrentUser() p: UserPrincipal,
    @Param() params: IdParamDto,
    @Body() body: CreateUsageDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { replayed, ...result } = await this.usages.create(p, params.id, body);
    if (replayed) res.status(200);
    return UsageWithShareSchema.parse(result);
  }

  @Patch('usages/:id')
  @ZodResponse({ type: UsageWithShareDto })
  update(@CurrentUser() p: UserPrincipal, @Param() params: IdParamDto, @Body() body: UpdateUsageDto) {
    return this.usages.update(p, params.id, body);
  }

  @Delete('usages/:id')
  @ZodResponse({ type: ShareOnlyDto })
  remove(@CurrentUser() p: UserPrincipal, @Param() params: IdParamDto) {
    return this.usages.remove(p, params.id);
  }
}
