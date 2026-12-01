/**
 * Date range filters for list and report pages (business timezone).
 * A field that is not in the URL uses the default; a field submitted empty means "no limit".
 */
import { addDays, parseDateInput, toDateInputValue } from "@/lib/time";

export type DateRange = {
  /** "2026-11-01" or "" (no limit) */
  fromValue: string;
  toValue: string;
  /** createdAt >= from */
  from?: Date;
  /** createdAt < to (the day after toValue) */
  to?: Date;
  /** Today in the business timezone, "2026-12-01" */
  today: string;
};

export type Period = { label: string; from: string; to: string };

/** Quick ranges: Today, Last 7 days, Last 30 days, This month, Last month, This year, All dates. */
export function quickPeriods(today: string, options: { lastMonth?: boolean } = {}): Period[] {
  const t = parseDateInput(today) ?? new Date();
  const daysAgo = (n: number) => toDateInputValue(addDays(t, -n));
  const monthStart = `${today.slice(0, 8)}01`;
  const lastMonthEnd = toDateInputValue(addDays(parseDateInput(monthStart) ?? t, -1));
  const periods: Period[] = [
    { label: "Today", from: today, to: today },
    { label: "Last 7 days", from: daysAgo(6), to: today },
    { label: "Last 30 days", from: daysAgo(29), to: today },
    { label: "This month", from: monthStart, to: today },
  ];
  if (options.lastMonth) periods.push({ label: "Last month", from: `${lastMonthEnd.slice(0, 8)}01`, to: lastMonthEnd });
  periods.push({ label: "This year", from: `${today.slice(0, 5)}01-01`, to: today }, { label: "All dates", from: "", to: "" });
  return periods;
}

function resolve(
  fromParam: string | undefined,
  toParam: string | undefined,
  defaults: { from: string; to: string },
  today: string,
): DateRange {
  const fromValue = fromParam === undefined ? defaults.from : fromParam.trim();
  const toValue = toParam === undefined ? defaults.to : toParam.trim();
  const from = fromValue ? (parseDateInput(fromValue) ?? undefined) : undefined;
  const toStart = toValue ? parseDateInput(toValue) : null;
  return { fromValue, toValue, from, to: toStart ? addDays(toStart, 1) : undefined, today };
}

function defaultRange(today: string, defaultDays: number): { from: string; to: string } {
  const t = parseDateInput(today) ?? new Date();
  return { from: toDateInputValue(addDays(t, -(defaultDays - 1))), to: today };
}

/** From a page's searchParams. `defaultDays` = 1 → today, 30 → last 30 days. */
export function rangeFromSearchParams(
  sp: Record<string, string | string[] | undefined>,
  defaultDays: number,
  now: Date = new Date(),
): DateRange {
  const today = toDateInputValue(now);
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  return resolve("from" in sp ? (one(sp.from) ?? "") : undefined, "to" in sp ? (one(sp.to) ?? "") : undefined, defaultRange(today, defaultDays), today);
}

/** From a request URL (API routes), same rules as the page. */
export function rangeFromUrl(url: URL, defaultDays: number, now: Date = new Date()): DateRange {
  const today = toDateInputValue(now);
  const get = (k: string) => (url.searchParams.has(k) ? (url.searchParams.get(k) ?? "") : undefined);
  return resolve(get("from"), get("to"), defaultRange(today, defaultDays), today);
}
