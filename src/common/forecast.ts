const DAY = 24 * 60 * 60 * 1000;

export interface ForecastInput {
  now: Date;
  remaining: number;
  /** non-deleted usages: when, and how many units */
  usages: { usedAt: Date; units: number }[];
}

export interface Forecast {
  weeklyAverage: number;
  estimatedEndDate: string;
}

/**
 * Null when data is thin: fewer than 5 usages, or first-to-last span under 7 days, or nothing left.
 * weeklyAverage uses the last 28 days (or the time since the first usage, if shorter).
 * estimatedEndDate = today + remaining / weeklyAverage × 7 days.
 */
export function computeForecast({ now, remaining, usages }: ForecastInput): Forecast | null {
  if (remaining <= 0 || usages.length < 5) return null;
  const times = usages.map((u) => u.usedAt.getTime());
  const first = Math.min(...times);
  const last = Math.max(...times);
  if (last - first < 7 * DAY) return null;

  const windowStart = Math.max(now.getTime() - 28 * DAY, first);
  const windowDays = Math.max((now.getTime() - windowStart) / DAY, 7);
  const unitsInWindow = usages
    .filter((u) => u.usedAt.getTime() >= windowStart)
    .reduce((sum, u) => sum + u.units, 0);
  const weeklyAverage = (unitsInWindow / windowDays) * 7;
  if (weeklyAverage <= 0) return null;

  const end = new Date(now.getTime() + (remaining / weeklyAverage) * 7 * DAY);
  end.setUTCHours(0, 0, 0, 0);
  return {
    weeklyAverage: Math.round(weeklyAverage * 10) / 10,
    estimatedEndDate: end.toISOString(),
  };
}
