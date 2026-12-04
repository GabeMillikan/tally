// Plaintext record shapes. These only ever exist on the device; the server sees ciphertext.

export type WindowUnit = "hour" | "day";

/** At most `value` in any rolling window of `window` `unit`s (e.g. 10 within the last 24 hours). */
export interface Limit {
  value: number;
  window: number;
  unit: WindowUnit;
  /** Local date (YYYY-MM-DD) the limit was turned on. Charts don't show it before then. */
  since?: string;
}

export interface Tracker {
  type: "tracker";
  name: string;
  createdAt: number;
  /** Position on the home screen, or within its group. Trackers without one go last, oldest first. */
  order?: number;
  limit?: Limit;
  /** The group it's in. If that group doesn't exist (e.g. it was deleted), the tracker is on the home screen. */
  groupId?: string;
}

/** A named set of trackers, shown on the home screen as one card that opens to its trackers. */
export interface Group {
  type: "group";
  name: string;
  createdAt: number;
  /** Position on the home screen, shared with trackers that aren't in a group. */
  order?: number;
}

export interface UsageEvent {
  type: "event";
  trackerId: string;
  /** Unix ms timestamp: when it happened, or for one spread over a period, when the period ended. */
  ts: number;
  /**
   * For an amount spread over a period (e.g. 3 over the last 5 hours): when the period began, before
   * `ts`. The amount counts evenly across the period. Left out for an entry at a single moment.
   */
  start?: number;
  amount: number;
}

export type RecordData = Tracker | Group | UsageEvent;

export function isTracker(value: unknown): value is Tracker {
  return typeof value === "object" && value !== null && (value as Tracker).type === "tracker";
}

export function isGroup(value: unknown): value is Group {
  return typeof value === "object" && value !== null && (value as Group).type === "group";
}

export function isUsageEvent(value: unknown): value is UsageEvent {
  return typeof value === "object" && value !== null && (value as UsageEvent).type === "event";
}

/** An entry spread over a period. One whose start isn't before its end counts as a single moment. */
export function isSpan(event: UsageEvent): event is UsageEvent & { start: number } {
  return event.start !== undefined && event.start < event.ts;
}
