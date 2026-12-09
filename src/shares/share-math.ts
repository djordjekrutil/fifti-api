import { aggregateMoney, MoneyTotals, PackageTerms, unitCostMinor } from '../common/money';

export interface UsageRow {
  memberId: string;
  quantity: number;
  unitCost: number;
  regularPriceMinor: bigint | null;
  usedAt: Date;
  itemId: string | null;
}

export interface ShareTermsRow {
  capacity: number;
  totalPriceMinor: bigint;
}

export interface ShareNumbers {
  used: number;
  remaining: number;
  totals: MoneyTotals;
  perMember: Map<string, MoneyTotals>;
  unitCostMinor: bigint;
}

export const termsOf = (share: ShareTermsRow): PackageTerms => ({
  totalPriceMinor: share.totalPriceMinor,
  capacity: BigInt(share.capacity),
});

export const unitsOf = (u: { quantity: number; unitCost: number }) => u.quantity * u.unitCost;

/** Everything money/capacity-related about one share, from its non-deleted usages. */
export function computeShareNumbers(share: ShareTermsRow, usages: UsageRow[]): ShareNumbers {
  const terms = termsOf(share);
  const byMember = new Map<string, UsageRow[]>();
  for (const u of usages) {
    const list = byMember.get(u.memberId) ?? [];
    list.push(u);
    byMember.set(u.memberId, list);
  }
  const perMember = new Map<string, MoneyTotals>();
  for (const [memberId, list] of byMember) perMember.set(memberId, aggregateMoney(terms, list));
  const totals = aggregateMoney(terms, usages);
  return {
    used: totals.units,
    remaining: share.capacity - totals.units,
    totals,
    perMember,
    unitCostMinor: unitCostMinor(terms.totalPriceMinor, terms.capacity),
  };
}
