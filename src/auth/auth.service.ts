import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Platform, User } from '../../generated/prisma/client';
import { AuditService } from '../audit/audit.service';
import { generateRecoveryKey, normalizeCode, normalizeCrockford } from '../common/codes';
import { hmacSha256, newRefreshToken, refreshTokenSessionId, sha256 } from '../common/crypto';
import { AppError } from '../common/errors';
import { AppConfig } from '../config/config.module';
import { PrismaService } from '../prisma/prisma.service';
import { TokenService } from './token.service';

const DAY = 24 * 60 * 60 * 1000;

export const userView = (u: User) => ({
  id: u.id,
  displayName: u.displayName,
  createdAt: u.createdAt.toISOString(),
});

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly config: AppConfig,
    private readonly audit: AuditService,
  ) {}

  hashRecoveryKey(key: string): string {
    return hmacSha256(this.config.get('RECOVERY_KEY_PEPPER'), normalizeCrockford(key));
  }

  async anonymous(platform: Platform, deviceName?: string) {
    const recoveryKey = generateRecoveryKey();
    const user = await this.prisma.user.create({
      data: { recoveryKeyHash: this.hashRecoveryKey(recoveryKey) },
    });
    const session = await this.createDevice(user.id, platform, deviceName);
    await this.audit.log({
      actor: { kind: 'user', userId: user.id, deviceId: session.deviceId },
      entity: 'User',
      entityId: user.id,
      action: 'create',
      diff: { platform },
    });
    return { ...session.tokens, user: userView(user), recoveryKey };
  }

  async recover(recoveryKey: string, platform: Platform, deviceName?: string) {
    const user = await this.prisma.user.findUnique({
      where: { recoveryKeyHash: this.hashRecoveryKey(recoveryKey) },
    });
    if (!user) {
      // Not 401: this route needs no token, and a 401 would send clients into their refresh flow.
      const code = await this.prisma.accessCode.findUnique({ where: { code: normalizeCode(recoveryKey) }, select: { type: true } });
      if (code) {
        throw new AppError('NOT_A_RECOVERY_KEY', 'This is a share code, not a recovery key. Join with it instead.', {
          codeType: code.type,
        });
      }
      throw new AppError('RECOVERY_KEY_INVALID', 'Unknown recovery key.');
    }
    const session = await this.createDevice(user.id, platform, deviceName);
    await this.audit.log({
      actor: { kind: 'user', userId: user.id, deviceId: session.deviceId },
      entity: 'Device',
      entityId: session.deviceId,
      action: 'recover',
      diff: { platform },
    });
    return { ...session.tokens, user: userView(user) };
  }

  /**
   * Rotating refresh tokens. Presenting an old (already rotated) token for a live device
   * means it leaked: the device is revoked.
   */
  async refresh(refreshToken: string) {
    const deviceId = refreshTokenSessionId(refreshToken);
    const device = deviceId ? await this.prisma.device.findUnique({ where: { id: deviceId } }) : null;
    if (!device || device.revokedAt) throw new AppError('UNAUTHENTICATED', 'Invalid refresh token.');
    if (device.refreshTokenHash !== sha256(refreshToken)) {
      await this.prisma.device.update({ where: { id: device.id }, data: { revokedAt: new Date() } });
      await this.audit.log({
        actor: 'system',
        entity: 'Device',
        entityId: device.id,
        action: 'revoke_reused_refresh_token',
      });
      throw new AppError('UNAUTHENTICATED', 'Refresh token reused; device signed out.');
    }
    if (device.lastSeenAt.getTime() + this.config.get('DEVICE_REFRESH_TTL_DAYS') * DAY < Date.now()) {
      throw new AppError('TOKEN_EXPIRED', 'Session expired.');
    }
    const next = newRefreshToken(device.id);
    await this.prisma.device.update({
      where: { id: device.id },
      data: { refreshTokenHash: sha256(next), lastSeenAt: new Date() },
    });
    return { accessToken: this.tokens.userAccessToken(device.userId, device.id), refreshToken: next };
  }

  async logout(refreshToken: string): Promise<void> {
    const deviceId = refreshTokenSessionId(refreshToken);
    if (!deviceId) return;
    await this.prisma.device.updateMany({
      where: { id: deviceId, refreshTokenHash: sha256(refreshToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private async createDevice(userId: string, platform: Platform, name?: string) {
    const deviceId = randomUUID();
    const refreshToken = newRefreshToken(deviceId);
    await this.prisma.device.create({
      data: { id: deviceId, userId, platform, name: name ?? null, refreshTokenHash: sha256(refreshToken) },
    });
    return {
      deviceId,
      tokens: { accessToken: this.tokens.userAccessToken(userId, deviceId), refreshToken },
    };
  }
}
