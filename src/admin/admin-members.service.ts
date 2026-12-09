import { Injectable } from '@nestjs/common';
import type { MemberColor, MemberStatus } from '../../generated/prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AdminPrincipal } from '../common/auth/auth.types';
import { AppError, notFound } from '../common/errors';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { bumpShareVersion, lockShare } from '../shares/capacity';
import { ShareViewService } from '../shares/share-view.service';

@Injectable()
export class AdminMembersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly views: ShareViewService,
    private readonly audit: AuditService,
  ) {}

  async list(shareId: string) {
    const ctx = (await this.views.loadContexts([shareId])).get(shareId);
    if (!ctx) throw notFound('Share');
    return ctx.members.map((m) => {
      const t = ctx.numbers.perMember.get(m.id);
      return {
        id: m.id,
        shareId: m.shareId,
        userId: m.userId,
        nickname: m.nickname,
        color: m.color,
        status: m.status,
        entitlement: m.entitlement,
        joinedAt: m.joinedAt.toISOString(),
        used: t?.units ?? 0,
        savingsMinor: t?.savingsMinor === null || t === undefined ? null : Number(t.savingsMinor),
        paidMinor: Number(t?.paidMinor ?? 0n),
        regularMinor: Number(t?.regularMinor ?? 0n),
      };
    });
  }

  private async assertColorFree(tx: Tx, shareId: string, color: MemberColor, exceptId?: string) {
    const taken = await tx.member.findFirst({
      where: { shareId, color, status: 'active', ...(exceptId ? { id: { not: exceptId } } : {}) },
    });
    if (taken) throw new AppError('COLOR_TAKEN', 'Color already taken.', { color });
  }

  /** Pre-creates a member without a user, e.g. to hand out a RECONNECT code. */
  async create(admin: AdminPrincipal, shareId: string, input: { nickname: string; color: MemberColor; entitlement?: number | null }) {
    const id = await this.prisma.$transaction(async (tx) => {
      const share = await lockShare(tx, shareId);
      const full = await tx.share.findUniqueOrThrow({ where: { id: share.id } });
      const active = await tx.member.count({ where: { shareId, status: 'active' } });
      if (full.memberLimit !== null && active >= full.memberLimit) {
        throw new AppError('MEMBER_LIMIT_REACHED', 'Member limit reached.');
      }
      await this.assertColorFree(tx, shareId, input.color);
      const m = await tx.member.create({
        data: { shareId, nickname: input.nickname, color: input.color, entitlement: input.entitlement ?? null },
      });
      await bumpShareVersion(tx, shareId);
      await this.audit.log({ actor: admin, shareId, entity: 'Member', entityId: m.id, action: 'create', diff: input }, tx);
      return m.id;
    });
    return (await this.list(shareId)).find((m) => m.id === id)!;
  }

  async update(
    admin: AdminPrincipal,
    memberId: string,
    input: { nickname?: string; color?: MemberColor; entitlement?: number | null; status?: MemberStatus },
  ) {
    const found = await this.prisma.member.findUnique({ where: { id: memberId } });
    if (!found) throw notFound('Member');
    await this.prisma.$transaction(async (tx) => {
      await lockShare(tx, found.shareId);
      const member = await tx.member.findUniqueOrThrow({ where: { id: memberId } });
      const becomesActive = (input.status ?? member.status) === 'active';
      const color = input.color ?? member.color;
      if (becomesActive && (input.color || input.status === 'active')) {
        await this.assertColorFree(tx, member.shareId, color, member.id);
      }
      if (input.status === 'active' && member.status !== 'active' && member.userId) {
        const other = await tx.member.findFirst({
          where: { shareId: member.shareId, userId: member.userId, status: 'active', id: { not: member.id } },
        });
        if (other) throw new AppError('ALREADY_MEMBER', 'This person already has an active member here.');
      }
      await tx.member.update({
        where: { id: memberId },
        data: { nickname: input.nickname, color: input.color, entitlement: input.entitlement, status: input.status },
      });
      await bumpShareVersion(tx, member.shareId);
      await this.audit.log(
        {
          actor: admin,
          shareId: member.shareId,
          entity: 'Member',
          entityId: member.id,
          action: 'update',
          diff: { before: { nickname: member.nickname, color: member.color, entitlement: member.entitlement, status: member.status }, after: input },
        },
        tx,
      );
    });
    return (await this.list(found.shareId)).find((m) => m.id === memberId)!;
  }
}
