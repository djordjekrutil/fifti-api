import { Injectable } from '@nestjs/common';
import type { Item } from '../../generated/prisma/client';
import type { UserPrincipal } from '../common/auth/auth.types';
import { appImageUrl } from '../common/image-url';
import { toNum } from '../common/money';
import type { ItemView } from '../contract/schemas';
import { PrismaService } from '../prisma/prisma.service';
import { ShareViewService } from '../shares/share-view.service';

export function itemView(item: Item, myCount = 0, totalCount = 0): ItemView {
  return {
    id: item.id,
    name: item.name,
    description: item.description,
    category: item.category,
    imageUrl: appImageUrl('items', item.id, item.imageUrl),
    regularPriceMinor: toNum(item.regularPriceMinor),
    unitCost: item.unitCost,
    available: item.available,
    myCount,
    totalCount,
  };
}

@Injectable()
export class ItemsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly views: ShareViewService,
  ) {}

  async list(p: UserPrincipal, shareId: string, search?: string, category?: string) {
    const member = await this.views.requireMember(p.userId, shareId);
    const [items, counts] = await Promise.all([
      this.prisma.item.findMany({
        where: { shareId, available: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      }),
      this.prisma.usage.groupBy({
        by: ['itemId', 'memberId'],
        where: { shareId, deletedAt: null, itemId: { not: null } },
        _sum: { quantity: true },
      }),
    ]);
    const mine = new Map<string, number>();
    const total = new Map<string, number>();
    for (const c of counts) {
      const n = c._sum.quantity ?? 0;
      total.set(c.itemId!, (total.get(c.itemId!) ?? 0) + n);
      if (c.memberId === member.id) mine.set(c.itemId!, (mine.get(c.itemId!) ?? 0) + n);
    }
    const all = items.map((i) => itemView(i, mine.get(i.id) ?? 0, total.get(i.id) ?? 0));
    const categories = [...new Set(items.map((i) => i.category).filter((c): c is string => Boolean(c)))];

    const needle = search?.toLocaleLowerCase('sr');
    const filtered = all.filter(
      (i) =>
        (!needle || i.name.toLocaleLowerCase('sr').includes(needle) ||
          (i.description ?? '').toLocaleLowerCase('sr').includes(needle)) &&
        (!category || i.category === category),
    );
    const frequent = all
      .filter((i) => i.totalCount > 0)
      .sort((a, b) => b.myCount - a.myCount || b.totalCount - a.totalCount)
      .slice(0, 6);
    return { categories, frequent, items: filtered };
  }
}
