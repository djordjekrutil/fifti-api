import { appImageUrl } from '../common/image-url';
import { Injectable } from '@nestjs/common';
import type { UserPrincipal } from '../common/auth/auth.types';
import { aggregateMoney } from '../common/money';
import type { StatsView } from '../contract/schemas';
import { PrismaService } from '../prisma/prisma.service';
import { termsOf, unitsOf } from '../shares/share-math';
import { ShareViewService } from '../shares/share-view.service';

const DAY = 24 * 60 * 60 * 1000;

const startOfUtcDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
/** Monday 00:00 UTC of the week containing d. */
const startOfUtcWeek = (d: Date) => {
  const day = startOfUtcDay(d);
  const dow = (day.getUTCDay() + 6) % 7;
  return new Date(day.getTime() - dow * DAY);
};

export type Period = 'week' | 'month' | 'all';

/** Buckets: days for week, ISO weeks (Monday, UTC) for month and all. */
export function bucketStarts(period: Period, now: Date, shareStart: Date): Date[] {
  if (period === 'week') {
    const today = startOfUtcDay(now);
    return Array.from({ length: 7 }, (_, i) => new Date(today.getTime() - (6 - i) * DAY));
  }
  const thisWeek = startOfUtcWeek(now);
  const first =
    period === 'month'
      ? new Date(thisWeek.getTime() - 4 * 7 * DAY)
      : startOfUtcWeek(shareStart.getTime() < now.getTime() ? shareStart : now);
  const out: Date[] = [];
  for (let t = first.getTime(); t <= thisWeek.getTime(); t += 7 * DAY) out.push(new Date(t));
  return out.slice(-104); // two years of weeks at most
}

@Injectable()
export class StatsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly views: ShareViewService,
  ) {}

  async get(p: UserPrincipal, shareId: string, period: Period): Promise<StatsView> {
    await this.views.requireMember(p.userId, shareId);
    const ctx = (await this.views.loadContexts([shareId])).get(shareId)!;
    const { share } = ctx;
    const now = new Date();
    const starts = bucketStarts(period, now, share.startsAt);
    const from = period === 'all' ? new Date(0) : starts[0];

    const usages = await this.prisma.usage.findMany({
      where: { shareId, deletedAt: null, usedAt: { gte: from } },
      select: { memberId: true, itemId: true, quantity: true, unitCost: true, regularPriceMinor: true, usedAt: true },
    });
    const money = aggregateMoney(termsOf(share), usages);

    const memberIds = this.views.memberStats(ctx).map((m) => m.id);
    const usedBy = new Map<string, number>(memberIds.map((id) => [id, 0]));
    for (const u of usages) usedBy.set(u.memberId, (usedBy.get(u.memberId) ?? 0) + unitsOf(u));

    const buckets = starts.map((start, i) => {
      const end = starts[i + 1]?.getTime() ?? Number.POSITIVE_INFINITY;
      const inBucket = usages.filter((u) => u.usedAt.getTime() >= start.getTime() && u.usedAt.getTime() < end);
      return {
        start: start.toISOString(),
        perMember: memberIds.map((memberId) => ({
          memberId,
          used: inBucket.filter((u) => u.memberId === memberId).reduce((s, u) => s + unitsOf(u), 0),
        })),
      };
    });

    const itemCounts = new Map<string, number>();
    for (const u of usages) if (u.itemId) itemCounts.set(u.itemId, (itemCounts.get(u.itemId) ?? 0) + u.quantity);
    const top = [...itemCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
    const items = await this.prisma.item.findMany({ where: { id: { in: top.map(([id]) => id) } } });

    return {
      totals: {
        regularMinor: Number(money.regularMinor),
        paidMinor: Number(money.paidMinor),
        savingsMinor: Number(money.savingsMinor ?? 0n),
        currency: share.currency,
      },
      distribution: ctx.members
        .filter((m) => usedBy.has(m.id))
        .map((m) => ({ memberId: m.id, used: usedBy.get(m.id) ?? 0, entitlement: m.entitlement })),
      buckets,
      topItems: top.flatMap(([itemId, count]) => {
        const item = items.find((i) => i.id === itemId);
        return item ? [{ itemId, name: item.name, imageUrl: appImageUrl('items', itemId, item.imageUrl), count }] : [];
      }),
      forecast: ctx.forecast,
      expiresAt: share.expiresAt?.toISOString() ?? null,
    };
  }
}
