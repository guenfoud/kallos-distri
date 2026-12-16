/**
 * Company-time-zone helpers built on Intl (no dependency). All instants are UTC
 * Date objects; "local" means wall-clock time in the company time zone.
 */
import { HttpError } from './errors';

const dtfCache = new Map<string, Intl.DateTimeFormat>();

function dtf(tz: string): Intl.DateTimeFormat {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
    });
    dtfCache.set(tz, f);
  }
  return f;
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export interface LocalParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number; // 0 = Sunday
}

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function localParts(date: Date, tz: string): LocalParts {
  const parts = dtf(tz).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '0';
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    hour: Number(get('hour')),
    minute: Number(get('minute')),
    second: Number(get('second')),
    weekday: WEEKDAYS[get('weekday')] ?? 0,
  };
}

/** Offset (ms) of the zone at `date`: local wall time minus UTC. */
export function tzOffsetMs(date: Date, tz: string): number {
  const p = localParts(date, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - (date.getTime() - date.getUTCMilliseconds());
}

/** UTC instant of local midnight for the given local calendar date. */
export function localMidnight(year: number, month: number, day: number, tz: string): Date {
  const guess = Date.UTC(year, month - 1, day);
  let result = guess - tzOffsetMs(new Date(guess), tz);
  // Re-evaluate once in case the offset differs at the computed instant (DST).
  result = guess - tzOffsetMs(new Date(result), tz);
  return new Date(result);
}

export function startOfLocalDay(date: Date, tz: string): Date {
  const p = localParts(date, tz);
  return localMidnight(p.year, p.month, p.day, tz);
}

export function addLocalDays(dayStart: Date, days: number, tz: string): Date {
  const p = localParts(new Date(dayStart.getTime() + 12 * 3600_000), tz); // noon avoids DST edges
  const d = new Date(Date.UTC(p.year, p.month - 1, p.day + days));
  return localMidnight(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), tz);
}

export function localDateKey(date: Date, tz: string): string {
  const p = localParts(date, tz);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

export function yyyymm(date: Date, tz: string): string {
  const p = localParts(date, tz);
  return `${p.year}${String(p.month).padStart(2, '0')}`;
}

/** Parses an ISO instant or a YYYY-MM-DD local date. `endOfDay` turns a date into the next local midnight. */
export function parseDateish(value: string, tz: string, endOfDay = false): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (m) {
    const start = localMidnight(Number(m[1]), Number(m[2]), Number(m[3]), tz);
    return endOfDay ? addLocalDays(start, 1, tz) : start;
  }
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw new HttpError(400, 'VALIDATION', `Invalid date: ${value}`);
  return d;
}

export const PERIODS = ['today', 'yesterday', 'week', 'month', 'year', 'all', 'custom'] as const;
export type Period = (typeof PERIODS)[number];

/**
 * [from, to) range for a reporting period in the company time zone.
 * week = calendar week starting Sunday (Algerian working week Sun–Thu).
 */
export function periodRange(
  period: Period,
  tz: string,
  now: Date = new Date(),
  custom?: { from?: string; to?: string },
): { from: Date; to: Date } {
  const today = startOfLocalDay(now, tz);
  const tomorrow = addLocalDays(today, 1, tz);
  switch (period) {
    case 'today':
      return { from: today, to: tomorrow };
    case 'yesterday':
      return { from: addLocalDays(today, -1, tz), to: today };
    case 'week': {
      const wd = localParts(new Date(today.getTime() + 12 * 3600_000), tz).weekday;
      return { from: addLocalDays(today, -wd, tz), to: tomorrow };
    }
    case 'month': {
      const p = localParts(now, tz);
      return { from: localMidnight(p.year, p.month, 1, tz), to: tomorrow };
    }
    case 'year': {
      const p = localParts(now, tz);
      return { from: localMidnight(p.year, 1, 1, tz), to: tomorrow };
    }
    case 'all':
      return { from: new Date(Date.UTC(2000, 0, 1)), to: tomorrow };
    case 'custom': {
      if (!custom?.from || !custom?.to) {
        throw new HttpError(400, 'INVALID_PERIOD', 'Custom period requires "from" and "to"');
      }
      const from = parseDateish(custom.from, tz);
      const to = parseDateish(custom.to, tz, true);
      if (to <= from) throw new HttpError(400, 'INVALID_PERIOD', '"to" must be after "from"');
      return { from, to };
    }
  }
}
