import { describe, expect, it } from "vitest";
import type { UsageEvent } from "../src/client/model";
import {
  amountWithin,
  bucketize,
  bucketizeEvery,
  dayStart,
  daysBetween,
  firstMoment,
  formatAmount,
  fromDateTimeInput,
  historyDay,
  hourOfDay,
  limitMilestones,
  limitStatus,
  parseNumber,
  rollingAverage,
  startOf,
  sumSince,
  toDateInput,
  toDateTimeInput,
  usualByTimeOfDay,
  whenTotalAtMost,
} from "../src/client/stats";
import type { Limit } from "../src/client/model";

const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();
const ev = (ts: number, amount = 1): UsageEvent => ({ type: "event", trackerId: "t", ts, amount });
/** An amount spread over the period from `start` to `end`. */
const span = (start: number, end: number, amount: number): UsageEvent => ({ type: "event", trackerId: "t", start, ts: end, amount });
const HOUR = 3_600_000;

describe("startOf", () => {
  it("starts weeks on Monday", () => {
    expect(toDateInput(startOf("week", at(2026, 11, 30)))).toBe("2026-11-30"); // Monday
    expect(toDateInput(startOf("week", at(2026, 12, 6)))).toBe("2026-11-30"); // Sunday
    expect(toDateInput(startOf("month", at(2026, 12, 6)))).toBe("2026-12-01");
  });
});

describe("bucketizeEvery", () => {
  const MIN = 60_000;
  it("sums into clock-aligned buckets ending with the current one, splitting spans", () => {
    const now = at(2026, 11, 30, 18) + 12 * MIN; // 6:12 PM
    const events = [
      ev(at(2026, 11, 30, 17) + 59 * MIN, 9), // Before the first bucket.
      ev(at(2026, 11, 30, 18) + 1 * MIN), // 6:01
      span(at(2026, 11, 30, 18) + 3 * MIN, at(2026, 11, 30, 18) + 7 * MIN, 4), // 6:03-6:07: 2 + 2
      ev(at(2026, 11, 30, 18) + 11 * MIN, 0.5), // 6:11
    ];
    const buckets = bucketizeEvery(events, 5 * MIN, 3, now);
    expect(buckets.map((b) => toDateTimeInput(b.start))).toEqual(["2026-11-30T18:00", "2026-11-30T18:05", "2026-11-30T18:10"]);
    expect(buckets.map((b) => b.total)).toEqual([3, 2, 0.5]);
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

  it("counts days from 4am, so after midnight it's still the evening before", () => {
    const now = at(2026, 12, 3, 1); // 1am: still Dec 2's night
    const events = [
      ev(at(2026, 11, 30, 3), 9), // Before Nov 30's 4am: Nov 29's night, outside the 2 days
      ev(at(2026, 11, 30, 22), 2),
      ev(at(2026, 12, 2, 0), 4), // Dec 1's night, by 1am
      ev(at(2026, 12, 2, 2), 8), // After 1am
      ev(at(2026, 12, 1, 20), 6),
    ];
    expect(usualByTimeOfDay(events, 2, now)).toBe(6);
    expect(new Date(dayStart(now)).getTime()).toBe(at(2026, 12, 2, 4));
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

describe("historyDay", () => {
  it("keeps anything before 4am with the night before", () => {
    expect(toDateInput(historyDay(at(2026, 12, 4, 0)))).toBe("2026-12-03");
    expect(toDateInput(historyDay(at(2026, 12, 4, 3) + 59 * 60_000))).toBe("2026-12-03");
    expect(toDateInput(historyDay(at(2026, 12, 4, 4)))).toBe("2026-12-04");
    expect(toDateInput(historyDay(at(2026, 12, 1, 2)))).toBe("2026-11-30"); // Across a month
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

describe("entries spread over a period", () => {
  it("count the share of their amount that falls within a range", () => {
    const e = span(at(2026, 12, 2, 10), at(2026, 12, 2, 14), 4);
    expect(amountWithin(e, at(2026, 12, 2, 9), at(2026, 12, 2, 11))).toBe(1);
    expect(amountWithin(e, at(2026, 12, 2, 13), Infinity)).toBe(1);
    expect(amountWithin(e, at(2026, 12, 2, 14), Infinity)).toBe(0);
    // A start that isn't before the end is a single moment.
    expect(amountWithin({ ...ev(at(2026, 12, 2, 10), 4), start: at(2026, 12, 2, 10) }, at(2026, 12, 2, 10), Infinity)).toBe(4);
    expect(firstMoment([ev(at(2026, 12, 2, 9)), e, ev(at(2026, 12, 2, 15))])).toBe(at(2026, 12, 2, 9));
    expect(firstMoment([span(at(2026, 12, 1, 8), at(2026, 12, 2, 16), 1), ev(at(2026, 12, 2, 9))].sort((a, b) => a.ts - b.ts))).toBe(at(2026, 12, 1, 8));
  });

  it("split across the days and hours they cover", () => {
    const now = at(2026, 11, 30, 18);
    // 4 from 10pm to 2am: 2 on each side of midnight.
    const events = [ev(at(2026, 11, 29, 20)), span(at(2026, 11, 29, 22), at(2026, 11, 30, 2), 4), ev(at(2026, 11, 30, 9))];
    expect(bucketize(events, "day", 2, now).map((b) => b.total)).toEqual([3, 3]);
    expect(sumSince(events, startOf("day", now).getTime())).toBe(3);
    const hours = bucketize(events, "hour", 24, now);
    expect(hours.find((b) => b.start.getTime() === at(2026, 11, 29, 23))!.total).toBe(1);
    expect(hours.find((b) => b.start.getTime() === at(2026, 11, 30, 1))!.total).toBe(1);
  });

  it("split by hour of day, only within the days asked for", () => {
    const now = at(2026, 12, 2, 20);
    const hours = hourOfDay([span(at(2026, 12, 1, 22), at(2026, 12, 2, 1), 3), span(at(2026, 12, 2, 9), at(2026, 12, 2, 11) + HOUR / 2, 5)], 1, now);
    expect(hours[23]).toBe(0); // Yesterday is outside the 1 day.
    expect(hours[0]).toBe(1);
    expect(hours[9]).toBe(2);
    expect(hours[11]).toBe(1);
    // Up to now, not past it.
    const partway = hourOfDay([span(at(2026, 12, 2, 19), at(2026, 12, 2, 21), 2)], 1, at(2026, 12, 2, 19) + HOUR / 2);
    expect(partway[19]).toBeCloseTo(0.5, 5);
    expect(partway[20]).toBe(0);
  });

  it("count toward what's usual by this time of day up to that time", () => {
    const now = at(2026, 12, 2, 15); // 3pm
    expect(usualByTimeOfDay([span(at(2026, 12, 1, 14), at(2026, 12, 1, 16), 4)], 1, now)).toBe(2);
  });

  it("count toward a limit for the part within its window", () => {
    const limit: Limit = { value: 3, window: 24, unit: "hour" };
    const now = at(2026, 12, 2, 18);
    // Yesterday 4pm to 8pm, so the last 2 of its 4 hours are within the past 24.
    expect(limitStatus([span(at(2026, 12, 1, 16), at(2026, 12, 1, 20), 4), ev(at(2026, 12, 2, 9))], limit, now)).toEqual({ total: 3, limit: 3, state: "at" });
  });

  it("drain out of a limit's window steadily", () => {
    const limit: Limit = { value: 2, window: 24, unit: "hour" };
    const now = at(2026, 12, 2, 18);
    // 4 spread over 8am to noon, and 1 at 9am.
    const events = [span(at(2026, 12, 2, 8), at(2026, 12, 2, 12), 4), ev(at(2026, 12, 2, 9))].sort((a, b) => a.ts - b.ts);
    // 8am-9am drains 1, 9am drops 1, 9am-10am drains 1 more.
    const room = whenTotalAtMost(events, limit, now, 2)!;
    expect(Math.abs(room - at(2026, 12, 3, 10))).toBeLessThanOrEqual(1);
    expect(limitStatus(events, limit, room)!.total).toBeLessThanOrEqual(2);
    expect(limitStatus(events, limit, room - 60_000)!.total).toBeGreaterThan(2);
    expect(whenTotalAtMost(events, limit, now, 0)).toBe(at(2026, 12, 3, 12));
    // Partway through draining already.
    const later = at(2026, 12, 3, 8) + HOUR / 2;
    expect(Math.abs(whenTotalAtMost(events, limit, later, 3)! - (at(2026, 12, 3, 9) + 1))).toBeLessThanOrEqual(1);
    expect(limitMilestones(events, { ...limit, value: 4 }, now, 1).map((m) => m.label)).toEqual(["Room for 1", "Half reset", "Full reset"]);
  });
});
