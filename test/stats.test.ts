import { describe, expect, it } from "vitest";
import type { UsageEvent } from "../src/client/model";
import {
  bucketize,
  daysBetween,
  formatAmount,
  fromDateTimeInput,
  hourOfDay,
  limitMilestones,
  limitStatus,
  parseNumber,
  rollingAverage,
  startOf,
  toDateInput,
  toDateTimeInput,
  usualByTimeOfDay,
  whenTotalAtMost,
} from "../src/client/stats";
import type { Limit } from "../src/client/model";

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

  it("buckets by real hours", () => {
    const now = at(2026, 11, 30, 18) + 25 * 60_000;
    const buckets = bucketize([ev(at(2026, 11, 29, 19)), ev(at(2026, 11, 30, 18) + 60_000, 2)], "hour", 24, now);
    expect(buckets).toHaveLength(24);
    expect(buckets.slice(1).every((b, i) => b.start.getTime() - buckets[i].start.getTime() === 3_600_000)).toBe(true);
    expect(buckets[0].total).toBe(1); // 7pm yesterday
    expect(buckets[23].total).toBe(2); // The current hour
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

describe("usualByTimeOfDay", () => {
  it("averages what was logged by this time of day on the days before today", () => {
    const now = at(2026, 12, 2, 15); // 3pm
    const events = [
      ev(at(2026, 11, 29, 9), 9), // Outside the 2 days
      ev(at(2026, 11, 30, 9), 2),
      ev(at(2026, 12, 1, 14), 4),
      ev(at(2026, 12, 1, 16), 8), // After 3pm
      ev(at(2026, 12, 2, 9), 5), // Today
    ];
    expect(usualByTimeOfDay(events, 2, now)).toBe(3);
    expect(usualByTimeOfDay(events, 0, now)).toBeNull();
  });
});

describe("whenTotalAtMost", () => {
  const limit: Limit = { value: 3, window: 24, unit: "hour" };
  const now = at(2026, 12, 2, 18);
  const events = [ev(at(2026, 12, 1, 9), 5), ev(at(2026, 12, 2, 8)), ev(at(2026, 12, 2, 10)), ev(at(2026, 12, 2, 10)), ev(at(2026, 12, 2, 14))];

  it("is the moment enough entries have left the rolling window", () => {
    // 4 of 3: back at the limit once 8am has aged out.
    expect(whenTotalAtMost(events, limit, now, 3)).toBe(at(2026, 12, 3, 8) + 1);
    // Room for 1 more takes the two 10am entries too, which leave together.
    const room = whenTotalAtMost(events, limit, now, 2)!;
    expect(room).toBe(at(2026, 12, 3, 10) + 1);
    expect(limitStatus(events, limit, room, 1)!.state).toBe("ok");
    expect(limitStatus(events, limit, room - 1, 1)!.state).toBe("over");
    expect(whenTotalAtMost(events, limit, now, 0)).toBe(at(2026, 12, 3, 14) + 1);
  });

  it("is now if the total is already low enough, and never for a negative target", () => {
    expect(whenTotalAtMost(events, limit, now, 4)).toBe(now);
    expect(whenTotalAtMost(events, limit, now, -1)).toBeNull();
  });

  it("ignores float noise in decimal amounts", () => {
    const small = [ev(at(2026, 12, 2, 8), 0.1), ev(at(2026, 12, 2, 9), 0.2)];
    expect(whenTotalAtMost(small, { value: 0.3, window: 1, unit: "day" }, now, 0.3 - 0.1)).toBe(at(2026, 12, 3, 8) + 1);
  });
});

describe("limitMilestones", () => {
  const limit: Limit = { value: 4, window: 24, unit: "hour" };
  const now = at(2026, 12, 2, 18);
  const events = [ev(at(2026, 12, 2, 8)), ev(at(2026, 12, 2, 9)), ev(at(2026, 12, 2, 10)), ev(at(2026, 12, 2, 11))];

  it("counts down to room for the amount, half the limit, and all of it", () => {
    expect(limitMilestones(events, limit, now, 1)).toEqual([
      { label: "Room for 1", at: at(2026, 12, 3, 8) + 1 },
      { label: "Half reset", at: at(2026, 12, 3, 9) + 1 },
      { label: "Full reset", at: at(2026, 12, 3, 11) + 1 },
    ]);
    // Room for 3 comes after half the limit is free; one landing with another is dropped.
    expect(limitMilestones(events, limit, now, 3).map((m) => m.label)).toEqual(["Half reset", "Room for 3", "Full reset"]);
    expect(limitMilestones(events, limit, now, 2).map((m) => m.label)).toEqual(["Room for 2", "Full reset"]);
  });

  it("is empty when the amount fits now, and skips room for more than the limit", () => {
    expect(limitMilestones(events.slice(1), limit, now, 1)).toEqual([]);
    expect(limitMilestones(events, limit, now, 5).map((m) => m.label)).toEqual(["Half reset", "Full reset"]);
    expect(limitMilestones(events, limit, now, null)).toEqual([]); // At the limit, not over it
    expect(limitMilestones(events, { ...limit, value: 3 }, now, null).map((m) => m.label)).toEqual(["Half reset", "Full reset"]);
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
