import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ZodResponse } from 'nestjs-zod';
import { Public } from '../common/auth/decorators';
import { SensitiveThrottle } from '../common/throttle';
import {
  AnonymousAuthDto,
  AnonymousAuthResponseDto,
  RecoverDto,
  RecoverResponseDto,
  RefreshDto,
  TokenPairDto,
} from '../contract/schemas';
import { AuthService } from './auth.service';

@ApiTags('auth')
@Public()
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('anonymous')
  @SensitiveThrottle()
  @ZodResponse({ status: 201, type: AnonymousAuthResponseDto })
  anonymous(@Body() body: AnonymousAuthDto) {
    return this.auth.anonymous(body.platform, body.deviceName);
  }

  @Post('refresh')
  @ZodResponse({ status: 200, type: TokenPairDto })
  refresh(@Body() body: RefreshDto) {
    return this.auth.refresh(body.refreshToken);
  }

  @Post('recover')
  @SensitiveThrottle()
  @ZodResponse({ status: 200, type: RecoverResponseDto })
  recover(@Body() body: RecoverDto) {
    return this.auth.recover(body.recoveryKey, body.platform, body.deviceName);
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Body() body: RefreshDto): Promise<void> {
    await this.auth.logout(body.refreshToken);
  }
}
