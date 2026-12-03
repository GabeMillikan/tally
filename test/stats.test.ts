import { describe, expect, it } from "vitest";
import type { UsageEvent } from "../src/client/model";
import {
  bucketize,
  daysBetween,
  formatAmount,
  fromDateTimeInput,
  hourOfDay,
  limitStatus,
  parseNumber,
  rollingAverage,
  startOf,
  toDateInput,
  toDateTimeInput,
} from "../src/client/stats";

const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();
const ev = (ts: number, amount = 1): UsageEvent => ({ type: "event", trackerId: "t", ts, amount });

describe("startOf", () => {
  it("starts weeks on Monday", () => {
    expect(toDateInput(startOf("week", at(2026, 11, 30)))).toBe("2026-11-30"); // Monday
    expect(toDateInput(startOf("week", at(2026, 12, 6)))).toBe("2026-11-30"); // Sunday
    expect(toDateInput(startOf("month", at(2026, 12, 6)))).toBe("2026-12-01");
  });
});

describe("bucketize", () => {
  it("sums events into local-day buckets ending today", () => {
    const now = at(2026, 11, 30, 18);
    const events = [ev(at(2026, 11, 27), 9), ev(at(2026, 11, 28, 1)), ev(at(2026, 11, 28, 23), 2.5), ev(at(2026, 11, 30, 8))];
    const buckets = bucketize(events, "day", 3, now);
    expect(buckets.map((b) => toDateInput(b.start))).toEqual(["2026-11-28", "2026-11-29", "2026-11-30"]);
    expect(buckets.map((b) => b.total)).toEqual([3.5, 0, 1]);
    expect(bucketize(events, "day", 3, now, 1)[0].total).toBe(9);
  });

  it("buckets by month", () => {
    const buckets = bucketize([ev(at(2026, 10, 31)), ev(at(2026, 11, 1)), ev(at(2026, 11, 30))], "month", 2, at(2026, 11, 30));
    expect(buckets.map((b) => b.total)).toEqual([1, 2]);
  });
});

describe("rollingAverage", () => {
  it("averages a trailing window that never reaches back before the data starts", () => {
    expect(rollingAverage([1, 2, 3, 4], 2)).toEqual([1, 1.5, 2.5, 3.5]);
    expect(rollingAverage([9, 9, 3, 4, 5], 2, 2)).toEqual([null, null, 3, 3.5, 4.5]);
  });
});

describe("hourOfDay", () => {
  it("totals by hour over recent days", () => {
    const now = at(2026, 11, 30, 20);
    const hours = hourOfDay([ev(at(2026, 11, 1, 9)), ev(at(2026, 11, 29, 9)), ev(at(2026, 11, 30, 9), 2)], 7, now);
    expect(hours[9]).toBe(3);
  });
});

describe("limitStatus", () => {
  it("totals a rolling window ending now, not a calendar period", () => {
    const now = at(2026, 12, 2, 9); // Wednesday morning
    const events = [ev(at(2026, 11, 25, 8), 4), ev(at(2026, 12, 1, 10), 3), ev(at(2026, 12, 2, 7), 2)];
    // Yesterday 10am is within the past 24 hours even though it was a different day.
    expect(limitStatus(events, { value: 5, window: 24, unit: "hour" }, now)).toEqual({ total: 5, limit: 5, state: "at" });
    expect(limitStatus(events, { value: 5, window: 1, unit: "day" }, now)).toEqual({ total: 5, limit: 5, state: "at" });
    expect(limitStatus(events, { value: 5, window: 3, unit: "hour" }, now)!.total).toBe(2);
    // Nov 25 8am is just over 7 days back; Monday-Sunday weeks would have excluded Dec 1 and 2 instead.
    expect(limitStatus(events, { value: 4, window: 7, unit: "day" }, now)).toEqual({ total: 5, limit: 4, state: "over" });
  });

  it("includes a pending amount, and is null without a limit", () => {
    const now = at(2026, 12, 2, 18);
    const events = [ev(at(2026, 12, 2, 9), 2)];
    expect(limitStatus(events, { value: 3, window: 1, unit: "day" }, now, 1.5)!.state).toBe("over");
    expect(limitStatus([], { value: 0, window: 1, unit: "day" }, now)!.state).toBe("ok");
    expect(limitStatus(events, undefined, now)).toBeNull();
  });
});

describe("formatting and parsing", () => {
  it("never shows -0, and reads decimal commas", () => {
    expect(formatAmount(-1e-16)).toBe("0");
    expect(parseNumber("2,5")).toBe(2.5);
    expect(parseNumber(" 3 ")).toBe(3);
    expect(parseNumber("")).toBeNaN();
  });
});

describe("daysBetween", () => {
  it("counts calendar days", () => {
    expect(daysBetween(at(2026, 11, 30, 23), at(2026, 12, 1, 1))).toBe(1);
    expect(daysBetween(at(2026, 12, 1, 1), at(2026, 12, 1, 23))).toBe(0);
  });
});

describe("date-time inputs", () => {
  it("round-trips local times at minute precision", () => {
    const date = new Date(2026, 2, 8, 9, 5, 42);
    expect(toDateTimeInput(date)).toBe("2026-03-08T09:05");
    expect(fromDateTimeInput("2026-03-08T09:05")?.getTime()).toBe(new Date(2026, 2, 8, 9, 5).getTime());
    expect(fromDateTimeInput("2026-03-08T09:05:30")?.getTime()).toBe(new Date(2026, 2, 8, 9, 5, 30).getTime());
    expect(fromDateTimeInput("")).toBeNull();
  });
});
