import { Body, Controller, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ZodResponse } from 'nestjs-zod';
import type { UserPrincipal } from '../common/auth/auth.types';
import { CurrentUser, UserAuth } from '../common/auth/decorators';
import { SensitiveThrottle } from '../common/throttle';
import { JoinDto, JoinPreviewDto, JoinResponseDto, SharePreviewDto } from '../contract/schemas';
import { JoinService } from './join.service';

@ApiTags('join')
@UserAuth()
@SensitiveThrottle()
@Controller('join')
export class JoinController {
  constructor(private readonly join: JoinService) {}

  @Post('preview')
  @ZodResponse({ status: 200, type: SharePreviewDto })
  preview(@Body() body: JoinPreviewDto) {
    return this.join.preview(body.code);
  }

  @Post()
  @ZodResponse({ status: 201, type: JoinResponseDto })
  create(@CurrentUser() p: UserPrincipal, @Body() body: JoinDto) {
    return this.join.join(p, body.code, body.nickname, body.color);
  }
}
