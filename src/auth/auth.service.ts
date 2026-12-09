import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AccessCode, Member, Platform, Share, User } from '../../generated/prisma/client';
import { AuditService } from '../audit/audit.service';
import { generateRecoveryKey, normalizeCode, normalizeCrockford } from '../common/codes';
import { hmacSha256, newRefreshToken, refreshTokenSessionId, sha256 } from '../common/crypto';
import { AppError } from '../common/errors';
import { AppConfig } from '../config/config.module';
import { assertUsableCode } from '../join/code-checks';
import { PrismaService } from '../prisma/prisma.service';
import { bumpShareVersion, lockShare } from '../shares/capacity';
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

  /**
   * Signs a new device in with either the user's recovery key or a one-time RECONNECT code that
   * an admin issued for one of their members (format RC-XXXX-XXXX). Both go in `recoveryKey`.
   */
  async recover(recoveryKey: string, platform: Platform, deviceName?: string) {
    const user = await this.prisma.user.findUnique({
      where: { recoveryKeyHash: this.hashRecoveryKey(recoveryKey) },
    });
    if (!user) {
      // Not 401: this route needs no token, and a 401 would send clients into their refresh flow.
      const code = await this.prisma.accessCode.findUnique({
        where: { code: normalizeCode(recoveryKey) },
        include: { share: true, member: true },
      });
      if (code?.type === 'RECONNECT') return this.recoverWithReconnectCode(code, platform, deviceName);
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
   * A RECONNECT code signs the device in as the user behind its member, so every share of that
   * user comes back. A member that never had a user (or lost it) gets a new user, which also gets
   * a recovery key, returned once.
   */
  private async recoverWithReconnectCode(
    code: AccessCode & { share: Share; member: Member | null },
    platform: Platform,
    deviceName?: string,
  ) {
    assertUsableCode(code);
    const target = code.member;
    if (!target || target.shareId !== code.shareId) throw new AppError('CODE_INVALID', 'Invalid code.');

    let recoveryKey: string | undefined;
    const userId = await this.prisma.$transaction(async (tx) => {
      await lockShare(tx, code.shareId);
      const fresh = await tx.accessCode.findUniqueOrThrow({ where: { id: code.id }, include: { share: true } });
      assertUsableCode(fresh); // re-checked under the lock: one-time codes stay one-time
      const member = await tx.member.findUniqueOrThrow({ where: { id: target.id } });
      let owner = member.userId ? await tx.user.findUnique({ where: { id: member.userId } }) : null;
      if (!owner) {
        recoveryKey = generateRecoveryKey();
        owner = await tx.user.create({
          data: { recoveryKeyHash: this.hashRecoveryKey(recoveryKey), displayName: member.nickname.slice(0, 40) },
        });
      }
      if (member.userId !== owner.id || member.status !== 'active') {
        if (member.status !== 'active') {
          const clash = await tx.member.findFirst({
            where: { shareId: member.shareId, status: 'active', color: member.color, id: { not: member.id } },
          });
          if (clash) throw new AppError('COLOR_TAKEN', 'Color already taken.', { color: member.color });
        }
        await tx.member.update({ where: { id: member.id }, data: { userId: owner.id, status: 'active' } });
        await bumpShareVersion(tx, member.shareId);
      }
      await tx.accessCode.update({ where: { id: code.id }, data: { usedCount: { increment: 1 } } });
      await this.audit.log(
        {
          actor: 'system',
          shareId: member.shareId,
          entity: 'Member',
          entityId: member.id,
          action: 'reconnect_device',
          diff: { codeId: code.id, userId: owner.id, platform, newUser: Boolean(recoveryKey) },
        },
        tx,
      );
      return owner.id;
    });

    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const session = await this.createDevice(user.id, platform, deviceName);
    return { ...session.tokens, user: userView(user), ...(recoveryKey ? { recoveryKey } : {}) };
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
