import { describe, expect, it } from "vitest";
import { BackupError, createBackup, parseBackup } from "../src/client/backup";
import type { Group, Tracker, UsageEvent } from "../src/client/model";

const group: Group & { id: string } = { id: "g1", type: "group", name: "Gym", createdAt: 1_699_999_000_000, order: 1 };
const tracker: Tracker & { id: string } = {
  id: "t1",
  type: "tracker",
  name: "Coffee",
  createdAt: 1_700_000_000_000,
  order: 0,
  limits: [
    { value: 3, window: 24, unit: "hour", since: "2026-11-30" },
    { value: 1, window: 2, unit: "hour", since: "2026-12-06" },
  ],
  goals: [{ value: 1, window: 1, unit: "day", since: "2026-12-04" }],
};
const grouped: Tracker & { id: string } = {
  id: "t2",
  type: "tracker",
  name: "Chest",
  createdAt: 1_700_000_050_000,
  groupId: "g1",
  goals: [{ value: 2, window: 7, unit: "day" }],
  inventory: { count: 12.5, at: 1_700_150_000_000 },
  cost: { price: 12.5, per: 20 },
  history: [{ until: 1_700_100_000_000 }, { until: 1_700_200_000_000, goals: [{ value: 1, window: 7, unit: "day" }], limits: [{ value: 9, window: 1, unit: "day" }] }],
};
const entry: UsageEvent & { id: string } = { id: "e1", type: "event", trackerId: "t1", ts: 1_700_000_100_000, amount: 1.5 };
const orphan: UsageEvent & { id: string } = { id: "e2", type: "event", trackerId: "gone", ts: 1_700_000_200_000, amount: 1 };
const spread: UsageEvent & { id: string } = { id: "e3", type: "event", trackerId: "t1", start: 1_700_000_300_000, ts: 1_700_018_300_000, amount: 3.14 };

const backupOf = (trackers: (Tracker & { id: string })[], entries: (UsageEvent & { id: string })[], groups: (Group & { id: string })[] = []) =>
  createBackup({ trackers, groups, entries });

describe("backup", () => {
  it("round-trips trackers, groups and entries", () => {
    const backup = createBackup({ trackers: [tracker, grouped], groups: [group], entries: [entry, spread] }, new Date("2026-12-01T12:00:00Z"));
    expect(backup.exportedAt).toBe("2026-12-01T12:00:00.000Z");
    expect(backup.trackers[0]).not.toHaveProperty("type");
    expect(backup.groups[0]).not.toHaveProperty("type");

    const parsed = parseBackup(JSON.stringify(backup));
    const strip = <T extends { id: string }>({ id, ...data }: T) => ({ id, data });
    expect(parsed.trackers).toEqual([strip(tracker), strip(grouped)]);
    expect(parsed.groups).toEqual([strip(group)]);
    expect(parsed.entries).toEqual([strip(entry), strip(spread)]);
  });

  it("reads version 1 files, which have no groups", () => {
    const { groups: _, ...v1 } = { ...backupOf([tracker], [entry]), version: 1 };
    const parsed = parseBackup(JSON.stringify(v1));
    expect(parsed.groups).toEqual([]);
    expect(parsed.trackers.map((t) => t.id)).toEqual(["t1"]);
  });

  it("reads a version 4 file's single limit and goal into lists", () => {
    const { limits, goals, ...rest } = backupOf([tracker], [entry]).trackers[0];
    const v4 = { ...backupOf([], []), version: 4, trackers: [{ ...rest, limit: limits![0], goal: goals![0] }] };
    const parsed = parseBackup(JSON.stringify(v4)).trackers[0].data;
    expect(parsed.limits).toEqual([limits![0]]);
    expect(parsed.goals).toEqual(goals);
    expect(parsed).not.toHaveProperty("limit");
    expect(parsed).not.toHaveProperty("goal");
  });

  it("keeps a tracker's group even if the group isn't in the file", () => {
    const parsed = parseBackup(JSON.stringify(backupOf([grouped], [])));
    expect(parsed.trackers[0].data.groupId).toBe("g1");
  });

  it("leaves out entries whose tracker is gone", () => {
    const backup = backupOf([tracker], [entry, orphan]);
    expect(backup.entries.map((e) => e.id)).toEqual(["e1"]);
    const handEdited = { ...backup, entries: [...backup.entries, { id: "e2", trackerId: "gone", ts: 1, amount: 1 }] };
    expect(parseBackup(JSON.stringify(handEdited)).entries.map((e) => e.id)).toEqual(["e1"]);
  });

  it("drops unknown fields", () => {
    const backup = backupOf([tracker], [entry], [group]);
    const extra = { ...backup, trackers: [{ ...backup.trackers[0], secret: "x" }], groups: [{ ...backup.groups[0], secret: "x" }] };
    const parsed = parseBackup(JSON.stringify(extra));
    expect(parsed.trackers[0].data).not.toHaveProperty("secret");
    expect(parsed.groups[0].data).not.toHaveProperty("secret");
  });

  it("rejects files that aren't valid backups", () => {
    const valid = backupOf([tracker], [entry], [group]);
    const bad = [
      "not json",
      "[]",
      JSON.stringify({ ...valid, format: "something-else" }),
      JSON.stringify({ ...valid, version: 99 }),
      JSON.stringify({ ...valid, trackers: [{ ...valid.trackers[0], name: "" }] }),
      JSON.stringify({ ...valid, trackers: [{ ...valid.trackers[0], id: "has spaces" }] }),
      JSON.stringify({ ...valid, trackers: [{ ...valid.trackers[0], groupId: "has spaces" }] }),
      JSON.stringify({ ...valid, trackers: [{ ...valid.trackers[0], limit: { value: 1, window: 0, unit: "hour" } }] }),
      JSON.stringify({ ...valid, trackers: [{ ...valid.trackers[0], goal: { value: 0, window: 1, unit: "day" } }] }),
      JSON.stringify({ ...valid, trackers: [{ ...valid.trackers[0], goal: { value: 1, window: 1, unit: "week" } }] }),
      JSON.stringify({ ...valid, trackers: [{ ...valid.trackers[0], limits: [{ value: 1, window: 1, unit: "day" }, { value: -1, window: 1, unit: "day" }] }] }),
      JSON.stringify({ ...valid, trackers: [{ ...valid.trackers[0], goals: { value: 1, window: 1, unit: "day" } }] }),
      JSON.stringify({ ...valid, trackers: [{ ...valid.trackers[0], history: { until: 1 } }] }),
      JSON.stringify({ ...valid, trackers: [{ ...valid.trackers[0], history: [{ until: "yesterday" }] }] }),
      JSON.stringify({ ...valid, trackers: [{ ...valid.trackers[0], history: [{ until: 2 }, { until: 1 }] }] }),
      JSON.stringify({ ...valid, trackers: [{ ...valid.trackers[0], history: [{ until: 1, goals: [{ value: 0, window: 1, unit: "day" }] }] }] }),
      JSON.stringify({ ...valid, trackers: [{ ...valid.trackers[0], inventory: 10 }] }),
      JSON.stringify({ ...valid, trackers: [{ ...valid.trackers[0], inventory: { count: "10", at: 1 } }] }),
      JSON.stringify({ ...valid, trackers: [{ ...valid.trackers[0], cost: 0.5 }] }),
      JSON.stringify({ ...valid, trackers: [{ ...valid.trackers[0], cost: { price: 0, per: 1 } }] }),
      JSON.stringify({ ...valid, trackers: [{ ...valid.trackers[0], cost: { price: 12, per: 0 } }] }),
      JSON.stringify({ ...valid, groups: "nope" }),
      JSON.stringify({ ...valid, groups: [{ ...valid.groups[0], name: "" }] }),
      JSON.stringify({ ...valid, groups: [{ ...valid.groups[0], id: "t1" }] }),
      JSON.stringify({ ...valid, entries: [{ ...valid.entries[0], amount: "1" }] }),
      JSON.stringify({ ...valid, entries: [{ ...valid.entries[0], id: "t1" }] }),
      JSON.stringify({ ...valid, entries: [{ ...valid.entries[0], start: valid.entries[0].ts }] }),
      JSON.stringify({ ...valid, entries: [{ ...valid.entries[0], start: "yesterday" }] }),
    ];
    for (const text of bad) expect(() => parseBackup(text), text).toThrow(BackupError);
  });
});
