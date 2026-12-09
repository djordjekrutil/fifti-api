import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Prisma, Usage } from '../../generated/prisma/client';
import type { AdminPrincipal } from '../common/auth/auth.types';
import { notFound } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';
import { ShareViewService } from '../shares/share-view.service';
import { UsageWriter } from '../usages/usage-writer.service';
import { afterCursor, encodeCursor } from '../usages/usages.service';
import { AdminSharesService } from './admin-shares.service';

const itemSelect = { select: { id: true, name: true, imageUrl: true } } as const;

@Injectable()
export class AdminUsagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly views: ShareViewService,
    private readonly writer: UsageWriter,
    private readonly shares: AdminSharesService,
  ) {}

  private async adminView(usageId: string) {
    const u = await this.prisma.usage.findUniqueOrThrow({ where: { id: usageId }, include: { item: itemSelect, share: true } });
    return {
      ...this.views.usageView(u, u.share, null),
      canEdit: true,
      deletedAt: u.deletedAt?.toISOString() ?? null,
      createdByAdminId: u.createdByAdminId,
    };
  }

  async list(
    shareId: string,
    q: { memberId?: string; itemId?: string; from?: string; to?: string; includeDeleted: boolean; cursor?: string; limit: number },
  ) {
    const share = await this.prisma.share.findUnique({ where: { id: shareId } });
    if (!share) throw notFound('Share');
    const where: Prisma.UsageWhereInput = {
      shareId,
      ...(q.includeDeleted ? {} : { deletedAt: null }),
      ...(q.memberId ? { memberId: q.memberId } : {}),
      ...(q.itemId ? { itemId: q.itemId } : {}),
      ...(q.from || q.to
        ? { usedAt: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lt: new Date(q.to) } : {}) } }
        : {}),
      ...afterCursor(q.cursor),
    };
    const rows = await this.prisma.usage.findMany({
      where,
      include: { item: itemSelect },
      orderBy: [{ usedAt: 'desc' }, { id: 'desc' }],
      take: q.limit + 1,
    });
    const page = rows.slice(0, q.limit);
    return {
      items: page.map((u) => ({
        ...this.views.usageView(u, share, null),
        canEdit: true,
        deletedAt: u.deletedAt?.toISOString() ?? null,
        createdByAdminId: u.createdByAdminId,
      })),
      nextCursor: rows.length > q.limit ? encodeCursor(page[page.length - 1]) : null,
    };
  }

  async create(admin: AdminPrincipal, shareId: string, input: { memberId: string; itemId?: string; quantity: number; usedAt?: string }) {
    const { usageId } = await this.writer.create({
      actor: admin,
      shareId,
      memberId: input.memberId,
      createdByMemberId: null,
      clientId: randomUUID(),
      itemId: input.itemId,
      quantity: input.quantity,
      usedAt: input.usedAt,
    });
    return { usage: await this.adminView(usageId), share: await this.shares.adminShare(shareId) };
  }

  async update(admin: AdminPrincipal, usageId: string, input: { itemId?: string | null; quantity?: number; usedAt?: string; version?: number }) {
    const u = await this.writer.update({ actor: admin, usageId, ...input, authorize: async () => {} });
    return { usage: await this.adminView(u.id), share: await this.shares.adminShare(u.shareId) };
  }

  async remove(admin: AdminPrincipal, usageId: string) {
    const u: Usage = await this.writer.remove(admin, usageId, async () => {});
    return { usage: await this.adminView(u.id), share: await this.shares.adminShare(u.shareId) };
  }
}
