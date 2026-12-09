import {
  aggregateMoney,
  allocatedCostMinor,
  divRoundHalfUp,
  parseMajorToMinor,
  unitCostMinor,
  usageSavingsMinor,
} from './money';

const terms = { totalPriceMinor: 5_000_000n, capacity: 90n }; // 50.000,00 RSD for 90 meals

describe('divRoundHalfUp', () => {
  it.each([
    [5n, 2n, 3n],
    [4n, 2n, 2n],
    [1n, 3n, 0n],
    [2n, 3n, 1n],
    [-5n, 2n, -3n],
    [0n, 7n, 0n],
  ])('%p / %p = %p', (n, d, expected) => expect(divRoundHalfUp(n, d)).toBe(expected));

  it('rejects non-positive denominators', () => expect(() => divRoundHalfUp(1n, 0n)).toThrow(RangeError));
});

describe('allocated cost (5.000.000 / 90)', () => {
  it.each([
    [1n, 55_556n], // 55.555,5… rounds up
    [2n, 111_111n],
    [47n, 2_611_111n],
    [89n, 4_944_444n],
    [90n, 5_000_000n], // whole package costs exactly the price, no drift
  ])('%p units → %p', (units, expected) => expect(allocatedCostMinor(terms.totalPriceMinor, units, terms.capacity)).toBe(expected));

  it('unit cost is the display value', () => expect(unitCostMinor(5_000_000n, 90n)).toBe(55_556n));
});

describe('usage savings', () => {
  it('regular × qty − allocated cost', () => {
    expect(usageSavingsMinor(terms, { quantity: 1, unitCost: 1, regularPriceMinor: 89_000n })).toBe(33_444n);
    expect(usageSavingsMinor(terms, { quantity: 2, unitCost: 1, regularPriceMinor: 89_000n })).toBe(178_000n - 111_111n);
  });

  it('negative savings stay negative', () => {
    expect(usageSavingsMinor(terms, { quantity: 1, unitCost: 1, regularPriceMinor: 39_000n })).toBe(-16_556n);
  });

  it('null without a regular price', () => {
    expect(usageSavingsMinor(terms, { quantity: 1, unitCost: 1, regularPriceMinor: null })).toBeNull();
  });

  it('items worth several units cost several units', () => {
    expect(usageSavingsMinor(terms, { quantity: 1, unitCost: 2, regularPriceMinor: 150_000n })).toBe(150_000n - 111_111n);
  });
});

describe('aggregateMoney', () => {
  it('computes from totals, not from rounded entries', () => {
    const usages = Array.from({ length: 90 }, () => ({ quantity: 1, unitCost: 1, regularPriceMinor: 85_000n }));
    const t = aggregateMoney(terms, usages);
    expect(t.paidMinor).toBe(5_000_000n); // 90 × 55.556 would be 5.000.040
    expect(t.regularMinor).toBe(7_650_000n);
    expect(t.savingsMinor).toBe(2_650_000n);
    expect(t.units).toBe(90);
  });

  it('47 meals', () => {
    const usages = Array.from({ length: 47 }, () => ({ quantity: 1, unitCost: 1, regularPriceMinor: 85_000n }));
    expect(aggregateMoney(terms, usages).paidMinor).toBe(2_611_111n);
  });

  it('excludes unpriced usages from savings but counts them as paid', () => {
    const t = aggregateMoney(terms, [
      { quantity: 1, unitCost: 1, regularPriceMinor: 85_000n },
      { quantity: 1, unitCost: 1, regularPriceMinor: null },
    ]);
    expect(t.usageWithoutPrice).toBe(1);
    expect(t.savingsMinor).toBe(85_000n - 55_556n);
    expect(t.paidMinor).toBe(111_111n);
  });

  it('savings are null when nothing has a price', () => {
    expect(aggregateMoney(terms, [{ quantity: 1, unitCost: 1, regularPriceMinor: null }]).savingsMinor).toBeNull();
    expect(aggregateMoney(terms, []).savingsMinor).toBeNull();
  });
});

describe('parseMajorToMinor', () => {
  it.each([
    ['850', 85_000n],
    ['1.250', 125_000n],
    ['1.250,50', 125_050n],
    ['1,250.50', 125_050n],
    ['12.5', 1_250n],
    ['1 250,00 RSD', 125_000n],
    ['RSD 990', 99_000n],
    ['0', 0n],
  ])('%p → %p', (input, expected) => expect(parseMajorToMinor(input, 'RSD')).toBe(expected));

  it.each(['', 'besplatno', null, undefined])('%p → null', (input) => expect(parseMajorToMinor(input as string)).toBeNull());

  it('accepts numbers and zero-decimal currencies', () => {
    expect(parseMajorToMinor(8.5, 'EUR')).toBe(850n);
    expect(parseMajorToMinor('1200', 'JPY')).toBe(1200n);
  });
});
