import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ZodResponse } from 'nestjs-zod';
import type { UserPrincipal } from '../common/auth/auth.types';
import { CurrentUser, UserAuth } from '../common/auth/decorators';
import { IdParamDto, StatsDto, StatsQueryDto } from '../contract/schemas';
import { StatsService } from './stats.service';

@ApiTags('stats')
@UserAuth()
@Controller('shares/:id/stats')
export class StatsController {
  constructor(private readonly stats: StatsService) {}

  @Get()
  @ZodResponse({ type: StatsDto })
  get(@CurrentUser() p: UserPrincipal, @Param() params: IdParamDto, @Query() q: StatsQueryDto) {
    return this.stats.get(p, params.id, q.period);
  }
}
