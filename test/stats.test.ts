import { afterEach, describe, expect, it } from "vitest";
import type { UsageEvent } from "../src/client/model";
import {
  addPeriods,
  amountWithin,
  bucketize,
  bucketizeEvery,
  costOf,
  crossings,
  DAY_START_HOURS,
  DEFAULT_DAY_START_HOUR,
  dayStart,
  dayStartHour,
  daysBetween,
  periodStart,
  firstMoment,
  formatAmount,
  formatMoney,
  fromDateTimeInput,
  goalMilestones,
  goalStatus,
  historyDay,
  hourOfDay,
  lastLogged,
  inventoryLeft,
  limitMilestones,
  peakRollingTotal,
  limitStatus,
  nextGoalDue,
  roomFor,
  parseNumber,
  rollingAverage,
  startOf,
  sumSince,
  totalSoFar,
  unitCost,
  toDateInput,
  toDateTimeInput,
  usualByTimeOfDay,
  whenTotalAtMost,
} from "../src/client/stats";
import { normalizeTracker, settingsAt, withChange, type Goal, type Limit, type Tracker } from "../src/client/model";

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
  it("sums events into days that run from 4am, ending today", () => {
    const now = at(2026, 11, 30, 18);
    const events = [ev(at(2026, 11, 27), 9), ev(at(2026, 11, 28, 1)), ev(at(2026, 11, 28, 23), 2.5), ev(at(2026, 11, 30, 8))];
    const buckets = bucketize(events, "day", 3, now);
    expect(buckets.map((b) => toDateTimeInput(b.start))).toEqual(["2026-11-28T04:00", "2026-11-29T04:00", "2026-11-30T04:00"]);
    // 1am on the 28th is the 27th's night.
    expect(buckets.map((b) => b.total)).toEqual([2.5, 0, 1]);
    expect(bucketize(events, "day", 3, now, 1)[0].total).toBe(10);
  });

  it("ends with the day still going on after midnight", () => {
    const now = at(2026, 12, 4, 3); // Friday 3am: still Thursday's
    const events = [ev(at(2026, 12, 3, 9)), ev(at(2026, 12, 3, 22), 2), ev(at(2026, 12, 4, 1), 3)];
    const buckets = bucketize(events, "day", 2, now);
    expect(buckets.map((b) => toDateInput(b.start))).toEqual(["2026-12-02", "2026-12-03"]);
    expect(buckets.map((b) => b.total)).toEqual([0, 6]);
  });

  it("starts weeks at 4am Monday and months at 4am on the 1st", () => {
    // Monday 2am is still the week before; the 1st at 3am, the month before.
    const weeks = bucketize([ev(at(2026, 11, 30, 2)), ev(at(2026, 11, 30, 5), 2)], "week", 2, at(2026, 12, 1));
    expect(weeks.map((b) => toDateTimeInput(b.start))).toEqual(["2026-11-23T04:00", "2026-11-30T04:00"]);
    expect(weeks.map((b) => b.total)).toEqual([1, 2]);
    const months = bucketize([ev(at(2026, 12, 1, 3)), ev(at(2026, 12, 1, 4), 2)], "month", 2, at(2026, 12, 2));
    expect(months.map((b) => toDateTimeInput(b.start))).toEqual(["2026-11-01T04:00", "2026-12-01T04:00"]);
    expect(months.map((b) => b.total)).toEqual([1, 2]);
  });

  it("keeps every day at 4am to 4am through DST changes, whatever the time zone", () => {
    const days = bucketize([], "day", 366, at(2026, 12, 31));
    for (const [i, b] of days.entries()) {
      expect(b.start.getHours()).toBe(4);
      expect(b.start.getMinutes()).toBe(0);
      if (i) expect(daysBetween(days[i - 1].start.getTime(), b.start.getTime())).toBe(1);
    }
    const weeks = bucketize([], "week", 53, at(2026, 12, 31));
    expect(weeks.every((b) => b.start.getDay() === 1 && b.start.getHours() === 4)).toBe(true);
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

describe("periodStart", () => {
  it("starts days at 4am, so the hours after midnight count toward the day before", () => {
    expect(toDateTimeInput(periodStart("day", at(2026, 12, 4, 3) + 59 * 60_000))).toBe("2026-12-03T04:00");
    expect(toDateTimeInput(periodStart("day", at(2026, 12, 4, 4)))).toBe("2026-12-04T04:00");
    expect(toDateTimeInput(periodStart("day", at(2026, 12, 4, 0)))).toBe("2026-12-03T04:00");
    expect(dayStart(at(2026, 12, 4, 3))).toBe(at(2026, 12, 3, 4));
    expect(dayStart(at(2026, 12, 4, 23))).toBe(at(2026, 12, 4, 4));
  });

  it("starts weeks on Monday and months on the 1st, at 4am", () => {
    expect(toDateTimeInput(periodStart("week", at(2026, 11, 30, 3)))).toBe("2026-11-23T04:00"); // Monday 3am
    expect(toDateTimeInput(periodStart("week", at(2026, 11, 30, 4)))).toBe("2026-11-30T04:00");
    expect(toDateTimeInput(periodStart("month", at(2026, 12, 1, 3)))).toBe("2026-11-01T04:00");
    expect(toDateTimeInput(periodStart("month", at(2027, 1, 1, 1)))).toBe("2026-12-01T04:00"); // New Year's night
    expect(toDateTimeInput(periodStart("hour", at(2026, 12, 4, 3) + 59 * 60_000))).toBe("2026-12-04T03:00");
  });

  it("adds whole periods, staying at 4am", () => {
    const day = periodStart("day", at(2026, 3, 8, 12)); // A DST change in North America
    expect(toDateTimeInput(addPeriods("day", day, -1))).toBe("2026-03-07T04:00");
    expect(toDateTimeInput(addPeriods("day", day, 1))).toBe("2026-03-09T04:00");
    expect(toDateTimeInput(addPeriods("week", periodStart("week", at(2026, 12, 2)), 1))).toBe("2026-12-07T04:00");
    expect(toDateTimeInput(addPeriods("month", periodStart("month", at(2026, 12, 2)), 1))).toBe("2027-01-01T04:00");
  });
});

describe("today, late at night", () => {
  // Thursday night: 3 before midnight, then 2 more after it.
  const events = [ev(at(2026, 12, 3, 21)), ev(at(2026, 12, 3, 22)), ev(at(2026, 12, 3, 23) + 30 * 60_000), ev(at(2026, 12, 4, 0) + 30 * 60_000), ev(at(2026, 12, 4, 2))];

  it("still counts the evening before until 4am", () => {
    expect(sumSince(events, dayStart(at(2026, 12, 4, 3)))).toBe(5);
    expect(sumSince(events, dayStart(at(2026, 12, 4, 3) + 59 * 60_000))).toBe(5);
    expect(sumSince(events, dayStart(at(2026, 12, 4, 4)))).toBe(0);
    // Before midnight, the same day's total so far.
    const evening = at(2026, 12, 3, 23) + 45 * 60_000;
    expect(sumSince(events, dayStart(evening), evening + 1)).toBe(3);
  });

  it("is what History lists under that day", () => {
    const thursday = events.filter((e) => historyDay(e.ts).getTime() === historyDay(at(2026, 12, 4, 3)).getTime());
    expect(thursday).toHaveLength(5);
  });

  it("is compared with the same stretch of earlier nights", () => {
    // The next night at 3am, Thursday's 4am to Friday's 3am is the 1 day before.
    expect(usualByTimeOfDay(events, 1, at(2026, 12, 5, 3))).toBe(5);
    // At 1am, only what was logged by 1am counts.
    expect(usualByTimeOfDay(events, 1, at(2026, 12, 5, 1))).toBe(4);
  });
});

describe("days starting at another hour", () => {
  afterEach(() => {
    dayStartHour.value = DEFAULT_DAY_START_HOUR;
  });

  it("runs calendar days from midnight", () => {
    dayStartHour.value = 0;
    expect(toDateInput(historyDay(at(2026, 12, 4, 0)))).toBe("2026-12-04");
    expect(toDateTimeInput(periodStart("day", at(2026, 12, 4, 0) + 30 * 60_000))).toBe("2026-12-04T00:00");
    expect(toDateTimeInput(periodStart("week", at(2026, 11, 30, 2)))).toBe("2026-11-30T00:00");
    expect(toDateTimeInput(addPeriods("month", periodStart("month", at(2026, 12, 2)), 1))).toBe("2027-01-01T00:00");
    // Thursday 11pm and Friday 1am are different days.
    const events = [ev(at(2026, 12, 3, 23), 2), ev(at(2026, 12, 4, 1), 3)];
    expect(bucketize(events, "day", 2, at(2026, 12, 4, 2)).map((b) => b.total)).toEqual([2, 3]);
    expect(usualByTimeOfDay(events, 1, at(2026, 12, 5, 2))).toBe(3);
  });

  it("keeps the night before until a later hour", () => {
    dayStartHour.value = 6;
    expect(toDateInput(historyDay(at(2026, 12, 4, 5) + 59 * 60_000))).toBe("2026-12-03");
    expect(toDateInput(historyDay(at(2026, 12, 4, 6)))).toBe("2026-12-04");
    expect(dayStart(at(2026, 12, 4, 5))).toBe(at(2026, 12, 3, 6));
    // 5am Friday is Thursday night's, compared with the same stretch the night before.
    const events = [ev(at(2026, 12, 3, 4)), ev(at(2026, 12, 3, 23), 2), ev(at(2026, 12, 4, 5), 3)];
    expect(sumSince(events, dayStart(at(2026, 12, 4, 5) + 30 * 60_000))).toBe(5);
    expect(usualByTimeOfDay(events, 1, at(2026, 12, 5, 5) + 30 * 60_000)).toBe(5);
  });

  it("puts every moment within the day it counts toward, through DST changes, whatever the time zone", () => {
    for (const hour of DAY_START_HOURS) {
      dayStartHour.value = hour;
      for (let ts = at(2026, 1, 1, 0) + 17 * 60_000; ts < at(2027, 1, 1, 0); ts += HOUR) {
        const day = periodStart("day", ts);
        expect(day.getTime()).toBeLessThanOrEqual(ts);
        expect(addPeriods("day", day, 1).getTime()).toBeGreaterThan(ts);
        expect(toDateInput(day)).toBe(toDateInput(historyDay(ts)));
      }
    }
  });
});

describe("rollingAverage", () => {
  it("averages a trailing window that never reaches back before the data starts", () => {
    expect(rollingAverage([1, 2, 3, 4], 2)).toEqual([1, 1.5, 2.5, 3.5]);
    expect(rollingAverage([9, 9, 3, 4, 5], 2, 2)).toEqual([null, null, 3, 3.5, 4.5]);
  });
});

describe("hourOfDay", () => {
  it("totals by hour of day within a range, not including its end", () => {
    const events = [ev(at(2026, 11, 1, 9)), ev(at(2026, 11, 29, 9)), ev(at(2026, 11, 30, 2), 4), ev(at(2026, 11, 30, 9), 2)];
    const hours = hourOfDay(events, at(2026, 11, 23, 4), at(2026, 11, 30, 9));
    expect(hours[9]).toBe(1);
    expect(hours[2]).toBe(4);
    expect(hourOfDay(events, at(2026, 11, 23, 4), at(2026, 11, 30, 9) + 1)[9]).toBe(3);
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

describe("peakRollingTotal", () => {
  const limit: Limit = { value: 4, window: 2, unit: "day" };
  const events = [ev(at(2026, 12, 1, 9), 2), ev(at(2026, 12, 2, 9), 1), ev(at(2026, 12, 2, 20), 1), ev(at(2026, 12, 3, 12), 3)];
  const day = (d: number) => [at(2026, 12, d, 0), at(2026, 12, d + 1, 0) - 1] as const;

  it("is the most within the window at any moment in the stretch, not just at its end", () => {
    const now = at(2026, 12, 6, 0);
    // Dec 2: all 4 by 8pm. Dec 3: the 2 from Dec 1 drops out at 9am, then 3 more at noon.
    expect(peakRollingTotal(events, limit, ...day(2), now)).toBe(4);
    expect(peakRollingTotal(events, limit, ...day(3), now)).toBe(5);
    // Nothing logged on Dec 4 or 5: what's still in the window as each begins.
    expect(peakRollingTotal(events, limit, ...day(4), now)).toBe(5);
    expect(peakRollingTotal(events, limit, ...day(5), now)).toBe(3);
  });

  it("stops at now, and is null for a stretch after it", () => {
    const now = at(2026, 12, 3, 11);
    expect(peakRollingTotal(events, limit, ...day(3), now)).toBe(4);
    expect(peakRollingTotal(events, limit, ...day(4), now)).toBeNull();
  });
});

describe("inventoryLeft", () => {
  it("takes what's logged after the count was entered from it", () => {
    const set = at(2026, 12, 2, 10);
    const events = [ev(at(2026, 12, 2, 9), 2), ev(set + 1), ev(at(2026, 12, 2, 12), 1.5), ev(at(2026, 12, 2, 20), 3)];
    // Not the 2 before it was entered, or the 3 logged ahead of time.
    expect(inventoryLeft(events, { count: 10, at: set }, at(2026, 12, 2, 18))).toBe(7.5);
    expect(inventoryLeft(events, { count: 3, at: set }, at(2026, 12, 2, 21))).toBe(-2.5);
  });

  it("takes only the part of an entry spread over a period that came after it", () => {
    const events = [span(at(2026, 12, 2, 8), at(2026, 12, 2, 12), 4)];
    expect(inventoryLeft(events, { count: 10, at: at(2026, 12, 2, 10) }, at(2026, 12, 2, 18))).toBe(8);
  });
});

describe("cost", () => {
  it("is the price divided by how many it's for", () => {
    expect(unitCost({ cost: { price: 12, per: 20 } })).toBeCloseTo(0.6);
    expect(unitCost({ cost: { price: 0.5, per: 1 } })).toBe(0.5);
    expect(unitCost({})).toBeNull();
    expect(unitCost({ cost: { price: 0, per: 1 } })).toBeNull();
    expect(unitCost({ cost: { price: 12, per: 0 } })).toBeNull();
  });

  it("shows what an amount comes to, to the cent", () => {
    const pack = { cost: { price: 12, per: 20 } };
    expect(costOf(pack, 5)).toBe("$3.00");
    expect(costOf(pack, 0)).toBe("$0.00");
    expect(costOf(pack, 0.5)).toBe("$0.30");
    expect(costOf({}, 5)).toBeNull();
  });

  it("drops the cents from $1,000, and never shows a cost as nothing", () => {
    expect(formatMoney(999.99)).toBe(`$${(999.99).toLocaleString(undefined, { minimumFractionDigits: 2 })}`);
    expect(formatMoney(999.999)).toBe(`$${(1000).toLocaleString()}`);
    expect(formatMoney(2190)).toBe(`$${(2190).toLocaleString()}`);
    expect(formatMoney(0.004)).toBe("<$0.01");
    expect(formatMoney(0.005)).toBe("$0.01");
    expect(formatMoney(0)).toBe("$0.00");
  });
});

describe("limitMilestones", () => {
  const limit: Limit = { value: 4, window: 24, unit: "hour" };
  const now = at(2026, 12, 2, 18);
  const events = [ev(at(2026, 12, 2, 8)), ev(at(2026, 12, 2, 9)), ev(at(2026, 12, 2, 10)), ev(at(2026, 12, 2, 11))];

  it("counts down to the next room, half the limit, and all of it", () => {
    expect(limitMilestones(events, limit, now, 1)).toEqual([
      { label: "Room for 1", at: at(2026, 12, 3, 8) + 1 },
      { label: "Half reset", at: at(2026, 12, 3, 9) + 1 },
      { label: "Full reset", at: at(2026, 12, 3, 11) + 1 },
    ]);
    // The first room comes at the same time whatever the amount: it doesn't wait for room for all of it.
    expect(limitMilestones(events, limit, now, 3).map((m) => m.label)).toEqual(["Room for 1", "Half reset", "Full reset"]);
    expect(limitMilestones(events, limit, now, 2)[0]).toEqual({ label: "Room for 1", at: at(2026, 12, 3, 8) + 1 });
  });

  it("with some room already, counts down to when there's more", () => {
    expect(limitMilestones(events, { ...limit, value: 4.5 }, now, 1)[0]).toEqual({ label: "Room for 1.500", at: at(2026, 12, 3, 8) + 1 });
    expect(limitMilestones(events, { ...limit, value: 4.5 }, now, 2)[0]).toEqual({ label: "Room for 1.500", at: at(2026, 12, 3, 8) + 1 });
  });

  it("while an entry spread over a period drains out, counts down to room for the amount instead", () => {
    const draining = [span(now - 25 * HOUR, now - 20 * HOUR, 3), ev(now - 2 * HOUR, 1.5)];
    const first = limitMilestones(draining, limit, now, 1)[0];
    expect(first.label).toBe("Room for 1");
    expect(first.at).toBe(now + 1.5 * HOUR);
    expect(limitMilestones(draining, limit, now, null)).toEqual([]);
    expect(limitMilestones(draining, limit, now, 5).map((m) => m.label)).toEqual(["Half reset", "Room for 4"]);
    expect(limitMilestones(draining, limit, now, 5)[1].at).toBe(now + 22 * HOUR + 1);
  });

  it("counts down to room for the amount when an entry spread over a period starts draining out first", () => {
    const soon = [span(now - 23.5 * HOUR, now - 22 * HOUR, 2), ev(now - 2 * HOUR), ev(now - HOUR)];
    const first = limitMilestones(soon, limit, now, 1)[0];
    expect(first.label).toBe("Room for 1");
    expect(first.at).toBe(now + 1.25 * HOUR);
    const over = [span(now - 23 * HOUR, now - HOUR, 5)];
    expect(limitMilestones(over, limit, now, null)[0].label).toBe("Room for 0.001");
    expect(limitMilestones(over, limit, now, 5)[0].at).toBe(limitMilestones(over, limit, now, null)[0].at);
    expect(limitMilestones(over, limit, now, 1)[0]).toEqual({ label: "Room for 1", at: now + 9.8 * HOUR });
    expect(limitMilestones(soon, limit, now, 3)).toEqual([
      { label: "Half reset", at: now + 2 * HOUR },
      { label: "Room for 3", at: now + 22 * HOUR + 1 },
      { label: "Full reset", at: now + 23 * HOUR + 1 },
    ]);
  });

  it("shows all the room there is then, not just the smallest bit more", () => {
    // 2 logged at 8am drops out all at once: room for 2 then.
    const big = [ev(at(2026, 12, 2, 8), 2), ev(at(2026, 12, 2, 9)), ev(at(2026, 12, 2, 10)), ev(at(2026, 12, 2, 11))];
    expect(limitMilestones(big, { ...limit, value: 5 }, now, 1)[0]).toEqual({ label: "Room for 2", at: at(2026, 12, 3, 8) + 1 });
    expect(limitMilestones(big, { ...limit, value: 5 }, now, 0.5)[0].label).toBe("Room for 2");
  });

  it("is empty when the amount fits now", () => {
    expect(limitMilestones(events.slice(1), limit, now, 1)).toEqual([]);
    expect(limitMilestones(events, limit, now, 5).map((m) => m.label)).toEqual(["Room for 1", "Half reset", "Full reset"]);
    expect(limitMilestones(events, limit, now, null)).toEqual([]); // At the limit, not over it
    expect(limitMilestones(events, { ...limit, value: 3 }, now, null).map((m) => m.label)).toEqual(["Room for 1", "Half reset", "Full reset"]);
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

describe("goalStatus", () => {
  it("totals a rolling window ending now, and is met at the goal or past it", () => {
    const now = at(2026, 12, 2, 9);
    const events = [ev(at(2026, 11, 25, 8)), ev(at(2026, 12, 1, 10))];
    const goal: Goal = { value: 2, window: 7, unit: "day" };
    // Nov 25 8am is just over 7 days back.
    expect(goalStatus(events, goal, now)).toEqual({ total: 1, goal: 2, state: "short" });
    expect(goalStatus(events, { ...goal, window: 8 }, now)).toEqual({ total: 2, goal: 2, state: "met" });
    expect(goalStatus(events, { ...goal, value: 1 }, now)!.state).toBe("met");
  });

  it("includes a pending amount, and is null without a goal", () => {
    const now = at(2026, 12, 2, 18);
    const events = [ev(at(2026, 12, 2, 9), 0.1)];
    expect(goalStatus(events, { value: 0.3, window: 1, unit: "day" }, now, 0.2)!.state).toBe("met"); // Not 0.30000000000000004 short
    expect(goalStatus(events, undefined, now)).toBeNull();
  });
});

describe("goalMilestones", () => {
  const goal: Goal = { value: 2, window: 7, unit: "day" };
  const now = at(2026, 12, 2, 18);

  it("counts down to when the goal falls short, if nothing more is logged", () => {
    const events = [ev(at(2026, 11, 27, 9)), ev(at(2026, 11, 30, 9)), ev(at(2026, 12, 1, 9))];
    // 3 of 2: still met when Nov 27 ages out, short once Nov 30 does.
    const [due] = goalMilestones(events, goal, now);
    expect(due).toEqual({ label: "Need 1", at: at(2026, 12, 7, 9) + 1 });
    expect(goalStatus(events, goal, due.at - 1)!.state).toBe("met");
    expect(goalStatus(events, goal, due.at)!.state).toBe("short");
  });

  it("is empty when the goal isn't met", () => {
    expect(goalMilestones([ev(at(2026, 12, 1, 9))], goal, now)).toEqual([]);
    expect(goalMilestones([], goal, now)).toEqual([]);
  });

  it("drains an entry spread over a period steadily", () => {
    // 4 over noon to 4pm today: 2 of it has left the window by 2pm a week on.
    const events = [span(at(2026, 12, 2, 12), at(2026, 12, 2, 16), 4)];
    const [due] = goalMilestones(events, { ...goal, value: 3 }, now);
    expect(Math.abs(due.at - at(2026, 12, 9, 13))).toBeLessThan(1000);
    expect(goalStatus(events, { ...goal, value: 3 }, due.at)!.state).toBe("short");
    expect(goalStatus(events, { ...goal, value: 3 }, due.at - 60_000)!.state).toBe("met");
    expect(due.label).toBe("Need 0.001");
  });

  it("says how much it falls short by then", () => {
    // 5 then 1: short by 4 of 6 once the 5 ages out.
    const [due] = goalMilestones([ev(at(2026, 11, 27, 9), 5), ev(at(2026, 12, 1, 9))], { ...goal, value: 6 }, now);
    expect(due.label).toBe("Need 5");
  });
});

describe("crossings", () => {
  const limit: Limit = { value: 3, window: 1, unit: "day" };
  const goal: Goal = { value: 2, window: 1, unit: "day" };
  const tracker: Tracker = { type: "tracker", name: "t", createdAt: 0, limits: [limit], goals: [goal] };
  const now = at(2026, 12, 2, 18);
  const events = [ev(at(2026, 12, 2, 9))];

  it("says when an entry meets a goal or puts the tracker over a limit", () => {
    expect(crossings(tracker, events, events, ev(now), now)).toEqual({ crossed: null, met: { goal, status: { total: 2, goal: 2, state: "met" } } });
    expect(crossings(tracker, events, events, ev(now, 3), now)).toEqual({
      crossed: { limit, status: { total: 4, limit: 3, state: "over" } },
      met: { goal, status: { total: 4, goal: 2, state: "met" } },
    });
    expect(crossings(tracker, events, events, ev(now, 0.5), now)).toEqual({ crossed: null, met: null });
  });

  it("only when it's that entry that does it", () => {
    const already = [...events, ev(at(2026, 12, 2, 10), 3)];
    expect(crossings(tracker, already, already, ev(now), now)).toEqual({ crossed: null, met: null });
    // Editing the 3 down to 1 leaves it met and no longer over: neither is news.
    expect(crossings(tracker, already, events, ev(at(2026, 12, 2, 10)), now)).toEqual({ crossed: null, met: null });
  });

  it("counts only the part of a period within each window", () => {
    // 2 over the 2 days to now: 1 of it within the past day.
    expect(crossings(tracker, events, events, span(now - 2 * 86_400_000, now, 2), now).met?.status).toEqual({ total: 2, goal: 2, state: "met" });
    expect(crossings({ ...tracker, goals: undefined, limits: undefined }, events, events, ev(now, 10), now)).toEqual({ crossed: null, met: null });
  });

  it("checks every limit and goal, and says which one", () => {
    // Less than 2 in 4 hours and 6 in 24 hours; 1 this afternoon and 4 this morning.
    const short: Limit = { value: 2, window: 4, unit: "hour" };
    const long: Limit = { value: 6, window: 24, unit: "hour" };
    const both: Tracker = { type: "tracker", name: "t", createdAt: 0, limits: [short, long] };
    const logged = [ev(at(2026, 12, 2, 9), 4), ev(at(2026, 12, 2, 17))];
    // 1 more fits both: 2 of 2 in 4 hours, 6 of 6 in 24.
    expect(crossings(both, logged, logged, ev(now), now).crossed).toBeNull();
    // 2 more is over the 4-hour limit (and the day's).
    expect(crossings(both, logged, logged, ev(now, 2), now).crossed).toEqual({ limit: short, status: { total: 3, limit: 2, state: "over" } });
    // Late at night the 4-hour window is clear, but the day's isn't.
    const later = at(2026, 12, 2, 23);
    expect(crossings(both, logged, logged, ev(later, 2), later).crossed).toEqual({ limit: long, status: { total: 7, limit: 6, state: "over" } });

    const goals: Tracker = { type: "tracker", name: "t", createdAt: 0, goals: [{ value: 1, window: 2, unit: "hour" }, goal] };
    // 1 now meets both the 2-hour goal and the day's: it says the first.
    expect(crossings(goals, events, events, ev(now), now).met?.goal).toEqual(goals.goals![0]);
  });
});

describe("roomFor", () => {
  const short: Limit = { value: 2, window: 4, unit: "hour" };
  const long: Limit = { value: 6, window: 24, unit: "hour" };
  const now = at(2026, 12, 2, 18);

  it("is when there's room under every limit, and how much there is then", () => {
    // 4 at 9am and 2 at 5pm: the 4-hour limit has room for 2 at 9:00:01pm, but the day's has none
    // until 9am tomorrow, when the 4 leaves it with room for 4 (and the 4-hour one still has 2).
    const events = [ev(at(2026, 12, 2, 9), 4), ev(at(2026, 12, 2, 17), 2)];
    expect(roomFor(events, [short], now)).toEqual({ label: "Room for 2", at: at(2026, 12, 2, 21) + 1 });
    expect(roomFor(events, [short, long], now)).toEqual({ label: "Room for 2", at: at(2026, 12, 3, 9) + 1 });
    expect(roomFor(events, [{ ...short, value: 9 }, long], now)).toEqual({ label: "Room for 4", at: at(2026, 12, 3, 9) + 1 });
  });

  it("says the room to 3 decimals, rounded down", () => {
    const events = [ev(at(2026, 12, 2, 9), 1.5), ev(at(2026, 12, 2, 17), 0.5)];
    // 1.5 at 9am and 0.5 at 5pm, under 2.0004 a day: room for 1.5004 once the 1.5 leaves.
    expect(roomFor(events, [{ ...long, value: 2.0004 }], now)).toEqual({ label: "Room for 1.500", at: at(2026, 12, 3, 9) + 1 });
  });

  it("is the first sliver of room for an entry spread over a period", () => {
    // 2 over 1pm to 5pm, all of it in the last 4 hours at 5pm: it drains out steadily from then.
    const room = roomFor([span(at(2026, 12, 2, 13), at(2026, 12, 2, 17), 2)], [short], at(2026, 12, 2, 17));
    expect(room!.label).toBe("Room for 0.001");
    expect(Math.abs(room!.at - at(2026, 12, 2, 17))).toBeLessThan(10_000);
  });

  it("is null when there's room now, with no limits, or never will be", () => {
    expect(roomFor([ev(at(2026, 12, 2, 17))], [short, long], now)).toBeNull();
    expect(roomFor([ev(at(2026, 12, 2, 17), 1.999)], [short], now)).toBeNull();
    expect(roomFor([ev(at(2026, 12, 2, 17), 9)], [], now)).toBeNull();
    expect(roomFor([ev(at(2026, 12, 2, 17), 9)], [{ ...short, value: 0 }], now)).toBeNull();
  });
});

describe("nextGoalDue", () => {
  it("is when the first met goal falls short", () => {
    const now = at(2026, 12, 2, 18);
    const events = [ev(at(2026, 12, 2, 9)), ev(at(2026, 12, 2, 17))];
    const hourly: Goal = { value: 1, window: 4, unit: "hour" };
    const daily: Goal = { value: 2, window: 1, unit: "day" };
    expect(nextGoalDue(events, [daily, hourly], now)).toEqual({ label: "Need 1", at: at(2026, 12, 2, 21) + 1 });
    expect(nextGoalDue(events, [{ ...hourly, value: 5 }], now)).toBeNull(); // Not met
    expect(nextGoalDue(events, [], now)).toBeNull();
  });
});

describe("normalizeTracker", () => {
  it("moves an older single limit and goal into the lists", () => {
    const limit: Limit = { value: 3, window: 1, unit: "day" };
    const goal: Goal = { value: 1, window: 1, unit: "day" };
    const old: Tracker = { type: "tracker", name: "t", createdAt: 0, limit, goal };
    expect(normalizeTracker(old)).toEqual({ type: "tracker", name: "t", createdAt: 0, limits: [limit], goals: [goal] });
    expect(normalizeTracker({ ...old, limits: [{ ...limit, value: 5 }] }).limits).toEqual([{ ...limit, value: 5 }, limit]);
    expect(normalizeTracker({ type: "tracker", name: "t", createdAt: 0, limits: [], goals: undefined })).toEqual({ type: "tracker", name: "t", createdAt: 0 });
  });
});

describe("limit and goal history", () => {
  const ten: Limit = { value: 10, window: 1, unit: "day" };
  const eight: Limit = { value: 8, window: 1, unit: "day" };
  const gym: Goal = { value: 1, window: 7, unit: "day" };
  const base: Tracker = { type: "tracker", name: "t", createdAt: 0 };

  it("turns older versions' since dates into history", () => {
    const old: Tracker = { ...base, limits: [{ ...ten, since: "2026-11-30" }], goals: [{ ...gym, since: "2026-12-04" }, { ...gym, value: 2 }] };
    const tracker = normalizeTracker(old);
    expect(tracker.limits).toEqual([ten]);
    expect(tracker.goals).toEqual([gym, { ...gym, value: 2 }]);
    expect(tracker.history).toEqual([
      { until: at(2026, 11, 30, 0), goals: [{ ...gym, value: 2 }] },
      { until: at(2026, 12, 4, 0), limits: [ten], goals: [{ ...gym, value: 2 }] },
    ]);
    // Again, it's unchanged.
    expect(normalizeTracker(tracker)).toEqual(tracker);
    // With no since dates, there's no history.
    expect(normalizeTracker({ ...base, limits: [ten] })).toEqual({ ...base, limits: [ten] });
  });

  it("finds what applied at a moment", () => {
    const tracker: Tracker = { ...base, limits: [eight], history: [{ until: 100 }, { until: 200, limits: [ten], goals: [gym] }] };
    expect(settingsAt(tracker, 50)).toEqual({ limits: [], goals: [] });
    expect(settingsAt(tracker, 100)).toEqual({ limits: [ten], goals: [gym] });
    expect(settingsAt(tracker, 199)).toEqual({ limits: [ten], goals: [gym] });
    expect(settingsAt(tracker, 200)).toEqual({ limits: [eight], goals: [] });
    expect(settingsAt({ ...base, limits: [eight] }, 0)).toEqual({ limits: [eight], goals: [] });
  });

  it("keeps the limits and goals that new ones replace", () => {
    const MIN = 60_000;
    const tracker: Tracker = { ...base, limits: [ten], history: [{ until: 1000 }] };
    const history = tracker.history!;
    // Unchanged: nothing added.
    expect(withChange(tracker, history, [ten], [], 1000 + 60 * MIN)).toEqual(history);
    // Changed: the old ones apply until now.
    expect(withChange(tracker, history, [eight], [gym], 1000 + 60 * MIN)).toEqual([{ until: 1000 }, { until: 1000 + 60 * MIN, limits: [ten] }]);
    // Moments after the last change, it's corrected instead.
    expect(withChange(tracker, history, [eight], [], 1000 + 5 * MIN)).toEqual(history);
    // A tracker's first limit: before it, there were none.
    expect(withChange(base, [], [ten], [], 5000)).toEqual([{ until: 5000 }]);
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
    // 4 from 2am to 6am: 2 on each side of 4am, where the day turns over.
    const events = [ev(at(2026, 11, 29, 20)), span(at(2026, 11, 30, 2), at(2026, 11, 30, 6), 4), ev(at(2026, 11, 30, 9))];
    expect(bucketize(events, "day", 2, now).map((b) => b.total)).toEqual([3, 3]);
    expect(sumSince(events, dayStart(now))).toBe(3);
    expect(sumSince(events, startOf("day", now).getTime())).toBe(5);
    const hours = bucketize(events, "hour", 24, now);
    expect(hours.find((b) => b.start.getTime() === at(2026, 11, 30, 2))!.total).toBe(1);
    expect(hours.find((b) => b.start.getTime() === at(2026, 11, 30, 5))!.total).toBe(1);
    // One across midnight stays within the night's day.
    expect(bucketize([span(at(2026, 11, 29, 22), at(2026, 11, 30, 2), 4)], "day", 2, now).map((b) => b.total)).toEqual([4, 0]);
  });

  it("split by hour of day, only within the days asked for", () => {
    const from = at(2026, 12, 2, 0);
    const hours = hourOfDay([span(at(2026, 12, 1, 22), at(2026, 12, 2, 1), 3), span(at(2026, 12, 2, 9), at(2026, 12, 2, 11) + HOUR / 2, 5)], from, at(2026, 12, 2, 20));
    expect(hours[23]).toBe(0); // Before the range.
    expect(hours[0]).toBe(1);
    expect(hours[9]).toBe(2);
    expect(hours[11]).toBe(1);
    // Up to the range's end, not past it.
    const partway = hourOfDay([span(at(2026, 12, 2, 19), at(2026, 12, 2, 21), 2)], from, at(2026, 12, 2, 19) + HOUR / 2);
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

describe("entries logged ahead of time", () => {
  const now = at(2026, 12, 2, 18);

  it("count once their moment comes, and a period as it goes by", () => {
    const events = [ev(at(2026, 12, 2, 9)), span(now - HOUR, now + HOUR, 4), ev(at(2026, 12, 2, 20))];
    // 1 this morning, and 2 of the 4 so far.
    expect(totalSoFar(events, dayStart(now), now)).toBe(3);
    expect(limitStatus(events, { value: 3, window: 1, unit: "day" }, now)).toEqual({ total: 3, limit: 3, state: "at" });
    expect(goalStatus(events, { value: 4, window: 1, unit: "day" }, now)!.state).toBe("short");
    expect(totalSoFar(events, dayStart(now), at(2026, 12, 2, 21))).toBe(6);
    expect(bucketize(events, "day", 1, now)[0].total).toBe(3);
    expect(bucketizeEvery(events, 15 * 60_000, 8, now).reduce((sum, b) => sum + b.total, 0)).toBe(2);
  });

  it("don't count toward a limit or goal until then", () => {
    const tracker: Tracker = { type: "tracker", name: "t", createdAt: 0, limit: { value: 1, window: 1, unit: "day" }, goal: { value: 1, window: 1, unit: "day" } };
    expect(crossings(tracker, [], [], ev(now + HOUR, 5), now)).toEqual({ crossed: null, met: null });
  });

  it("are counted in when they come into the window", () => {
    const limit: Limit = { value: 2, window: 24, unit: "hour" };
    // 2 of 2, but another is coming in 2 hours: room for 1 once both earlier ones have gone.
    const events = [ev(now - 20 * HOUR), ev(now - 10 * HOUR), ev(now + 2 * HOUR)];
    expect(whenTotalAtMost(events, limit, now, 1)).toBe(now + 14 * HOUR + 1);
    // One joining just as another leaves keeps the total where it was.
    const swap = [ev(now - 23 * HOUR), ev(now + HOUR + 1)];
    expect(whenTotalAtMost(swap, { ...limit, value: 1 }, now, 0)).toBe(now + 25 * HOUR + 2);
  });

  it("fill a window steadily while their period goes on", () => {
    // 4 over the 2 hours around now: 2 within the past hour, as much coming in as going out until
    // it ends, then draining out over the hour after.
    const events = [span(now - HOUR, now + HOUR, 4)];
    const half = whenTotalAtMost(events, { value: 1, window: 1, unit: "hour" }, now, 1)!;
    expect(Math.abs(half - (now + 1.5 * HOUR))).toBeLessThanOrEqual(2);
  });

  it("aren't the last entry until they begin", () => {
    expect(lastLogged([ev(now - HOUR), ev(now + HOUR)], now)).toBe(now - HOUR);
    expect(lastLogged([ev(now - HOUR), span(now - 1, now + HOUR, 1)], now)).toBe(now);
    expect(lastLogged([ev(now + HOUR)], now)).toBeNull();
    expect(lastLogged([], now)).toBeNull();
  });
});
