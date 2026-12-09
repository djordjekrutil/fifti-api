import { bucketStarts } from './stats.service';

const now = new Date('2026-12-09T15:00:00Z'); // Wednesday

describe('bucketStarts', () => {
  it('week: 7 daily buckets ending today', () => {
    const b = bucketStarts('week', now, new Date('2026-01-01'));
    expect(b).toHaveLength(7);
    expect(b[0].toISOString()).toBe('2026-12-03T00:00:00.000Z');
    expect(b[6].toISOString()).toBe('2026-12-09T00:00:00.000Z');
  });

  it('month: 5 weekly buckets starting on Mondays', () => {
    const b = bucketStarts('month', now, new Date('2026-01-01'));
    expect(b).toHaveLength(5);
    expect(b.every((d) => d.getUTCDay() === 1)).toBe(true);
    expect(b[4].toISOString()).toBe('2026-12-07T00:00:00.000Z');
  });

  it('all: weekly from the share start', () => {
    const b = bucketStarts('all', now, new Date('2026-11-20T10:00:00Z'));
    expect(b[0].toISOString()).toBe('2026-11-16T00:00:00.000Z');
    expect(b.at(-1)!.toISOString()).toBe('2026-12-07T00:00:00.000Z');
  });
});
