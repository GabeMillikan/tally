// Plaintext backups: export every tracker and entry to a JSON file, and merge a file back in.

import { ID_PATTERN } from "../shared/api";
import type { Group, RecordData, Rolling, Tracker, UsageEvent, Version } from "./model";

const FORMAT = "tally-backup";
/**
 * 2 added groups, 3 entries spread over a period (`start`), which older versions would read as
 * single moments, 4 trackers' goals, which older versions would drop, and 5 lists of limits and
 * goals (`limits`, `goals`) in place of one of each (`limit`, `goal`), which older versions would
 * drop too, and 6 trackers' earlier limits and goals (`history`), which older versions would drop
 * (so they'd draw today's on every past column), and 7 trackers' inventory, which older versions
 * would drop, and 8 what trackers cost, which older versions would drop too. Older files are still read; they just have none of these (a single limit or goal is
 * read into the list).
 */
const VERSION = 8;
const MAX_NAME_LENGTH = 200;

type Exported<T extends RecordData> = Omit<T, "type"> & { id: string };

export interface Backup {
  format: typeof FORMAT;
  version: number;
  exportedAt: string;
  trackers: Exported<Tracker>[];
  groups: Exported<Group>[];
  entries: Exported<UsageEvent>[];
}

type WithId<T> = T & { id: string };

/** Builds a backup. Entries whose tracker no longer exists are left out. */
export function createBackup(
  data: { trackers: WithId<Tracker>[]; groups: WithId<Group>[]; entries: WithId<UsageEvent>[] },
  now = new Date(),
): Backup {
  const trackerIds = new Set(data.trackers.map((t) => t.id));
  return {
    format: FORMAT,
    version: VERSION,
    exportedAt: now.toISOString(),
    trackers: data.trackers.map(({ type: _, ...rest }) => rest),
    groups: data.groups.map(({ type: _, ...rest }) => rest),
    entries: data.entries.filter((e) => trackerIds.has(e.trackerId)).map(({ type: _, ...rest }) => rest),
  };
}

export class BackupError extends Error {}

export interface ParsedBackup {
  trackers: { id: string; data: Tracker }[];
  groups: { id: string; data: Group }[];
  entries: { id: string; data: UsageEvent }[];
}

/** Parses and validates a backup file. Throws a BackupError with a message for the user. */
export function parseBackup(text: string): ParsedBackup {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new BackupError("That file isn't a Tally backup.");
  }
  if (!isObject(json) || json.format !== FORMAT || !Array.isArray(json.trackers) || !Array.isArray(json.entries)) {
    throw new BackupError("That file isn't a Tally backup.");
  }
  if (typeof json.version !== "number" || json.version > VERSION) {
    throw new BackupError("That backup was made by a newer version of Tally.");
  }

  const trackers = json.trackers.map((value, i) => {
    const tracker = toTracker(value);
    if (!tracker) throw new BackupError(`The backup is damaged (tracker ${i + 1} is invalid).`);
    return tracker;
  });
  if (json.groups !== undefined && !Array.isArray(json.groups)) throw new BackupError("The backup is damaged (groups are invalid).");
  const groups = (json.groups ?? []).map((value, i) => {
    const group = toGroup(value);
    if (!group) throw new BackupError(`The backup is damaged (group ${i + 1} is invalid).`);
    return group;
  });
  const trackerIds = new Set(trackers.map((t) => t.id));
  const entries = json.entries.map((value, i) => {
    const entry = toEntry(value);
    if (!entry) throw new BackupError(`The backup is damaged (entry ${i + 1} is invalid).`);
    return entry;
  });
  const allIds = [...trackerIds, ...groups.map((g) => g.id), ...entries.map((e) => e.id)];
  if (new Set(allIds).size !== trackers.length + groups.length + entries.length) {
    throw new BackupError("The backup is damaged (duplicate IDs).");
  }
  // An entry without its tracker would never be shown.
  return { trackers, groups, entries: entries.filter((e) => trackerIds.has(e.data.trackerId)) };
}

function toTracker(value: unknown): { id: string; data: Tracker } | null {
  if (!isObject(value) || !isId(value.id) || !isFiniteNumber(value.createdAt)) return null;
  if (typeof value.name !== "string" || !value.name.trim() || value.name.length > MAX_NAME_LENGTH) return null;
  const data: Tracker = { type: "tracker", name: value.name, createdAt: value.createdAt };
  if (value.order !== undefined) {
    if (!Number.isSafeInteger(value.order)) return null;
    data.order = value.order as number;
  }
  // Kept even if the group isn't in the backup: it may already be in the account. If not, the
  // tracker shows on the home screen.
  if (value.groupId !== undefined) {
    if (!isId(value.groupId)) return null;
    data.groupId = value.groupId;
  }
  const limits = toRollings(value.limits, value.limit, 0);
  if (!limits) return null;
  if (limits.length) data.limits = limits;
  const goals = toRollings(value.goals, value.goal, Number.MIN_VALUE); // A goal of 0 would always be met.
  if (!goals) return null;
  if (goals.length) data.goals = goals;
  if (value.history !== undefined) {
    const history = toHistory(value.history);
    if (!history) return null;
    if (history.length) data.history = history;
  }
  if (value.inventory !== undefined) {
    const inventory = value.inventory;
    if (!isObject(inventory) || !isFiniteNumber(inventory.count) || !isFiniteNumber(inventory.at)) return null;
    data.inventory = { count: inventory.count, at: inventory.at };
  }
  if (value.cost !== undefined) {
    const cost = value.cost;
    if (!isObject(cost) || !isFiniteNumber(cost.price) || cost.price <= 0 || !isFiniteNumber(cost.per) || cost.per <= 0) return null;
    data.cost = { price: cost.price, per: cost.per };
  }
  return { id: value.id, data };
}

function toGroup(value: unknown): { id: string; data: Group } | null {
  if (!isObject(value) || !isId(value.id) || !isFiniteNumber(value.createdAt)) return null;
  if (typeof value.name !== "string" || !value.name.trim() || value.name.length > MAX_NAME_LENGTH) return null;
  const data: Group = { type: "group", name: value.name, createdAt: value.createdAt };
  if (value.order !== undefined) {
    if (!Number.isSafeInteger(value.order)) return null;
    data.order = value.order as number;
  }
  return { id: value.id, data };
}

/** A list of limits or goals, and a single one from an older backup, whose values are `min` or more. Null if any is invalid. */
function toRollings(list: unknown, single: unknown, min: number): Rolling[] | null {
  if (list !== undefined && !Array.isArray(list)) return null;
  const values = [...((list as unknown[] | undefined) ?? []), ...(single === undefined ? [] : [single])];
  const rollings = values.map((value) => toRolling(value, min));
  return rollings.every((r) => r !== null) ? (rollings as Rolling[]) : null;
}

/** A tracker's earlier limits and goals, oldest first. Null if any is invalid or they're out of order. */
function toHistory(value: unknown): Version[] | null {
  if (!Array.isArray(value)) return null;
  const history: Version[] = [];
  for (const item of value) {
    if (!isObject(item) || !isFiniteNumber(item.until)) return null;
    if (history.length && item.until <= history[history.length - 1].until) return null;
    const limits = toRollings(item.limits, undefined, 0);
    const goals = toRollings(item.goals, undefined, Number.MIN_VALUE);
    if (!limits || !goals) return null;
    const version: Version = { until: item.until };
    if (limits.length) version.limits = limits;
    if (goals.length) version.goals = goals;
    history.push(version);
  }
  return history;
}

/** A limit or goal, whose value is `min` or more. */
function toRolling(value: unknown, min: number): Rolling | null {
  if (!isObject(value) || !isFiniteNumber(value.value) || value.value < min) return null;
  if (!isFiniteNumber(value.window) || value.window <= 0) return null;
  if (value.unit !== "hour" && value.unit !== "day") return null;
  const rolling: Rolling = { value: value.value, window: value.window, unit: value.unit };
  if (value.since !== undefined) {
    if (typeof value.since !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value.since)) return null;
    rolling.since = value.since;
  }
  return rolling;
}

function toEntry(value: unknown): { id: string; data: UsageEvent } | null {
  if (!isObject(value) || !isId(value.id) || !isId(value.trackerId)) return null;
  if (!isFiniteNumber(value.ts) || Number.isNaN(new Date(value.ts).getTime())) return null;
  if (!isFiniteNumber(value.amount) || value.amount <= 0) return null;
  const data: UsageEvent = { type: "event", trackerId: value.trackerId, ts: value.ts, amount: value.amount };
  if (value.start !== undefined) {
    if (!isFiniteNumber(value.start) || value.start >= value.ts) return null;
    data.start = value.start;
  }
  return { id: value.id, data };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isId(value: unknown): value is string {
  return typeof value === "string" && ID_PATTERN.test(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}
