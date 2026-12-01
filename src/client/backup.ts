// Plaintext backups: export every tracker and entry to a JSON file, and merge a file back in.

import { ID_PATTERN } from "../shared/api";
import type { Limit, RecordData, Tracker, UsageEvent } from "./model";

const FORMAT = "tally-backup";
const VERSION = 1;
const MAX_NAME_LENGTH = 200;

type Exported<T extends RecordData> = Omit<T, "type"> & { id: string };

export interface Backup {
  format: typeof FORMAT;
  version: number;
  exportedAt: string;
  trackers: Exported<Tracker>[];
  entries: Exported<UsageEvent>[];
}

/** Builds a backup. Entries whose tracker no longer exists are left out. */
export function createBackup(trackers: (Tracker & { id: string })[], entries: (UsageEvent & { id: string })[], now = new Date()): Backup {
  const trackerIds = new Set(trackers.map((t) => t.id));
  return {
    format: FORMAT,
    version: VERSION,
    exportedAt: now.toISOString(),
    trackers: trackers.map(({ type: _, ...rest }) => rest),
    entries: entries.filter((e) => trackerIds.has(e.trackerId)).map(({ type: _, ...rest }) => rest),
  };
}

export class BackupError extends Error {}

export interface ParsedBackup {
  trackers: { id: string; data: Tracker }[];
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
  const trackerIds = new Set(trackers.map((t) => t.id));
  const entries = json.entries.map((value, i) => {
    const entry = toEntry(value);
    if (!entry) throw new BackupError(`The backup is damaged (entry ${i + 1} is invalid).`);
    return entry;
  });
  if (new Set([...trackerIds, ...entries.map((e) => e.id)]).size !== trackers.length + entries.length) {
    throw new BackupError("The backup is damaged (duplicate IDs).");
  }
  // An entry without its tracker would never be shown.
  return { trackers, entries: entries.filter((e) => trackerIds.has(e.data.trackerId)) };
}

function toTracker(value: unknown): { id: string; data: Tracker } | null {
  if (!isObject(value) || !isId(value.id) || !isFiniteNumber(value.createdAt)) return null;
  if (typeof value.name !== "string" || !value.name.trim() || value.name.length > MAX_NAME_LENGTH) return null;
  const data: Tracker = { type: "tracker", name: value.name, createdAt: value.createdAt };
  if (value.order !== undefined) {
    if (!Number.isSafeInteger(value.order)) return null;
    data.order = value.order as number;
  }
  if (value.limit !== undefined) {
    const limit = toLimit(value.limit);
    if (!limit) return null;
    data.limit = limit;
  }
  return { id: value.id, data };
}

function toLimit(value: unknown): Limit | null {
  if (!isObject(value) || !isFiniteNumber(value.value) || value.value < 0) return null;
  if (!isFiniteNumber(value.window) || value.window <= 0) return null;
  if (value.unit !== "hour" && value.unit !== "day") return null;
  const limit: Limit = { value: value.value, window: value.window, unit: value.unit };
  if (value.since !== undefined) {
    if (typeof value.since !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value.since)) return null;
    limit.since = value.since;
  }
  return limit;
}

function toEntry(value: unknown): { id: string; data: UsageEvent } | null {
  if (!isObject(value) || !isId(value.id) || !isId(value.trackerId)) return null;
  if (!isFiniteNumber(value.ts) || !isFiniteNumber(value.amount)) return null;
  return { id: value.id, data: { type: "event", trackerId: value.trackerId, ts: value.ts, amount: value.amount } };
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
