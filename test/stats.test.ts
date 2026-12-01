import { describe, expect, it } from "vitest";
import type { Limit, UsageEvent } from "../src/client/model";
import {
  bucketize,
  effectiveLimit,
  hourOfDay,
  limitStatuses,
  nextTaperStep,
  rollingAverage,
  startOf,
  taperEndDate,
  toDateInput,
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

describe("tapering limits", () => {
  const limit: Limit = { value: 10, taper: { step: 2, everyDays: 3, floor: 1, startDate: "2026-11-01" } };

  it("steps down every N days to the floor", () => {
    expect(effectiveLimit(limit, new Date(2026, 9, 30))).toBe(10); // before start
    expect(effectiveLimit(limit, new Date(2026, 10, 1))).toBe(10);
    expect(effectiveLimit(limit, new Date(2026, 10, 3))).toBe(10);
    expect(effectiveLimit(limit, new Date(2026, 10, 4))).toBe(8);
    expect(effectiveLimit(limit, new Date(2026, 10, 13))).toBe(2);
    expect(effectiveLimit(limit, new Date(2026, 10, 16))).toBe(1);
    expect(effectiveLimit(limit, new Date(2027, 0, 1))).toBe(1);
  });

  it("reports when it reaches the floor and the next step", () => {
    expect(toDateInput(taperEndDate(limit)!)).toBe("2026-11-16");
    expect(toDateInput(nextTaperStep(limit, at(2026, 11, 5))!)).toBe("2026-11-07");
    expect(nextTaperStep(limit, at(2026, 11, 20))).toBeNull();
  });

  it("handles fixed limits", () => {
    expect(effectiveLimit({ value: 5 }, new Date())).toBe(5);
    expect(taperEndDate({ value: 5 })).toBeNull();
  });
});

describe("limitStatuses", () => {
  it("compares today's and this week's totals to limits, including a pending amount", () => {
    const now = at(2026, 12, 2, 18); // Wednesday
    const events = [ev(at(2026, 11, 30), 3), ev(at(2026, 12, 2, 9), 2)];
    const statuses = limitStatuses(events, { day: { value: 3 }, week: { value: 5 } }, now);
    expect(statuses).toEqual([
      { period: "day", total: 2, limit: 3, state: "ok" },
      { period: "week", total: 5, limit: 5, state: "at" },
    ]);
    expect(limitStatuses(events, { day: { value: 3 } }, now, 1.5)[0].state).toBe("over");
    expect(limitStatuses([], { day: { value: 0 } }, now)[0].state).toBe("ok");
  });
});
