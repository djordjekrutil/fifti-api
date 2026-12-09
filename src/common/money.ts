/**
 * Money math. All amounts are integer minor units (bigint inside, number at the API edge).
 * The price of one unit is the exact rational totalPriceMinor / capacity; rounding happens
 * once, half-up, at the end of each computation.
 */

/** round_half_up(numerator / denominator) for non-negative numerator and positive denominator. */
export function divRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) throw new RangeError('denominator must be positive');
  if (numerator < 0n) return -divRoundHalfUp(-numerator, denominator);
  return (2n * numerator + denominator) / (2n * denominator);
}

/** Paid cost of `units` units of a package: round_half_up(total × units / capacity). */
export function allocatedCostMinor(totalPriceMinor: bigint, units: bigint, capacity: bigint): bigint {
  return divRoundHalfUp(totalPriceMinor * units, capacity);
}

/** Display-only unit price. */
export function unitCostMinor(totalPriceMinor: bigint, capacity: bigint): bigint {
  return allocatedCostMinor(totalPriceMinor, 1n, capacity);
}

export interface PackageTerms {
  totalPriceMinor: bigint;
  capacity: bigint;
}

export interface UsageMoneyInput {
  quantity: number;
  /** units consumed per piece (item.unitCost snapshot) */
  unitCost: number;
  /** regular price of ONE piece, snapshotted on the usage; null when unknown */
  regularPriceMinor: bigint | null;
}

/** Savings of one usage: regular × qty − round(total × units / capacity). Null without a regular price. */
export function usageSavingsMinor(terms: PackageTerms, usage: UsageMoneyInput): bigint | null {
  if (usage.regularPriceMinor === null) return null;
  const units = BigInt(usage.quantity * usage.unitCost);
  return (
    usage.regularPriceMinor * BigInt(usage.quantity) -
    allocatedCostMinor(terms.totalPriceMinor, units, terms.capacity)
  );
}

export interface MoneyTotals {
  /** Σ regular × qty over usages with a known regular price */
  regularMinor: bigint;
  /** paid share of the package for ALL counted units */
  paidMinor: bigint;
  /** regularMinor − paid share of the PRICED units; null when no usage has a price */
  savingsMinor: bigint | null;
  usageWithoutPrice: number;
  units: number;
}

/**
 * Aggregate from totals, never from rounded per-entry values, so sums never drift.
 * Negative savings stay negative.
 */
export function aggregateMoney(terms: PackageTerms, usages: Iterable<UsageMoneyInput>): MoneyTotals {
  let regular = 0n;
  let pricedUnits = 0n;
  let allUnits = 0n;
  let withoutPrice = 0;
  let pricedCount = 0;
  for (const u of usages) {
    const units = BigInt(u.quantity * u.unitCost);
    allUnits += units;
    if (u.regularPriceMinor === null) {
      withoutPrice += 1;
    } else {
      pricedCount += 1;
      regular += u.regularPriceMinor * BigInt(u.quantity);
      pricedUnits += units;
    }
  }
  return {
    regularMinor: regular,
    paidMinor: allocatedCostMinor(terms.totalPriceMinor, allUnits, terms.capacity),
    savingsMinor:
      pricedCount === 0
        ? null
        : regular - allocatedCostMinor(terms.totalPriceMinor, pricedUnits, terms.capacity),
    usageWithoutPrice: withoutPrice,
    units: Number(allUnits),
  };
}

/** bigint → JSON number. Minor units stay far below 2^53. */
export function toNum(value: bigint): number;
export function toNum(value: bigint | null): number | null;
export function toNum(value: bigint | null | undefined): number | null;
export function toNum(value: bigint | null | undefined): number | null {
  return value === null || value === undefined ? null : Number(value);
}

/** Minor digits per ISO 4217 currency for the currencies we expect; default 2. */
const MINOR_DIGITS: Record<string, number> = { JPY: 0, KRW: 0, HUF: 2, RSD: 2, EUR: 2, USD: 2 };
export function minorDigits(currency: string): number {
  return MINOR_DIGITS[currency.toUpperCase()] ?? 2;
}

/**
 * Parses a human price in major units ("850", "1.250", "1.250,50", "12.5", "1 250,00 RSD")
 * into minor units. A separator followed by exactly one or two trailing digits is decimal,
 * any other separator groups thousands. Returns null for empty or unparseable input.
 */
export function parseMajorToMinor(input: string | number | null | undefined, currency = 'RSD'): bigint | null {
  if (input === null || input === undefined) return null;
  const digits = minorDigits(currency);
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input < 0) return null;
    return BigInt(Math.round(input * 10 ** digits));
  }
  const s = input.replace(/[^\d.,]/g, '');
  if (!/\d/.test(s)) return null;
  const m = /^(.*?)[.,](\d{1,2})$/.exec(s);
  const intPart = (m ? m[1] : s).replace(/[.,]/g, '');
  let frac = m ? m[2] : '';
  if (intPart === '' && frac === '') return null;
  frac = (frac + '00').slice(0, digits);
  return BigInt(intPart || '0') * 10n ** BigInt(digits) + BigInt(frac || '0');
}
