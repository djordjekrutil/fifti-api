import { appImageUrl } from '../common/image-url';
import { Injectable } from '@nestjs/common';
import type { Item, Member, Share, Usage } from '../../generated/prisma/client';
import { notFound } from '../common/errors';
import { computeForecast, Forecast } from '../common/forecast';
import { toNum, usageSavingsMinor } from '../common/money';
import type {
  ShareDetailView,
  ShareSummaryView,
  UsageView,
} from '../contract/schemas';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { computeShareNumbers, ShareNumbers, termsOf, UsageRow, unitsOf } from './share-math';

type MemberWithPref = Member & { preference: { archived: boolean } | null };
type UsageWithItem = Usage & { item: Pick<Item, 'id' | 'name' | 'imageUrl'> | null };

const usageRowSelect = {
  shareId: true,
  memberId: true,
  quantity: true,
  unitCost: true,
  regularPriceMinor: true,
  usedAt: true,
  itemId: true,
} as const;

export function shareDisplayStatus(
  share: Pick<Share, 'status' | 'expiresAt'>,
  archivedForMe: boolean,
  now = new Date(),
): ShareSummaryView['status'] {
  if (archivedForMe || share.status === 'archived') return 'archived';
  if (share.status === 'completed') return 'completed';
  if (share.expiresAt && share.expiresAt.getTime() < now.getTime()) return 'expired';
  return 'active';
}

/** Builds the contract views (ShareSummary, ShareDetail, Usage) from database rows. */
@Injectable()
export class ShareViewService {
  constructor(private readonly prisma: PrismaService) {}

  /** The caller's active member in a share; NOT_FOUND hides shares the caller is not in. */
  async requireMember(userId: string, shareId: string, db: Tx | PrismaService = this.prisma) {
    const member = await db.member.findFirst({
      where: { shareId, userId, status: 'active' },
      include: { preference: true },
    });
    if (!member) throw notFound('Share');
    return member;
  }

  async listForUser(userId: string, status: 'active' | 'archived'): Promise<ShareSummaryView[]> {
    const mine = await this.prisma.member.findMany({
      where: { userId, status: 'active', share: { status: { not: 'draft' } } },
      include: { preference: true },
      orderBy: { joinedAt: 'asc' },
    });
    const ctx = await this.loadContexts(mine.map((m) => m.shareId));
    // "archived" = archived by me, or archived globally by an admin
    return mine
      .map((m) => this.toSummary(ctx.get(m.shareId)!, m))
      .filter((s) => (s.status === 'archived') === (status === 'archived'));
  }

  async summary(shareId: string, viewer: MemberWithPref, db: Tx | PrismaService = this.prisma) {
    const ctx = (await this.loadContexts([shareId], db)).get(shareId);
    if (!ctx) throw notFound('Share');
    return this.toSummary(ctx, viewer);
  }

  async detail(shareId: string, viewer: MemberWithPref): Promise<ShareDetailView> {
    const ctx = (await this.loadContexts([shareId])).get(shareId);
    if (!ctx) throw notFound('Share');
    const summary = this.toSummary(ctx, viewer);
    const recent = await this.prisma.usage.findMany({
      where: { shareId, deletedAt: null },
      include: { item: { select: { id: true, name: true, imageUrl: true } } },
      orderBy: [{ usedAt: 'desc' }, { id: 'desc' }],
      take: 5,
    });
    const { share, numbers } = ctx;
    return {
      ...summary,
      totalPriceMinor: Number(share.totalPriceMinor),
      unitCostMinor: Number(numbers.unitCostMinor),
      regularUnitPriceMinor: toNum(share.regularUnitPriceMinor),
      allowLogForOthers: share.allowLogForOthers,
      forecast: ctx.forecast,
      totals: {
        regularMinor: Number(numbers.totals.regularMinor),
        paidMinor: Number(numbers.totals.paidMinor),
        savingsMinor: Number(numbers.totals.savingsMinor ?? 0n),
        usageWithoutPrice: numbers.totals.usageWithoutPrice,
      },
      recentUsages: recent.map((u) => this.usageView(u, share, viewer.id)),
    };
  }

  usageView(
    u: UsageWithItem,
    share: Pick<Share, 'totalPriceMinor' | 'capacity'>,
    viewerMemberId: string | null,
  ): UsageView {
    const savings = usageSavingsMinor(termsOf(share), u);
    return {
      id: u.id,
      clientId: u.clientId,
      shareId: u.shareId,
      memberId: u.memberId,
      createdByMemberId: u.createdByMemberId,
      item: u.item ? { id: u.item.id, name: u.item.name, imageUrl: appImageUrl('items', u.item.id, u.item.imageUrl) } : null,
      quantity: u.quantity,
      usedAt: u.usedAt.toISOString(),
      regularPriceMinor: toNum(u.regularPriceMinor),
      savingsMinor: toNum(savings),
      createdAt: u.createdAt.toISOString(),
      updatedAt: u.updatedAt.toISOString(),
      version: u.version,
      canEdit:
        u.deletedAt === null &&
        viewerMemberId !== null &&
        (u.createdByMemberId === viewerMemberId || u.memberId === viewerMemberId),
    };
  }

  /** Shares + members + usage rows for several shares in three queries. */
  async loadContexts(shareIds: string[], db: Tx | PrismaService = this.prisma) {
    const result = new Map<string, ShareContext>();
    if (shareIds.length === 0) return result;
    const [shares, members, usages] = await Promise.all([
      db.share.findMany({ where: { id: { in: shareIds } } }),
      db.member.findMany({ where: { shareId: { in: shareIds } }, orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }] }),
      db.usage.findMany({ where: { shareId: { in: shareIds }, deletedAt: null }, select: usageRowSelect }),
    ]);
    const now = new Date();
    for (const share of shares) {
      const rows: UsageRow[] = usages.filter((u) => u.shareId === share.id);
      const numbers = computeShareNumbers(share, rows);
      result.set(share.id, {
        share,
        members: members.filter((m) => m.shareId === share.id),
        numbers,
        forecast: computeForecast({
          now,
          remaining: numbers.remaining,
          usages: rows.map((r) => ({ usedAt: r.usedAt, units: unitsOf(r) })),
        }),
      });
    }
    return result;
  }

  memberStats(ctx: ShareContext) {
    return ctx.members
      .filter((m) => m.status === 'active' || ctx.numbers.perMember.has(m.id))
      .map((m) => {
        const t = ctx.numbers.perMember.get(m.id);
        return {
          id: m.id,
          nickname: m.nickname,
          color: m.color,
          status: m.status,
          used: t?.units ?? 0,
          savingsMinor: toNum(t?.savingsMinor ?? null),
          entitlement: m.entitlement,
        };
      });
  }

  toSummary(ctx: ShareContext, viewer: MemberWithPref): ShareSummaryView {
    const { share, numbers } = ctx;
    return {
      id: share.id,
      name: share.name,
      subtitle: share.subtitle,
      category: share.category,
      unit: { one: share.unitOne, few: share.unitFew, many: share.unitMany },
      imageUrl: appImageUrl('shares', share.id, share.imageUrl),
      capacity: share.capacity,
      used: numbers.used,
      remaining: numbers.remaining,
      status: shareDisplayStatus(share, Boolean(viewer.preference?.archived)),
      expiresAt: share.expiresAt?.toISOString() ?? null,
      members: this.memberStats(ctx),
      me: { memberId: viewer.id },
      savingsMinor: toNum(numbers.totals.savingsMinor),
      currency: share.currency,
      version: share.version,
    };
  }
}

export interface ShareContext {
  share: Share;
  members: Member[];
  numbers: ShareNumbers;
  forecast: Forecast | null;
}
