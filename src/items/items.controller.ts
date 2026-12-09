import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ZodResponse } from 'nestjs-zod';
import type { UserPrincipal } from '../common/auth/auth.types';
import { CurrentUser, UserAuth } from '../common/auth/decorators';
import { IdParamDto, ItemsQueryDto, ItemsResponseDto } from '../contract/schemas';
import { ItemsService } from './items.service';

@ApiTags('items')
@UserAuth()
@Controller('shares/:id/items')
export class ItemsController {
  constructor(private readonly items: ItemsService) {}

  @Get()
  @ZodResponse({ type: ItemsResponseDto })
  list(@CurrentUser() p: UserPrincipal, @Param() params: IdParamDto, @Query() q: ItemsQueryDto) {
    return this.items.list(p, params.id, q.search, q.category);
  }
}
