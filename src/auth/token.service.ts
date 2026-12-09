import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { AccessTokenPayload, AdminRoleName } from '../common/auth/auth.types';
import { AppConfig } from '../config/config.module';

@Injectable()
export class TokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: AppConfig,
  ) {}

  userAccessToken(userId: string, deviceId: string): string {
    const payload: AccessTokenPayload = { sub: userId, typ: 'user', sid: deviceId };
    return this.jwt.sign(payload, { expiresIn: this.config.get('ACCESS_TOKEN_TTL_SECONDS') });
  }

  adminAccessToken(adminId: string, sessionId: string, role: AdminRoleName): string {
    const payload: AccessTokenPayload = { sub: adminId, typ: 'admin', sid: sessionId, role };
    return this.jwt.sign(payload, { expiresIn: this.config.get('ACCESS_TOKEN_TTL_SECONDS') });
  }
}
