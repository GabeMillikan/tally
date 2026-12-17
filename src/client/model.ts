// Plaintext record shapes. These only ever exist on the device; the server sees ciphertext.

export type WindowUnit = "hour" | "day";

/** An amount within a rolling window of `window` `unit`s, counted back from right now rather than from midnight. */
export interface Rolling {
  value: number;
  window: number;
  unit: WindowUnit;
  /**
   * From older versions: the local date (YYYY-MM-DD) it was turned on. normalizeTracker turns these
   * into the tracker's `history`, and leaves them out.
   */
  since?: string;
}

/** At most `value` in any rolling window (e.g. 10 within the last 24 hours). */
export type Limit = Rolling;

/** At least `value` in the rolling window ending now (e.g. 2 within the last 7 days). */
export type Goal = Rolling;

export interface Tracker {
  type: "tracker";
  name: string;
  createdAt: number;
  /** Position on the home screen, or within its group. Trackers without one go last, oldest first. */
  order?: number;
  /** Its limits, all of which apply at once (e.g. 2 in any 4 hours and 6 in any 24 hours). */
  limits?: Limit[];
  /** Its goals, all of which apply at once. */
  goals?: Goal[];
  /** From before a tracker could have more than one: its only limit. Read into `limits` by normalizeTracker. */
  limit?: Limit;
  /** From before a tracker could have more than one: its only goal. Read into `goals` by normalizeTracker. */
  goal?: Goal;
  /**
   * The limits and goals it had before, oldest first: each applied from the one before's `until` (or
   * from the start, for the first) up to its own. The current `limits` and `goals` apply from the
   * last one's `until`. Trends compare each past period with what applied then.
   */
  history?: Version[];
  /** The group it's in. If that group doesn't exist (e.g. it was deleted), the tracker is on the home screen. */
  groupId?: string;
  /** How much is on hand, if it's being kept track of. Left out if not. */
  inventory?: Inventory;
  /** What it costs, if that's being shown next to its amounts. Left out if not. */
  cost?: Cost;
}

/**
 * What a tracker's amounts cost, in dollars: `price` for every `per` logged (12 for 20, say, for a
 * pack of 20 at $12). It applies to every entry, including ones logged before it was set.
 */
export interface Cost {
  price: number;
  per: number;
}

/** How much was on hand at `at` (as entered in the tracker's settings). Each entry after then takes from it. */
export interface Inventory {
  count: number;
  /** Unix ms: when `count` was entered. */
  at: number;
}

/** A tracker's earlier limits and goals, up to when they changed. */
export interface Version {
  /** Unix ms: when they were replaced by the next ones. */
  until: number;
  limits?: Limit[];
  goals?: Goal[];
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

/** Account-wide preferences, in one record whose id is SETTINGS_ID. */
export interface Settings {
  type: "settings";
  /** The hour days start at (see stats.ts's dayStartHour). Left out for the default. */
  dayStartHour?: number;
}

export const SETTINGS_ID = "settings";

export type RecordData = Tracker | Group | UsageEvent | Settings;

/**
 * A tracker in the current shape: a single `limit` or `goal` saved by an older version moves into
 * `limits` or `goals` (after any already there), and empty lists are left out. Older versions marked
 * when each limit and goal was turned on (`since`): without a `history`, those dates become one, so
 * charts still leave them out before then.
 */
export function normalizeTracker<T extends Tracker>(tracker: T): T {
  const { limit, goal, ...rest } = tracker;
  const limits = [...(tracker.limits ?? []), ...(limit ? [limit] : [])];
  const goals = [...(tracker.goals ?? []), ...(goal ? [goal] : [])];
  const result = { ...rest } as T;
  delete result.limits;
  delete result.goals;
  delete result.history;
  const history = tracker.history?.length ? tracker.history.map(normalizeVersion).sort((a, b) => a.until - b.until) : historyFromSince(limits, goals);
  if (limits.length) result.limits = limits.map(withoutSince);
  if (goals.length) result.goals = goals.map(withoutSince);
  if (history.length) result.history = history;
  if (!result.inventory) delete result.inventory;
  if (!result.cost) delete result.cost;
  return result;
}

function withoutSince(rolling: Rolling): Rolling {
  const { since: _, ...rest } = rolling;
  return rest;
}

function normalizeVersion(version: Version): Version {
  const result: Version = { until: version.until };
  if (version.limits?.length) result.limits = version.limits.map(withoutSince);
  if (version.goals?.length) result.goals = version.goals.map(withoutSince);
  return result;
}

/** A history from older versions' `since` dates: before each, only the limits and goals turned on earlier. */
function historyFromSince(limits: Rolling[], goals: Rolling[]): Version[] {
  const start = (rolling: Rolling) => (rolling.since ? localDate(rolling.since) : -Infinity);
  const boundaries = [...new Set([...limits, ...goals].map(start))].filter(Number.isFinite).sort((a, b) => a - b);
  return boundaries.map((until) =>
    normalizeVersion({ until, limits: limits.filter((l) => start(l) < until), goals: goals.filter((g) => start(g) < until) }),
  );
}

/** Midnight at the start of a local date (YYYY-MM-DD). */
function localDate(value: string): number {
  const [y, m, d] = value.split("-").map(Number);
  return new Date(y, m - 1, d).getTime();
}

/** The limits and goals that applied at `ts`: from its history, or the current ones after the last change. */
export function settingsAt(tracker: Tracker, ts: number): { limits: Limit[]; goals: Goal[] } {
  const version = tracker.history?.find((v) => ts < v.until) ?? tracker;
  return { limits: version.limits ?? [], goals: version.goals ?? [] };
}

/** Changes this soon after the last one replace it rather than keeping it, so fixing a typo isn't a change of its own. */
const QUICK_CHANGE_MS = 10 * 60_000;

/**
 * The history to save with new limits and goals: if they changed, the ones they replace are kept as
 * applying until now, unless the last change was moments ago (then that one is just corrected).
 */
export function withChange(tracker: Tracker, history: Version[], limits: Rolling[], goals: Rolling[], now: number): Version[] {
  if (sameRollings(limits, tracker.limits) && sameRollings(goals, tracker.goals)) return history;
  const last = history[history.length - 1];
  if (last && now - last.until < QUICK_CHANGE_MS) return history;
  const replaced: Version = { until: now };
  if (tracker.limits?.length) replaced.limits = tracker.limits;
  if (tracker.goals?.length) replaced.goals = tracker.goals;
  return [...history, replaced];
}

/** Whether two lists of limits or goals are the same. */
function sameRollings(a: Rolling[] | undefined, b: Rolling[] | undefined): boolean {
  const key = (list: Rolling[] | undefined) => JSON.stringify((list ?? []).map((r) => [r.value, r.window, r.unit]));
  return key(a) === key(b);
}

export function isTracker(value: unknown): value is Tracker {
  return typeof value === "object" && value !== null && (value as Tracker).type === "tracker";
}

export function isGroup(value: unknown): value is Group {
  return typeof value === "object" && value !== null && (value as Group).type === "group";
}

export function isSettings(value: unknown): value is Settings {
  return typeof value === "object" && value !== null && (value as Settings).type === "settings";
}

export function isUsageEvent(value: unknown): value is UsageEvent {
  return typeof value === "object" && value !== null && (value as UsageEvent).type === "event";
}

/** An entry spread over a period. One whose start isn't before its end counts as a single moment. */
export function isSpan(event: UsageEvent): event is UsageEvent & { start: number } {
  return event.start !== undefined && event.start < event.ts;
}
