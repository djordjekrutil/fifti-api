import { Injectable } from '@nestjs/common';
import type { Usage } from '../../generated/prisma/client';
import type { UserPrincipal } from '../common/auth/auth.types';
import { AppError, forbidden, notFound, validation } from '../common/errors';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { ShareViewService } from '../shares/share-view.service';
import { UsageWriter } from './usage-writer.service';

export function encodeCursor(u: { usedAt: Date; id: string }): string {
  return Buffer.from(`${u.usedAt.toISOString()}|${u.id}`).toString('base64url');
}

export function decodeCursor(cursor: string): { usedAt: Date; id: string } {
  const [iso, id] = Buffer.from(cursor, 'base64url').toString().split('|');
  const usedAt = new Date(iso);
  if (!id || Number.isNaN(usedAt.getTime())) throw validation('Invalid cursor.', { field: 'cursor' });
  return { usedAt, id };
}

/** Newest-first keyset pagination condition. */
export const afterCursor = (cursor?: string) => {
  if (!cursor) return {};
  const c = decodeCursor(cursor);
  return { OR: [{ usedAt: { lt: c.usedAt } }, { usedAt: c.usedAt, id: { lt: c.id } }] };
};

@Injectable()
export class UsagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly views: ShareViewService,
    private readonly writer: UsageWriter,
  ) {}

  async list(p: UserPrincipal, shareId: string, q: { memberId?: string; cursor?: string; limit: number }) {
    const me = await this.views.requireMember(p.userId, shareId);
    const share = await this.prisma.share.findUniqueOrThrow({ where: { id: shareId } });
    const rows = await this.prisma.usage.findMany({
      where: { shareId, deletedAt: null, ...(q.memberId ? { memberId: q.memberId } : {}), ...afterCursor(q.cursor) },
      include: { item: { select: { id: true, name: true, imageUrl: true } } },
      orderBy: [{ usedAt: 'desc' }, { id: 'desc' }],
      take: q.limit + 1,
    });
    const page = rows.slice(0, q.limit);
    return {
      items: page.map((u) => this.views.usageView(u, share, me.id)),
      nextCursor: rows.length > q.limit ? encodeCursor(page[page.length - 1]) : null,
    };
  }

  async create(
    p: UserPrincipal,
    shareId: string,
    body: { clientId: string; itemId?: string; quantity: number; usedAt?: string; forMemberId?: string },
  ) {
    const me = await this.views.requireMember(p.userId, shareId);
    let target = me.id;
    if (body.forMemberId && body.forMemberId !== me.id) {
      const share = await this.prisma.share.findUniqueOrThrow({ where: { id: shareId } });
      if (!share.allowLogForOthers) throw forbidden('This share does not allow recording for others.');
      target = body.forMemberId;
    }
    const { usageId, replayed } = await this.writer.create({
      actor: p,
      shareId,
      memberId: target,
      createdByMemberId: me.id,
      clientId: body.clientId,
      itemId: body.itemId,
      quantity: body.quantity,
      usedAt: body.usedAt,
    });
    return { ...(await this.envelope(p, usageId)), replayed };
  }

  async update(
    p: UserPrincipal,
    usageId: string,
    body: { itemId?: string | null; quantity?: number; usedAt?: string; version: number },
  ) {
    await this.writer.update({ actor: p, usageId, ...body, authorize: this.authorizer(p) });
    return this.envelope(p, usageId);
  }

  async remove(p: UserPrincipal, usageId: string) {
    const usage = await this.writer.remove(p, usageId, this.authorizer(p));
    const me = await this.views.requireMember(p.userId, usage.shareId);
    return { share: await this.views.summary(usage.shareId, me) };
  }

  /** A member edits or deletes usages they created or that are theirs. */
  private authorizer(p: UserPrincipal) {
    return async (usage: Usage, tx: Tx) => {
      const me = await tx.member.findFirst({ where: { shareId: usage.shareId, userId: p.userId, status: 'active' } });
      if (!me) throw notFound('Usage');
      if (usage.createdByMemberId !== me.id && usage.memberId !== me.id) {
        throw new AppError('FORBIDDEN', 'Only the creator or the owner can change this usage.');
      }
    };
  }

  private async envelope(p: UserPrincipal, usageId: string) {
    const usage = await this.prisma.usage.findUniqueOrThrow({
      where: { id: usageId },
      include: { item: { select: { id: true, name: true, imageUrl: true } } },
    });
    const me = await this.views.requireMember(p.userId, usage.shareId);
    const share = await this.views.summary(usage.shareId, me);
    const shareRow = await this.prisma.share.findUniqueOrThrow({ where: { id: usage.shareId } });
    return { usage: this.views.usageView(usage, shareRow, me.id), share };
  }
}
