import i18n from '../i18n';

// Maghreb Arabic locales use Latin digits, matching invoices and the Android app.
const LOCALES: Record<string, string> = { en: 'en-GB', fr: 'fr-DZ', ar: 'ar-DZ' };

let companyTz = 'Africa/Algiers';
export function setCompanyTimezone(tz: string | null | undefined) {
  if (tz) companyTz = tz;
}
export function getCompanyTimezone() {
  return companyTz;
}

function locale(): string {
  return LOCALES[i18n.language] ?? 'fr-DZ';
}

function toDate(v: string | Date | null | undefined): Date | null {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Date and time in the company time zone, in the UI language, always on a 24-hour clock
 * (fr-DZ and ar-DZ would otherwise print "12:00 PM" / "م"), like the printed documents.
 */
export function fmtDateTime(v: string | Date | null | undefined): string {
  const d = toDate(v);
  if (!d) return '—';
  return new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23', timeZone: companyTz }).format(d);
}

export function fmtDate(v: string | Date | null | undefined): string {
  const d = toDate(v);
  if (!d) return '—';
  return new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeZone: companyTz }).format(d);
}

/** "YYYY-MM-DD" report keys are calendar days already: format without shifting. */
export function fmtDayKey(key: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return fmtDate(key);
  const [y, m, d] = key.split('-').map(Number);
  return new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeZone: 'UTC' }).format(Date.UTC(y, m - 1, d));
}

export function fmtInt(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  return new Intl.NumberFormat(locale(), { maximumFractionDigits: 0 }).format(n);
}

/** Calendar day (YYYY-MM-DD) of an instant in the company time zone; en-CA formats as YYYY-MM-DD. */
function dayKeyOf(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: companyTz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

/** Today's date (YYYY-MM-DD) in the company time zone, for date inputs. */
export function todayKey(): string {
  return dayKeyOf(new Date());
}

/** First day of the current month (YYYY-MM-DD) in the company time zone. */
export function monthStartKey(): string {
  return `${todayKey().slice(0, 8)}01`;
}

/** Whole calendar days, in the company time zone, from v to today (0 = today); null when v is missing. */
export function daysSince(v: string | Date | null | undefined): number | null {
  const d = toDate(v);
  if (!d) return null;
  const utc = (key: string) => {
    const [y, m, day] = key.split('-').map(Number);
    return Date.UTC(y, m - 1, day);
  };
  return Math.max(0, Math.round((utc(todayKey()) - utc(dayKeyOf(d))) / 86_400_000));
}

/**
 * <input type="datetime-local"> value ("YYYY-MM-DDTHH:mm") for an instant, shown in
 * the company time zone, and back to an ISO string with the zone's offset.
 */
export function toLocalInput(iso: string | null | undefined): string {
  const d = toDate(iso);
  if (!d) return '';
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: companyTz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

export function fromLocalInput(value: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  // Find the UTC instant whose wall-clock time in companyTz equals the input.
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const offsetAt = (t: number) => {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat('en-GB', {
        timeZone: companyTz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      })
        .formatToParts(new Date(t))
        .map((x) => [x.type, x.value]),
    );
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - t;
  };
  let t = guess - offsetAt(guess);
  t = guess - offsetAt(t);
  return new Date(t).toISOString();
}
