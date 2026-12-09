import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ZodResponse } from 'nestjs-zod';
import type { UserPrincipal } from '../common/auth/auth.types';
import { CurrentUser, UserAuth } from '../common/auth/decorators';
import { DeviceDto, IdParamDto, MeDto, PatchMeDto, RecoveryKeyDto } from '../contract/schemas';
import { MeService } from './me.service';

@ApiTags('me')
@UserAuth()
@Controller('me')
export class MeController {
  constructor(private readonly me: MeService) {}

  @Get()
  @ZodResponse({ type: MeDto })
  get(@CurrentUser() p: UserPrincipal) {
    return this.me.get(p);
  }

  @Patch()
  @ZodResponse({ type: MeDto })
  patch(@CurrentUser() p: UserPrincipal, @Body() body: PatchMeDto) {
    return this.me.patch(p, body.displayName);
  }

  @Get('devices')
  @ZodResponse({ type: [DeviceDto] })
  devices(@CurrentUser() p: UserPrincipal) {
    return this.me.devices(p);
  }

  @Delete('devices/:id')
  @HttpCode(204)
  async revoke(@CurrentUser() p: UserPrincipal, @Param() params: IdParamDto): Promise<void> {
    await this.me.revokeDevice(p, params.id);
  }

  @Post('recovery-key/rotate')
  @ZodResponse({ status: 200, type: RecoveryKeyDto })
  rotate(@CurrentUser() p: UserPrincipal) {
    return this.me.rotateRecoveryKey(p);
  }
}
