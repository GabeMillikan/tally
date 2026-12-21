// Pure date bucketing, rolling averages, and limit math. All in the device's local time zone.
//
// An entry spread over a period counts evenly across it: anything that totals a stretch of time
// (a chart column, today, a limit's window) gets the share of its amount that falls within it.
//
// Entries can be logged ahead of time. Totals up to now only count what has happened by now: one at
// a later moment once that moment comes, and one spread over a period as the period goes by.

import { signal } from "@preact/signals";
import { isSpan, type Goal, type Inventory, type Limit, type Rolling, type Tracker, type UsageEvent } from "./model";

export type Unit = "hour" | "day" | "week" | "month";

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/**
 * How much of an entry falls within [from, to): all of a single entry if its moment does, and the
 * matching share of one spread over a period.
 */
export function amountWithin(event: UsageEvent, from: number, to: number): number {
  if (!isSpan(event)) return event.ts >= from && event.ts < to ? event.amount : 0;
  const overlap = Math.min(to, event.ts) - Math.max(from, event.start);
  return overlap > 0 ? (event.amount * overlap) / (event.ts - event.start) : 0;
}

/** The earliest moment any entry covers, or Infinity with none. */
export function firstMoment(events: UsageEvent[]): number {
  let first = Infinity;
  for (const event of events) first = Math.min(first, event.start ?? event.ts);
  return first;
}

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

/** The hours a day can start at, from midnight (0) to 6am. */
export const DAY_START_HOURS = [0, 1, 2, 3, 4, 5, 6];
export const DEFAULT_DAY_START_HOUR = 4;

export function isDayStartHour(value: unknown): value is number {
  return typeof value === "number" && DAY_START_HOURS.includes(value);
}

/**
 * The hour days start at, a setting (4am unless changed). Anything earlier counts toward the day
 * before, as its night, so a late night stays with the evening it began: at 4am, "Thursday night"
 * runs until 4am Friday. At midnight (0), days are calendar days.
 */
export const dayStartHour = signal(DEFAULT_DAY_START_HOUR);

/** The day History lists an entry ending at `ts` under: its own, or the day before if it's before the day's start hour. */
export function historyDay(ts: number): Date {
  const day = startOf("day", ts);
  return isNight(ts) ? addUnits("day", day, -1) : day;
}

/** Whether `ts` is after midnight but before the day's start hour, so it's the night of the calendar's day before. */
export function isNight(ts: number): boolean {
  return new Date(ts).getHours() < dayStartHour.value;
}

/** The day's start hour on a date's day. */
function atDayStart(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), dayStartHour.value);
}

/**
 * The start of the hour `ts` is in, or of the day, week or month it counts toward. Those run from
 * the day's start hour, like History's days: at 1am (with days from 4am) it's still the day before,
 * so a late night counts toward the evening it began. A week (from Monday) and a month are made of
 * those days.
 */
export function periodStart(unit: Unit, ts: number): Date {
  return unit === "hour" ? startOf("hour", ts) : atDayStart(startOf(unit, historyDay(ts).getTime()));
}

/** Adds `n` periods to the start of one (as from periodStart). */
export function addPeriods(unit: Unit, date: Date, n: number): Date {
  return unit === "hour" ? addUnits("hour", date, n) : atDayStart(addUnits(unit, date, n));
}

/** When the day `ts` counts toward began: what "today" totals from. */
export function dayStart(ts: number): number {
  return periodStart("day", ts).getTime();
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
 * Totals per hour, or per day, week or month (from the day's start hour, as periodStart), for the `count` buckets
 * ending with the one containing `now` (as far as `now`), plus `extra` earlier buckets (so rolling
 * averages have history to work with). `events` must be sorted by ts.
 */
export function bucketize(events: UsageEvent[], unit: Unit, count: number, now: number, extra = 0): Bucket[] {
  const last = periodStart(unit, now);
  const buckets: Bucket[] = [];
  for (let i = count + extra - 1; i >= 0; i--) buckets.push({ start: addPeriods(unit, last, -i), total: 0 });
  const starts = buckets.map((bucket) => bucket.start.getTime());
  let b = 0;
  for (const event of events) {
    if (event.ts < starts[0]) continue;
    if (isSpan(event)) {
      // Split across the buckets it overlaps. (Spans don't move `b`: single entries are in order without them.)
      // The current bucket only as far as now.
      for (let i = 0; i < buckets.length && starts[i] < event.ts; i++) buckets[i].total += amountWithin(event, starts[i], starts[i + 1] ?? now);
      continue;
    }
    if (event.ts > now) continue; // Now is within the last bucket, so this is everything after it too.
    while (b + 1 < buckets.length && event.ts >= starts[b + 1]) b++;
    buckets[b].total += event.amount;
  }
  return buckets;
}

/**
 * Totals per fixed-length bucket (e.g. 5 minutes) for the `count` buckets ending with the one
 * containing `now` (as far as `now`). Buckets line up with the clock: every time zone's offset is a whole number of
 * 15 minutes, so for lengths that divide 15 minutes, a multiple since the epoch is one locally too.
 * `events` must be sorted by ts.
 */
export function bucketizeEvery(events: UsageEvent[], stepMs: number, count: number, now: number): Bucket[] {
  const first = Math.floor(now / stepMs) * stepMs - (count - 1) * stepMs;
  const buckets: Bucket[] = [];
  for (let i = 0; i < count; i++) buckets.push({ start: new Date(first + i * stepMs), total: 0 });
  const index = (ts: number) => Math.floor((ts - first) / stepMs);
  for (let i = events.length - 1; i >= 0 && events[i].ts >= first; i--) {
    const event = events[i];
    if (!isSpan(event)) {
      if (event.ts <= now) buckets[index(event.ts)].total += event.amount; // Now is within the last bucket.
      continue;
    }
    for (let b = Math.max(0, index(event.start)); b <= Math.min(count - 1, index(event.ts)); b++) {
      const from = first + b * stepMs;
      buckets[b].total += amountWithin(event, from, Math.min(from + stepMs, now)); // The current bucket only as far as now.
    }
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

/** Totals by hour of day (0-23) within [from, to). `events` must be sorted by ts. */
export function hourOfDay(events: UsageEvent[], from: number, to: number): number[] {
  const hours = new Array<number>(24).fill(0);
  for (let i = events.length - 1; i >= 0 && events[i].ts >= from; i--) {
    const event = events[i];
    if (!isSpan(event)) {
      if (event.ts < to) hours[new Date(event.ts).getHours()] += event.amount;
      continue;
    }
    // Each real hour it overlaps, within the range.
    const end = Math.min(event.ts, to);
    for (let h = startOf("hour", Math.max(event.start, from)).getTime(); h < end; h += HOUR_MS) {
      hours[new Date(h).getHours()] += amountWithin(event, Math.max(h, from), Math.min(h + HOUR_MS, to));
    }
  }
  return hours;
}

/**
 * The average total from the day's start (as `dayStart`) up to `now`'s time of day, over the
 * `days` full days before today: what's usual by this time. Null with no days to go on.
 */
export function usualByTimeOfDay(events: UsageEvent[], days: number, now: number): number | null {
  if (days < 1) return null;
  const today = periodStart("day", now);
  const clock = new Date(now);
  // At night, the clock time falls on the calendar day after the day it counts toward.
  const nextDay = isNight(now) ? 1 : 0;
  let total = 0;
  for (let i = 1; i <= days; i++) {
    const from = addPeriods("day", today, -i);
    // The same clock time that many days back, whatever DST did in between.
    const cutoff = new Date(from.getFullYear(), from.getMonth(), from.getDate() + nextDay, clock.getHours(), clock.getMinutes(), clock.getSeconds(), clock.getMilliseconds());
    total += sumSince(events, from.getTime(), cutoff.getTime());
  }
  return roundAmount(total / days);
}

export interface LimitStatus {
  /** Total within the limit's rolling window ending now. */
  total: number;
  limit: number;
  /** "ok" under the limit, "at" exactly at a non-zero limit, "over" past it. */
  state: "ok" | "at" | "over";
}

/**
 * How much of an entry has happened from `from` through `now`: all of a single entry if its moment is
 * in that range (including one at `now` exactly), and a period's share up to `now`.
 */
function amountSoFar(event: UsageEvent, from: number, now: number): number {
  return amountWithin(event, from, isSpan(event) ? now : now + 1);
}

/** Total from `from` through `now`: what has happened so far, not entries logged ahead of time. `events` must be sorted by ts. */
export function totalSoFar(events: UsageEvent[], from: number, now: number): number {
  let total = 0;
  for (let i = events.length - 1; i >= 0 && events[i].ts >= from; i--) total += amountSoFar(events[i], from, now);
  return roundAmount(total);
}

/** Total within [from, to). `events` must be sorted by ts. */
export function sumSince(events: UsageEvent[], from: number, to = Infinity): number {
  let total = 0;
  // Sorted by when each entry ended, so everything earlier ended before `from`.
  for (let i = events.length - 1; i >= 0 && events[i].ts >= from; i--) total += amountWithin(events[i], from, to);
  return roundAmount(total);
}

/**
 * The highest the total within `rolling`'s window got at any moment from `from` through `to`
 * (inclusive, and only up to `now`): how close it came to a limit then. The total only rises as an
 * entry is logged (or as one spread over a period goes on, until it ends), so the peak is at one of
 * those moments or at either end. Null if `from` is after `now`. `events` must be sorted by ts.
 */
export function peakRollingTotal(events: UsageEvent[], rolling: Rolling, from: number, to: number, now: number): number | null {
  const last = Math.min(to, now);
  if (from > last) return null;
  const span = windowMs(rolling);
  const at = (t: number) => totalSoFar(events, t - span, t);
  let peak = Math.max(at(from), at(last));
  // The first entry ending at or after `from`.
  let lo = 0;
  let hi = events.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (events[mid].ts < from) lo = mid + 1;
    else hi = mid;
  }
  for (let i = lo; i < events.length && events[i].ts <= last; i++) peak = Math.max(peak, at(events[i].ts));
  return peak;
}

/** Length of a limit's or goal's rolling window in ms. */
export function windowMs(rolling: Rolling): number {
  return rolling.window * (rolling.unit === "hour" ? HOUR_MS : DAY_MS);
}

/** How much of an entry counts toward a limit's or goal's rolling window ending `now`, so far. */
export function amountInWindow(event: UsageEvent, rolling: Rolling, now: number): number {
  return amountSoFar(event, now - windowMs(rolling), now);
}

/** Compares the total within the limit's rolling window (plus a `pending` amount) to the limit. */
export function limitStatus(events: UsageEvent[], limit: Limit | undefined, now: number, pending = 0): LimitStatus | null {
  if (!limit) return null;
  const total = roundAmount(totalSoFar(events, now - windowMs(limit), now) + pending);
  const state = total > limit.value ? "over" : total === limit.value && limit.value > 0 ? "at" : "ok";
  return { total, limit: limit.value, state };
}

/**
 * When the total within a rolling window will be `target` or less, if nothing more is logged: `now`
 * if it already is, otherwise the first moment it gets there as entries age out of the window (and
 * any logged ahead of time come into it). Null if it never will (a negative target). `events` must
 * be sorted by ts.
 */
export function whenTotalAtMost(events: UsageEvent[], rolling: Rolling, now: number, target: number): number | null {
  target = roundAmount(target);
  if (target < 0) return null;
  const span = windowMs(rolling);
  const from = now - span;
  let total = totalSoFar(events, from, now);
  if (total <= target) return now;

  // As the window moves on, a single entry joins it at its moment and drops out all at once, 1ms
  // after it's `span` old (the window includes its start). One spread over a period fills in
  // steadily until it ends, and drains out steadily from when its start leaves the window until its
  // end does. So the total moves in steps and straight slopes.
  const changes: { at: number; step: number; rate: number }[] = [];
  let rate = 0; // Net amount leaving the window per ms: below 0 while more comes in than goes.
  for (let i = events.length - 1; i >= 0 && events[i].ts >= from; i--) {
    const event = events[i];
    if (!isSpan(event)) {
      if (event.ts > now) changes.push({ at: event.ts, step: event.amount, rate: 0 });
      changes.push({ at: event.ts + span + 1, step: -event.amount, rate: 0 });
      continue;
    }
    const r = event.amount / (event.ts - event.start);
    if (event.ts > now) {
      if (event.start > now) changes.push({ at: event.start, step: 0, rate: -r });
      else rate -= r; // Filling now.
      changes.push({ at: event.ts, step: 0, rate: r });
    }
    if (event.start + span > now) changes.push({ at: event.start + span, step: 0, rate: r });
    else rate += r; // Draining now.
    changes.push({ at: event.ts + span, step: 0, rate: -r });
  }

  changes.sort((a, b) => a.at - b.at);
  let t = now;
  for (let i = 0; i < changes.length; ) {
    const at = changes[i].at;
    // Moving steadily until the next change: does it get down to the target first?
    if (rate > 0 && roundAmount(total - rate * (at - t)) <= target) return Math.min(at, Math.ceil(t + (total - target) / rate));
    total -= rate * (at - t);
    t = at;
    // Everything at this moment together, since one entry can join just as another leaves.
    for (; i < changes.length && changes[i].at === at; i++) {
      total += changes[i].step;
      rate += changes[i].rate;
    }
    if (roundAmount(total) <= target) return t;
  }
  return t; // Everything has left the window by the last change.
}

/**
 * When the latest entry to have happened by `now` was: when it ended, or `now` for one spread over a
 * period that's still going on. Entries logged ahead of time don't count until they begin. Null with
 * none. `events` must be sorted by ts.
 */
export function lastLogged(events: UsageEvent[], now: number): number | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    if (event.ts <= now) return event.ts;
    if (isSpan(event) && event.start <= now) return now;
  }
  return null;
}

export interface Milestone {
  label: string;
  at: number;
}

/**
 * When a limit frees up, if nothing more is logged: the next moment there's more room than now (the
 * first room at all when there's none), half of the limit, and all of it. While an entry spread over
 * a period is already draining out of the window, there's a little more room every moment, so the
 * first is instead when there's room for `amount` (if given). Shown while `amount` (or with none,
 * what's logged already) doesn't fit now, else empty. Only those still ahead, soonest first; one
 * that lands at the same moment as an earlier one is left out. The first is labelled with all the
 * room there is then, which can be a lot when an entry aging out all at once frees it up together.
 */
export function limitMilestones(events: UsageEvent[], limit: Limit, now: number, amount: number | null): Milestone[] {
  if (limitStatus(events, limit, now, amount ?? 0)?.state !== "over") return [];
  const more = freeingNow(events, limit, now) ? amount : roundAmount(roomUnder(events, limit, now, 0) + MIN_AMOUNT);
  const next = more === null ? null : whenTotalAtMost(events, limit, now, limit.value - more);
  const candidates = [
    { label: `Room for ${formatAmount(next === null ? 0 : roomUnder(events, limit, next, more!))}`, at: next },
    { label: "Half reset", at: whenTotalAtMost(events, limit, now, limit.value / 2) },
    { label: "Full reset", at: whenTotalAtMost(events, limit, now, 0) },
  ];
  const ahead = candidates.filter((m): m is Milestone => m.at !== null && m.at > now).sort((a, b) => a.at - b.at);
  return ahead.filter((m, i) => i === 0 || m.at !== ahead[i - 1].at);
}

/** Whether more is leaving a limit's window than coming into it right now, so its room is growing steadily. */
function freeingNow(events: UsageEvent[], limit: Limit, now: number): boolean {
  const span = windowMs(limit);
  let rate = 0;
  for (const event of events) {
    if (!isSpan(event)) continue;
    const r = event.amount / (event.ts - event.start);
    if (event.start + span < now && now < event.ts + span) rate += r;
    if (event.start <= now && now < event.ts) rate -= r;
  }
  return roundAmount(rate * HOUR_MS) > 0;
}

/** The room under a limit at `at`, rounded down to what can be shown, and never under `atLeast` (float noise). */
function roomUnder(events: UsageEvent[], limit: Limit, at: number, atLeast: number): number {
  const room = roundAmount(limit.value - totalSoFar(events, at - windowMs(limit), at));
  return Math.max(atLeast, Math.floor(roundAmount(room / MIN_AMOUNT)) * MIN_AMOUNT);
}

/**
 * How much is left on hand at `now`: the count entered, less everything logged after it was (only
 * what has happened by `now`, so not entries logged ahead of time). Below 0 if more was logged than
 * there was.
 */
export function inventoryLeft(events: UsageEvent[], inventory: Inventory, now: number): number {
  return roundAmount(inventory.count - totalSoFar(events, inventory.at + 1, now));
}

export interface GoalStatus {
  /** Total within the goal's rolling window ending now. */
  total: number;
  goal: number;
  /** "short" under the goal, "met" at or past it. */
  state: "short" | "met";
}

/** Compares the total within the goal's rolling window (plus a `pending` amount) to the goal. */
export function goalStatus(events: UsageEvent[], goal: Goal | undefined, now: number, pending = 0): GoalStatus | null {
  if (!goal) return null;
  const total = roundAmount(totalSoFar(events, now - windowMs(goal), now) + pending);
  return { total, goal: goal.value, state: total >= goal.value ? "met" : "short" };
}

/**
 * When a goal that's met now falls short, if nothing more is logged: the moment enough has aged out
 * of its window to leave the total under it, labelled with how much it'll be short by then. Log
 * that much before then to keep it met. Empty if it isn't met now. (A list, like limitMilestones, so both show the same way.)
 */
export function goalMilestones(events: UsageEvent[], goal: Goal, now: number): Milestone[] {
  if (goalStatus(events, goal, now)?.state !== "met") return [];
  // Totals are compared to 6 decimals (as roundAmount), so under the goal is a millionth less or lower.
  const at = whenTotalAtMost(events, goal, now, goal.value - 1e-6);
  if (at === null) return [];
  // How far short it falls then: what to log by that moment to keep it met.
  const short = goal.value - totalSoFar(events, at - windowMs(goal), at);
  return [{ label: `Need ${formatAmount(Math.max(MIN_AMOUNT, Math.ceil(roundAmount(short / MIN_AMOUNT)) * MIN_AMOUNT))}`, at }];
}

export interface Crossings {
  /** The limit that saving the entry is what puts the tracker over, and its status then. */
  crossed: { limit: Limit; status: LimitStatus } | null;
  /** The goal that saving the entry is what meets, and its status then. */
  met: { goal: Goal; status: GoalStatus } | null;
}

/**
 * What saving `entry` would change, as of `now`: whether it's what puts the tracker over one of its
 * limits, and whether it's what meets one of its goals (the first of each, if it does that to more
 * than one). `others` is `events` without the entry it replaces, if any.
 */
export function crossings(tracker: Tracker, events: UsageEvent[], others: UsageEvent[], entry: UsageEvent, now: number): Crossings {
  let crossed: Crossings["crossed"] = null;
  for (const limit of tracker.limits ?? []) {
    const after = limitStatus(others, limit, now, amountInWindow(entry, limit, now));
    if (after?.state === "over" && limitStatus(events, limit, now)?.state !== "over") {
      crossed = { limit, status: after };
      break;
    }
  }
  let met: Crossings["met"] = null;
  for (const goal of tracker.goals ?? []) {
    const after = goalStatus(others, goal, now, amountInWindow(entry, goal, now));
    if (after?.state === "met" && goalStatus(events, goal, now)?.state !== "met") {
      met = { goal, status: after };
      break;
    }
  }
  return { crossed, met };
}

/** The smallest amount shown (amounts show to 3 decimals). */
export const MIN_AMOUNT = 0.001;

/**
 * With no room left under every limit (not even the smallest amount shown), the first moment there
 * will be, if nothing more is logged, labelled with how much room there is then: an entry aging out
 * all at once can free up a lot together. Null if there's room now (or with no limits).
 */
export function roomFor(events: UsageEvent[], limits: Limit[], now: number): Milestone | null {
  let at: number | null = null;
  for (const limit of limits) {
    if (limitStatus(events, limit, now, MIN_AMOUNT)?.state !== "over") continue;
    const when = whenTotalAtMost(events, limit, now, limit.value - MIN_AMOUNT);
    if (when === null) return null; // A limit of 0: never.
    at = Math.max(at ?? when, when);
  }
  if (at === null || at <= now) return null;
  // The room then is the least under any limit, rounded down to what can be shown.
  let room = Infinity;
  for (const limit of limits) room = Math.min(room, roundAmount(limit.value - totalSoFar(events, at - windowMs(limit), at)));
  room = Math.max(MIN_AMOUNT, Math.floor(roundAmount(room / MIN_AMOUNT)) * MIN_AMOUNT);
  return { label: `Room for ${formatAmount(room)}`, at };
}

/** While goals are met, the first moment one of them falls short, if nothing more is logged. Null with none met. */
export function nextGoalDue(events: UsageEvent[], goals: Goal[], now: number): Milestone | null {
  let next: Milestone | null = null;
  for (const goal of goals) {
    const due = goalMilestones(events, goal, now)[0];
    if (due && (!next || due.at < next.at)) next = due;
  }
  return next;
}

/** What 1 costs, in dollars. Null for a tracker without a cost (or with one that isn't more than 0). */
export function unitCost(tracker: Pick<Tracker, "cost">): number | null {
  const cost = tracker.cost;
  return cost && cost.price > 0 && cost.per > 0 ? cost.price / cost.per : null;
}

/** Dollars to the cent ("$4.50"), or from $1,000, to the dollar ("$2,190"). Under half a cent is "<$0.01", not "$0.00". */
export function formatMoney(value: number): string {
  if (value > 0 && value < 0.005) return "<$0.01";
  const digits = Math.round(value * 100) / 100 >= 1000 ? 0 : 2;
  return `$${(value || 0).toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

/** What `amount` costs, to show next to it ("$2.50"). Null for a tracker without a cost. */
export function costOf(tracker: Pick<Tracker, "cost">, amount: number): string | null {
  const each = unitCost(tracker);
  return each === null ? null : formatMoney(roundAmount(amount * each));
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
