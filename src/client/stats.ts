// Pure date bucketing, rolling averages, and limit math. All in the device's local time zone.

import type { Limit, UsageEvent } from "./model";

export type Unit = "hour" | "day" | "week" | "month";

const DAY_MS = 86_400_000;

// Days, weeks and months are built from their date parts, so each starts at that day's first moment:
// midnight, or 1am where a DST change skips midnight (which setHours(0) would carry over to other days).

export function startOf(unit: Unit, ts: number): Date {
  const d = new Date(ts);
  if (unit === "hour") {
    d.setMinutes(0, 0, 0);
    return d;
  }
  const day = unit === "week" ? d.getDate() - ((d.getDay() + 6) % 7) : unit === "month" ? 1 : d.getDate(); // Weeks start on Monday.
  return new Date(d.getFullYear(), d.getMonth(), day);
}

/** Adds `n` units to the start of a unit (as from startOf). */
export function addUnits(unit: Unit, date: Date, n: number): Date {
  // Real hours, not clock hours: setHours can skip or repeat an hour across a DST change.
  if (unit === "hour") return new Date(date.getTime() + n * 3_600_000);
  const days = unit === "day" ? n : unit === "week" ? 7 * n : 0;
  return new Date(date.getFullYear(), date.getMonth() + (unit === "month" ? n : 0), date.getDate() + days);
}

/** Calendar days from one date's day to another's (0 for the same day), whatever DST does in between. */
export function daysBetween(from: number, to: number): number {
  return Math.round((startOf("day", to).getTime() - startOf("day", from).getTime()) / DAY_MS);
}

/** A number as typed, with a decimal point or comma. NaN if it isn't one. */
export function parseNumber(text: string): number {
  const trimmed = text.trim();
  return trimmed === "" ? NaN : Number(trimmed.replace(",", "."));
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

/**
 * The average total from midnight up to `now`'s time of day, over the `days` full days before
 * today: what's usual by this time. Null with no days to go on.
 */
export function usualByTimeOfDay(events: UsageEvent[], days: number, now: number): number | null {
  if (days < 1) return null;
  const today = startOf("day", now).getTime();
  const from = addUnits("day", startOf("day", now), -days).getTime();
  const cutoff = timeOfDay(now);
  let total = 0;
  for (const event of events) if (event.ts >= from && event.ts < today && timeOfDay(event.ts) < cutoff) total += event.amount;
  return roundAmount(total / days);
}

/** Clock time as ms past midnight, so the same time on different days compares equal across DST. */
function timeOfDay(ts: number): number {
  const d = new Date(ts);
  return ((d.getHours() * 60 + d.getMinutes()) * 60 + d.getSeconds()) * 1000 + d.getMilliseconds();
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

/**
 * When the total within the limit's rolling window will be `target` or less, if nothing more is
 * logged: `now` if it already is, otherwise the moment enough entries have aged out of the window.
 * Null if it never will (a negative target). `events` must be sorted by ts.
 */
export function whenTotalAtMost(events: UsageEvent[], limit: Limit, now: number, target: number): number | null {
  target = roundAmount(target);
  if (target < 0) return null;
  const span = windowMs(limit);
  let i = events.length;
  while (i > 0 && events[i - 1].ts >= now - span) i--;
  let total = 0;
  for (let j = i; j < events.length; j++) total += events[j].amount;
  if (roundAmount(total) <= target) return now;
  // Oldest first. The window includes its start, so an entry leaves it 1ms after it's `span` old.
  for (; i < events.length - 1; i++) {
    total -= events[i].amount;
    if (roundAmount(total) <= target) return events[i].ts + span + 1;
  }
  return events[i].ts + span + 1; // The last entry leaving empties the window.
}

export interface Milestone {
  label: string;
  at: number;
}

/**
 * When a limit frees up, if nothing more is logged: room for `amount` (if given), half of the limit,
 * and all of it. Only those still ahead, soonest first; one that lands at the same moment as an
 * earlier one is left out. Empty if `amount` (or with none, what's logged already) fits now.
 */
export function limitMilestones(events: UsageEvent[], limit: Limit, now: number, amount: number | null): Milestone[] {
  if (limitStatus(events, limit, now, amount ?? 0)?.state !== "over") return [];
  const candidates = [
    { label: `Room for ${formatAmount(amount ?? 0)}`, at: amount === null ? null : whenTotalAtMost(events, limit, now, limit.value - amount) },
    { label: "Half reset", at: whenTotalAtMost(events, limit, now, limit.value / 2) },
    { label: "Full reset", at: whenTotalAtMost(events, limit, now, 0) },
  ];
  const ahead = candidates.filter((m): m is Milestone => m.at !== null && m.at > now).sort((a, b) => a.at - b.at);
  return ahead.filter((m, i) => i === 0 || m.at !== ahead[i - 1].at);
}

/** Avoids float noise like 0.1 + 0.2 = 0.30000000000000004 in sums of user-entered decimals. */
export function roundAmount(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

/** Whole numbers show as integers; anything fractional always shows exactly 3 decimals (e.g. 0.250 for 250 mg). */
export function formatAmount(value: number): string {
  const rounded = Math.round(value * 1000) / 1000 || 0; // Not "-0" from float noise below zero.
  const digits = Number.isInteger(rounded) ? 0 : 3;
  return rounded.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
