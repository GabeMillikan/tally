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
  /** Position on the home screen. Trackers without one go last, oldest first. */
  order?: number;
  limit?: Limit;
}

export interface UsageEvent {
  type: "event";
  trackerId: string;
  /** Unix ms timestamp. */
  ts: number;
  amount: number;
}

export type RecordData = Tracker | UsageEvent;

export function isTracker(value: unknown): value is Tracker {
  return typeof value === "object" && value !== null && (value as Tracker).type === "tracker";
}

export function isUsageEvent(value: unknown): value is UsageEvent {
  return typeof value === "object" && value !== null && (value as UsageEvent).type === "event";
}
