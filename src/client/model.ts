// Plaintext record shapes. These only ever exist on the device; the server sees ciphertext.

export type Period = "day" | "week";

export interface Taper {
  /** Amount the limit drops by at each step. */
  step: number;
  /** Days between steps. */
  everyDays: number;
  /** The limit never drops below this. */
  floor: number;
  /** Local date (YYYY-MM-DD) the taper starts from. */
  startDate: string;
}

export interface Limit {
  /** The limit, or the starting limit if tapering. */
  value: number;
  /** Local date (YYYY-MM-DD) the limit was turned on. Charts don't show it before then. */
  since?: string;
  taper?: Taper;
}

export interface Tracker {
  type: "tracker";
  name: string;
  createdAt: number;
  limits: Partial<Record<Period, Limit>>;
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
