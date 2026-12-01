// Pure date bucketing, rolling averages, and limit math. All in the device's local time zone.

import type { Limit, UsageEvent } from "./model";

export type Unit = "hour" | "day" | "week" | "month";

const DAY_MS = 86_400_000;

export function startOf(unit: Unit, ts: number): Date {
  const d = new Date(ts);
  if (unit === "hour") {
    d.setMinutes(0, 0, 0);
    return d;
  }
  d.setHours(0, 0, 0, 0);
  if (unit === "week") d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // Weeks start on Monday.
  if (unit === "month") d.setDate(1);
  return d;
}

export function addUnits(unit: Unit, date: Date, n: number): Date {
  const d = new Date(date);
  if (unit === "hour") d.setHours(d.getHours() + n);
  if (unit === "day") d.setDate(d.getDate() + n);
  if (unit === "week") d.setDate(d.getDate() + 7 * n);
  if (unit === "month") d.setMonth(d.getMonth() + n);
  return d;
}

export function toDateInput(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function fromDateInput(value: string): Date {
  const [y, m, d] = value.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** A local date and time as a datetime-local input value (YYYY-MM-DDTHH:mm). */
export function toDateTimeInput(date: Date): string {
  const h = String(date.getHours()).padStart(2, "0");
  const min = String(date.getMinutes()).padStart(2, "0");
  return `${toDateInput(date)}T${h}:${min}`;
}

/** Parses a datetime-local input value as local time. Returns null if it isn't one. */
export function fromDateTimeInput(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(value);
  if (!match) return null;
  const [y, m, d, h, min, s] = match.slice(1).map((part) => Number(part ?? 0));
  return new Date(y, m - 1, d, h, min, s);
}

export interface Bucket {
  start: Date;
  total: number;
}

/**
 * Totals per bucket for the `count` buckets ending with the one containing `now`, plus `extra`
 * earlier buckets (so rolling averages have history to work with). `events` must be sorted by ts.
 */
export function bucketize(events: UsageEvent[], unit: Unit, count: number, now: number, extra = 0): Bucket[] {
  const last = startOf(unit, now);
  const buckets: Bucket[] = [];
  for (let i = count + extra - 1; i >= 0; i--) buckets.push({ start: addUnits(unit, last, -i), total: 0 });
  const end = addUnits(unit, last, 1).getTime();
  let b = 0;
  for (const event of events) {
    if (event.ts < buckets[0].start.getTime() || event.ts >= end) continue;
    while (b + 1 < buckets.length && event.ts >= buckets[b + 1].start.getTime()) b++;
    buckets[b].total += event.amount;
  }
  return buckets;
}

/**
 * Trailing mean over up to `window` values. Data is assumed to start at index `dataStart`: earlier
 * entries are null, and the window only reaches back to `dataStart` (so a new tracker's average
 * isn't dragged down by days before it existed).
 */
export function rollingAverage(values: number[], window: number, dataStart = 0): (number | null)[] {
  const out: (number | null)[] = [];
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    if (i < dataStart) {
      out.push(null);
      continue;
    }
    sum += values[i];
    if (i - window >= dataStart) sum -= values[i - window];
    out.push(sum / Math.min(window, i - dataStart + 1));
  }
  return out;
}

/** Totals by hour of day (0-23) over the last `days` days. */
export function hourOfDay(events: UsageEvent[], days: number, now: number): number[] {
  const from = addUnits("day", startOf("day", now), -(days - 1)).getTime();
  const hours = new Array<number>(24).fill(0);
  for (const event of events) if (event.ts >= from && event.ts <= now) hours[new Date(event.ts).getHours()] += event.amount;
  return hours;
}

export interface LimitStatus {
  /** Total within the limit's rolling window ending now. */
  total: number;
  limit: number;
  /** "ok" under the limit, "at" exactly at a non-zero limit, "over" past it. */
  state: "ok" | "at" | "over";
}

export function sumSince(events: UsageEvent[], from: number, to = Infinity): number {
  let total = 0;
  for (let i = events.length - 1; i >= 0 && events[i].ts >= from; i--) if (events[i].ts < to) total += events[i].amount;
  return roundAmount(total);
}

/** Length of a limit's rolling window in ms. */
export function windowMs(limit: Limit): number {
  return limit.window * (limit.unit === "hour" ? 3_600_000 : DAY_MS);
}

/** Compares the total within the limit's rolling window (plus a `pending` amount) to the limit. */
export function limitStatus(events: UsageEvent[], limit: Limit | undefined, now: number, pending = 0): LimitStatus | null {
  if (!limit) return null;
  const total = roundAmount(sumSince(events, now - windowMs(limit)) + pending);
  const state = total > limit.value ? "over" : total === limit.value && limit.value > 0 ? "at" : "ok";
  return { total, limit: limit.value, state };
}

/** Avoids float noise like 0.1 + 0.2 = 0.30000000000000004 in sums of user-entered decimals. */
export function roundAmount(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

/** Whole numbers show as integers; anything fractional always shows exactly 3 decimals (e.g. 0.250 for 250 mg). */
export function formatAmount(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  const digits = Number.isInteger(rounded) ? 0 : 3;
  return rounded.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
