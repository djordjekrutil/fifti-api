import { appImageUrl } from '../common/image-url';
import { Injectable } from '@nestjs/common';
import type { AccessCode, Member, MemberColor, Share } from '../../generated/prisma/client';
import { AuditService } from '../audit/audit.service';
import type { UserPrincipal } from '../common/auth/auth.types';
import { normalizeCode } from '../common/codes';
import { AppError, validation } from '../common/errors';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { bumpShareVersion, lockShare } from '../shares/capacity';
import { ShareViewService } from '../shares/share-view.service';

type CodeWithShare = AccessCode & { share: Share & { members: Member[] }; member: Member | null };

const DISPLAY_NAME_MAX = 40;

@Injectable()
export class JoinService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly views: ShareViewService,
    private readonly audit: AuditService,
  ) {}

  async preview(rawCode: string) {
    const code = await this.findValidCode(this.prisma, rawCode);
    const { share } = code;
    const active = share.members.filter((m) => m.status === 'active');
    return {
      name: share.name,
      subtitle: share.subtitle,
      category: share.category,
      unit: { one: share.unitOne, few: share.unitFew, many: share.unitMany },
      imageUrl: appImageUrl('shares', share.id, share.imageUrl),
      capacity: share.capacity,
      totalPriceMinor: Number(share.totalPriceMinor),
      currency: share.currency,
      memberLimit: share.memberLimit,
      members: active.map((m) => ({ nickname: m.nickname, color: m.color })),
      takenColors: active.map((m) => m.color),
      codeType: code.type,
      reconnectMember: code.member ? { nickname: code.member.nickname, color: code.member.color } : null,
    };
  }

  async join(p: UserPrincipal, rawCode: string, nickname?: string, color?: MemberColor) {
    const memberId = await this.prisma.$transaction(async (tx) => {
      const pre = await this.findValidCode(tx, rawCode);
      await lockShare(tx, pre.shareId); // serializes joins: member limit and colors stay consistent
      const code = await this.findValidCode(tx, rawCode); // re-read under the lock
      const { share } = code;
      const active = share.members.filter((m) => m.status === 'active');
      if (active.some((m) => m.userId === p.userId)) {
        throw new AppError('ALREADY_MEMBER', 'Already a member of this share.', { shareId: share.id });
      }

      let member: Member;
      if (code.type === 'RECONNECT') {
        const target = code.member;
        if (!target || target.shareId !== share.id) throw new AppError('CODE_INVALID', 'Invalid code.');
        if (target.status !== 'active' && active.some((m) => m.color === target.color)) {
          throw new AppError('COLOR_TAKEN', 'Color already taken.', { color: target.color });
        }
        member = await tx.member.update({
          where: { id: target.id },
          data: { userId: p.userId, status: 'active' },
        });
      } else {
        const user = await tx.user.findUniqueOrThrow({ where: { id: p.userId } });
        const name = nickname ?? user.displayName ?? undefined;
        if (!name) throw validation('nickname is required.', { field: 'nickname' });
        if (!color) throw validation('color is required.', { field: 'color' });
        if (share.memberLimit !== null && active.length >= share.memberLimit) {
          throw new AppError('MEMBER_LIMIT_REACHED', 'Member limit reached.', { memberLimit: share.memberLimit });
        }
        if (active.some((m) => m.color === color)) {
          throw new AppError('COLOR_TAKEN', 'Color already taken.', { color });
        }
        member = await tx.member.create({
          data: { shareId: share.id, userId: p.userId, nickname: name, color },
        });
      }

      // A user with no name yet takes the nickname from their first join (the app greets them by it).
      await tx.user.updateMany({
        where: { id: p.userId, displayName: null },
        data: { displayName: member.nickname.slice(0, DISPLAY_NAME_MAX) },
      });
      await tx.accessCode.update({ where: { id: code.id }, data: { usedCount: { increment: 1 } } });
      await bumpShareVersion(tx, share.id);
      await this.audit.log(
        {
          actor: p,
          shareId: share.id,
          entity: 'Member',
          entityId: member.id,
          action: code.type === 'RECONNECT' ? 'reconnect' : 'join',
          diff: { codeId: code.id, nickname: member.nickname, color: member.color },
        },
        tx,
      );
      return member.id;
    });

    const member = await this.prisma.member.findUniqueOrThrow({ where: { id: memberId } });
    const ctx = (await this.views.loadContexts([member.shareId])).get(member.shareId)!;
    const stat = this.views.memberStats(ctx).find((m) => m.id === member.id)!;
    return { shareId: member.shareId, member: stat };
  }

  private async findValidCode(db: Tx | PrismaService, rawCode: string): Promise<CodeWithShare> {
    const normalized = normalizeCode(rawCode);
    const code = await db.accessCode.findUnique({
      where: { code: normalized },
      include: { share: { include: { members: { orderBy: { joinedAt: 'asc' } } } }, member: true },
    });
    const now = Date.now();
    if (!code) throw new AppError('CODE_INVALID', 'Invalid code.');
    if (code.revokedAt) throw new AppError('CODE_REVOKED', 'Code revoked.');
    if (code.expiresAt && code.expiresAt.getTime() < now) throw new AppError('CODE_EXPIRED', 'Code expired.');
    if (code.maxUses !== null && code.usedCount >= code.maxUses) {
      throw new AppError('CODE_EXHAUSTED', 'Code already used up.');
    }
    const { share } = code;
    if (share.status === 'draft' || share.status === 'archived') {
      throw new AppError('SHARE_NOT_ACTIVE', 'Share is not active.');
    }
    if (share.expiresAt && share.expiresAt.getTime() < now) {
      throw new AppError('SHARE_EXPIRED', 'Share has expired.');
    }
    return code;
  }
}
