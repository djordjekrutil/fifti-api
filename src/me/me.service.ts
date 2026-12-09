import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import type { UserPrincipal } from '../common/auth/auth.types';
import { generateRecoveryKey } from '../common/codes';
import { notFound } from '../common/errors';
import { AuthService, userView } from '../auth/auth.service';
import { PrismaService } from '../prisma/prisma.service';
import { ShareViewService } from '../shares/share-view.service';

@Injectable()
export class MeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly views: ShareViewService,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
  ) {}

  async get(p: UserPrincipal) {
    const user = await this.prisma.user.findUnique({ where: { id: p.userId } });
    if (!user) throw notFound('User');
    const active = await this.views.listForUser(p.userId, 'active');
    const all = [...active, ...(await this.views.listForUser(p.userId, 'archived'))];
    // Savings in the currency of the most recently joined share; other currencies are not mixed in.
    const currency = all.at(-1)?.currency ?? 'RSD';
    const savingsMinor = all
      .filter((s) => s.currency === currency)
      .reduce((sum, s) => {
        const mine = s.members.find((m) => m.id === s.me.memberId);
        return sum + (mine?.savingsMinor ?? 0);
      }, 0);
    return {
      ...userView(user),
      totals: {
        activeShares: active.filter((s) => s.status === 'active').length,
        savingsMinor,
        currency,
      },
    };
  }

  async patch(p: UserPrincipal, displayName: string) {
    const user = await this.prisma.user.update({ where: { id: p.userId }, data: { displayName } });
    await this.audit.log({ actor: p, entity: 'User', entityId: user.id, action: 'update', diff: { displayName } });
    return this.get(p);
  }

  async devices(p: UserPrincipal) {
    const devices = await this.prisma.device.findMany({
      where: { userId: p.userId, revokedAt: null },
      orderBy: { lastSeenAt: 'desc' },
    });
    return devices.map((d) => ({
      id: d.id,
      platform: d.platform,
      name: d.name,
      lastSeenAt: d.lastSeenAt.toISOString(),
      createdAt: d.createdAt.toISOString(),
      current: d.id === p.deviceId,
    }));
  }

  async revokeDevice(p: UserPrincipal, deviceId: string): Promise<void> {
    const res = await this.prisma.device.updateMany({
      where: { id: deviceId, userId: p.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (res.count === 0) throw notFound('Device');
    await this.audit.log({ actor: p, entity: 'Device', entityId: deviceId, action: 'revoke' });
  }

  async rotateRecoveryKey(p: UserPrincipal) {
    const recoveryKey = generateRecoveryKey();
    await this.prisma.user.update({
      where: { id: p.userId },
      data: { recoveryKeyHash: this.auth.hashRecoveryKey(recoveryKey) },
    });
    await this.audit.log({ actor: p, entity: 'User', entityId: p.userId, action: 'rotate_recovery_key' });
    return { recoveryKey };
  }
}
