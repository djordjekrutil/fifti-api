import { computeForecast } from './forecast';

const DAY = 24 * 60 * 60 * 1000;
const now = new Date('2026-12-09T12:00:00Z');
const daysAgo = (n: number) => new Date(now.getTime() - n * DAY);

describe('computeForecast', () => {
  it('is null with fewer than 5 usages', () => {
    const usages = [1, 3, 8, 10].map((d) => ({ usedAt: daysAgo(d), units: 1 }));
    expect(computeForecast({ now, remaining: 10, usages })).toBeNull();
  });

  it('is null when usages span less than 7 days', () => {
    const usages = [0, 1, 2, 3, 4, 5].map((d) => ({ usedAt: daysAgo(d), units: 1 }));
    expect(computeForecast({ now, remaining: 10, usages })).toBeNull();
  });

  it('is null when nothing remains', () => {
    const usages = [1, 5, 10, 15, 20].map((d) => ({ usedAt: daysAgo(d), units: 1 }));
    expect(computeForecast({ now, remaining: 0, usages })).toBeNull();
  });

  it('uses the last 28 days', () => {
    // 2 per week over 4 weeks, plus older noise outside the window
    const usages = [
      ...Array.from({ length: 8 }, (_, i) => ({ usedAt: daysAgo(1 + i * 3.4), units: 1 })),
      { usedAt: daysAgo(40), units: 5 },
    ];
    const f = computeForecast({ now, remaining: 10, usages })!;
    expect(f.weeklyAverage).toBe(2);
    expect(f.estimatedEndDate).toBe('2027-01-13T00:00:00.000Z'); // 10 / 2 × 7 = 35 days
  });

  it('uses the time since the first usage when shorter than 28 days', () => {
    const usages = Array.from({ length: 7 }, (_, i) => ({ usedAt: daysAgo(i * 2 + 0.5), units: 1 })); // first one 12.5 days ago
    const f = computeForecast({ now, remaining: 7, usages })!;
    expect(f.weeklyAverage).toBe(3.9); // 7 units over 12.5 days
  });
});
