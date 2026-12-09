import { Injectable } from '@nestjs/common';
import type { MemberColor } from '../../generated/prisma/client';
import { AuditService } from '../audit/audit.service';
import type { UserPrincipal } from '../common/auth/auth.types';
import { AppError } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';
import { bumpShareVersion, lockShare } from './capacity';
import { ShareViewService } from './share-view.service';

@Injectable()
export class SharesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly views: ShareViewService,
    private readonly audit: AuditService,
  ) {}

  list(p: UserPrincipal, status: 'active' | 'archived') {
    return this.views.listForUser(p.userId, status);
  }

  /** Version for ETag checks without building the whole view. */
  async version(p: UserPrincipal, shareId: string): Promise<number> {
    await this.views.requireMember(p.userId, shareId);
    const share = await this.prisma.share.findUniqueOrThrow({ where: { id: shareId }, select: { version: true } });
    return share.version;
  }

  async detail(p: UserPrincipal, shareId: string) {
    const member = await this.views.requireMember(p.userId, shareId);
    return this.views.detail(shareId, member);
  }

  async updateMembership(
    p: UserPrincipal,
    shareId: string,
    patch: { archived?: boolean; nickname?: string; color?: MemberColor },
  ) {
    await this.prisma.$transaction(async (tx) => {
      await lockShare(tx, shareId);
      const member = await this.views.requireMember(p.userId, shareId, tx);
      if (patch.color && patch.color !== member.color) {
        const taken = await tx.member.findFirst({
          where: { shareId, status: 'active', color: patch.color, id: { not: member.id } },
        });
        if (taken) throw new AppError('COLOR_TAKEN', 'Color already taken.', { color: patch.color });
      }
      if (patch.nickname !== undefined || patch.color !== undefined) {
        await tx.member.update({
          where: { id: member.id },
          data: { nickname: patch.nickname, color: patch.color },
        });
      }
      if (patch.archived !== undefined) {
        await tx.memberPreference.upsert({
          where: { memberId: member.id },
          create: { memberId: member.id, archived: patch.archived },
          update: { archived: patch.archived },
        });
      }
      await bumpShareVersion(tx, shareId);
      await this.audit.log(
        { actor: p, shareId, entity: 'Member', entityId: member.id, action: 'update_membership', diff: patch },
        tx,
      );
    });
    return this.detail(p, shareId);
  }

  async leave(p: UserPrincipal, shareId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await lockShare(tx, shareId);
      const member = await this.views.requireMember(p.userId, shareId, tx);
      await tx.member.update({ where: { id: member.id }, data: { status: 'left' } });
      await bumpShareVersion(tx, shareId);
      await this.audit.log({ actor: p, shareId, entity: 'Member', entityId: member.id, action: 'leave' }, tx);
    });
  }
}
