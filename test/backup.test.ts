import { describe, expect, it } from "vitest";
import { BackupError, createBackup, parseBackup } from "../src/client/backup";
import type { Tracker, UsageEvent } from "../src/client/model";

const tracker: Tracker & { id: string } = {
  id: "t1",
  type: "tracker",
  name: "Coffee",
  createdAt: 1_700_000_000_000,
  order: 0,
  limit: { value: 3, window: 24, unit: "hour", since: "2026-11-30" },
};
const entry: UsageEvent & { id: string } = { id: "e1", type: "event", trackerId: "t1", ts: 1_700_000_100_000, amount: 1.5 };
const orphan: UsageEvent & { id: string } = { id: "e2", type: "event", trackerId: "gone", ts: 1_700_000_200_000, amount: 1 };

describe("backup", () => {
  it("round-trips trackers and entries", () => {
    const backup = createBackup([tracker], [entry], new Date("2026-12-01T12:00:00Z"));
    expect(backup.exportedAt).toBe("2026-12-01T12:00:00.000Z");
    expect(backup.trackers[0]).not.toHaveProperty("type");

    const parsed = parseBackup(JSON.stringify(backup));
    const { id: tid, ...trackerData } = tracker;
    const { id: eid, ...entryData } = entry;
    expect(parsed.trackers).toEqual([{ id: tid, data: trackerData }]);
    expect(parsed.entries).toEqual([{ id: eid, data: entryData }]);
  });

  it("leaves out entries whose tracker is gone", () => {
    const backup = createBackup([tracker], [entry, orphan]);
    expect(backup.entries.map((e) => e.id)).toEqual(["e1"]);
    const handEdited = { ...backup, entries: [...backup.entries, { id: "e2", trackerId: "gone", ts: 1, amount: 1 }] };
    expect(parseBackup(JSON.stringify(handEdited)).entries.map((e) => e.id)).toEqual(["e1"]);
  });

  it("drops unknown fields", () => {
    const backup = createBackup([tracker], [entry]);
    const extra = { ...backup, trackers: [{ ...backup.trackers[0], secret: "x" }] };
    expect(parseBackup(JSON.stringify(extra)).trackers[0].data).not.toHaveProperty("secret");
  });

  it("rejects files that aren't valid backups", () => {
    const valid = createBackup([tracker], [entry]);
    const bad = [
      "not json",
      "[]",
      JSON.stringify({ ...valid, format: "something-else" }),
      JSON.stringify({ ...valid, version: 99 }),
      JSON.stringify({ ...valid, trackers: [{ ...valid.trackers[0], name: "" }] }),
      JSON.stringify({ ...valid, trackers: [{ ...valid.trackers[0], id: "has spaces" }] }),
      JSON.stringify({ ...valid, trackers: [{ ...valid.trackers[0], limit: { value: 1, window: 0, unit: "hour" } }] }),
      JSON.stringify({ ...valid, entries: [{ ...valid.entries[0], amount: "1" }] }),
      JSON.stringify({ ...valid, entries: [{ ...valid.entries[0], id: "t1" }] }),
    ];
    for (const text of bad) expect(() => parseBackup(text), text).toThrow(BackupError);
  });
});
