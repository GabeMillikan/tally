// App state: local IndexedDB storage, background sync with the server, and the sign-in flow.
//
// The device is the source of truth for display. Every change is written to IndexedDB first and
// marked dirty; sync pushes dirty records (encrypted) and pulls everything newer than our cursor.
// Conflicts resolve last-writer-wins per record.

import { computed, effect, signal } from "@preact/signals";
import { openDB, type IDBPDatabase } from "idb";
import { MAX_CHANGES_PER_SYNC, type AuthResponse, type SyncResponse } from "../shared/api";
import { createBackup, type Backup, type ParsedBackup } from "./backup";
import { decryptRecord, deriveAccountKeys, encryptRecord, generateDataKey, unwrapDataKey, wrapDataKey } from "./crypto";
import { SETTINGS_ID, normalizeTracker, isGroup, isSettings, isTracker, isUsageEvent, type Group, type RecordData, type Settings, type Tracker, type UsageEvent } from "./model";
import { DEFAULT_DAY_START_HOUR, dayStartHour, isDayStartHour } from "./stats";

export type WithId<T> = T & { id: string };

interface LocalRecord {
  id: string;
  /** null = deleted locally, tombstone waiting to be pushed. */
  data: RecordData | null;
  dirty: boolean;
  /** Bumped on every local change, so a sync can tell whether a record changed while in flight. */
  rev: number;
}

type Phase = "loading" | "signedOut" | "ready";
type SyncState = "idle" | "syncing" | "offline" | "error" | "signedOut";

export const phase = signal<Phase>("loading");
export const syncState = signal<SyncState>("idle");
/** Bumped whenever records change; read it to subscribe to data changes. */
export const revision = signal(0);

const records = new Map<string, LocalRecord>();
let dataKey: CryptoKey | null = null;
let userId: string | null = null;
let cursor = 0;

/**
 * Bumped when a sync needs to pull everything again. That also repairs devices whose older
 * version skipped records of a type it didn't know (groups) while moving its cursor past them.
 */
const SYNC_FORMAT = 2;

// Other open tabs of the app keep their own copy of the account's data. When this tab signs out or
// changes account, they reload so they can't write the old account's data anymore.
const otherTabs = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("tally");
otherTabs?.addEventListener("message", () => location.reload());

// ---------------------------------------------------------------------------------------------
// IndexedDB connection. The browser can close it (iOS does, sometimes, while the app is in the
// background), so it's reopened on the next use after it closes or fails.

let connection: Promise<IDBPDatabase> | null = null;

function database(): Promise<IDBPDatabase> {
  if (!connection) {
    const opening: Promise<IDBPDatabase> = openDB("tally", 2, {
      upgrade(database, oldVersion, _newVersion, tx) {
        if (oldVersion < 1) {
          database.createObjectStore("records", { keyPath: "id" });
          database.createObjectStore("meta");
        } else if (oldVersion < 2) {
          // Version 1 belonged to the Google sign-in accounts, which no longer exist.
          void tx.objectStore("records").clear();
          void tx.objectStore("meta").clear();
        }
      },
      // Another tab is waiting to upgrade the database.
      blocking: () => forgetConnection(opening),
      terminated: () => forgetConnection(opening),
    });
    connection = opening;
    opening.catch(() => forgetConnection(opening));
  }
  return connection;
}

function forgetConnection(which = connection): void {
  if (!which) return;
  if (connection === which) connection = null;
  which.then((d) => d.close()).catch(() => {});
}

// ---------------------------------------------------------------------------------------------
// Derived views

/** Something shown as a card on the home screen. */
export type HomeItem = WithId<Tracker> | WithId<Group>;

/** Items with an order go first, in order; the rest go after them, oldest first. */
const byOrder = (a: { order?: number; createdAt: number }, b: { order?: number; createdAt: number }) =>
  (a.order ?? Infinity) - (b.order ?? Infinity) || a.createdAt - b.createdAt;

const index = computed(() => {
  void revision.value;
  const trackers: WithId<Tracker>[] = [];
  const groups: WithId<Group>[] = [];
  const events = new Map<string, WithId<UsageEvent>[]>();
  for (const { id, data } of records.values()) {
    if (isTracker(data)) trackers.push({ ...normalizeTracker(data), id });
    else if (isGroup(data)) groups.push({ ...data, id });
    else if (isUsageEvent(data)) {
      let list = events.get(data.trackerId);
      if (!list) events.set(data.trackerId, (list = []));
      list.push({ ...data, id });
    }
  }
  trackers.sort(byOrder);
  groups.sort(byOrder);
  for (const list of events.values()) list.sort((a, b) => a.ts - b.ts);

  // A tracker whose group is gone (deleted on another device, say) goes back on the home screen.
  const inGroup = new Map<string, WithId<Tracker>[]>(groups.map((g) => [g.id, []]));
  const home: HomeItem[] = [...groups];
  for (const tracker of trackers) {
    const list = tracker.groupId ? inGroup.get(tracker.groupId) : undefined;
    if (list) list.push(tracker);
    else home.push(tracker);
  }
  home.sort(byOrder);
  return { trackers, groups, inGroup, home, events };
});

export const trackers = computed(() => index.value.trackers);
export const groups = computed(() => index.value.groups);
/** The home screen: groups and the trackers that aren't in one, in order. */
export const homeItems = computed(() => index.value.home);

const NO_TRACKERS: WithId<Tracker>[] = [];
export function trackersIn(groupId: string): WithId<Tracker>[] {
  return index.value.inGroup.get(groupId) ?? NO_TRACKERS;
}

const NO_EVENTS: WithId<UsageEvent>[] = [];
export function eventsFor(trackerId: string): WithId<UsageEvent>[] {
  return index.value.events.get(trackerId) ?? NO_EVENTS;
}

// Days start at the account's chosen hour, wherever it was set. (Signed out, the default.)
effect(() => {
  void revision.value;
  const data = records.get(SETTINGS_ID)?.data;
  dayStartHour.value = isSettings(data) && isDayStartHour(data.dayStartHour) ? data.dayStartHour : DEFAULT_DAY_START_HOUR;
});

export const pendingChanges = computed(() => {
  void revision.value;
  let n = 0;
  for (const r of records.values()) if (r.dirty) n++;
  return n;
});

// ---------------------------------------------------------------------------------------------
// Mutations

export async function createTracker(name: string, groupId?: string): Promise<string> {
  const id = crypto.randomUUID();
  const data: Tracker = { type: "tracker", name, createdAt: Date.now() };
  if (groupId) data.groupId = groupId;
  await put([{ id, data }]);
  return id;
}

export async function updateTracker(id: string, patch: Partial<Omit<Tracker, "type">>): Promise<void> {
  const current = records.get(id)?.data;
  if (!isTracker(current)) return;
  await put([{ id, data: normalizeTracker({ ...normalizeTracker(current), ...patch }) }]);
}

/** Moves a tracker into a group (or out of one, with no `groupId`), at the end of its new list. */
export async function moveTracker(id: string, groupId: string | undefined): Promise<void> {
  const current = records.get(id)?.data;
  if (!isTracker(current) || current.groupId === groupId) return;
  const { groupId: _, ...rest } = current;
  await put(appendTo(groupId ? trackersIn(groupId) : homeItems.value, [{ id, data: groupId ? { ...rest, groupId } : rest }]));
}

/**
 * Changes that put `moving` at the end of `list` (a home screen or group, in display order). The
 * list is numbered as it's shown, since items that were never reordered would otherwise sort by age.
 */
function appendTo(list: HomeItem[], moving: { id: string; data: Tracker }[]): { id: string; data: Tracker | Group }[] {
  const movingIds = new Set(moving.map((m) => m.id));
  const changes: { id: string; data: Tracker | Group }[] = [];
  let order = 0;
  for (const { id } of list) {
    const data = records.get(id)?.data;
    if (movingIds.has(id) || !(isTracker(data) || isGroup(data))) continue;
    if (data.order !== order) changes.push({ id, data: { ...data, order } });
    order++;
  }
  for (const { id, data } of moving) changes.push({ id, data: { ...data, order: order++ } });
  return changes;
}

/** Saves an order: of the home screen (trackers and groups), or of a group's trackers. `ids` is every item, in the new order. */
export async function reorder(ids: string[]): Promise<void> {
  const changes: { id: string; data: Tracker | Group }[] = [];
  ids.forEach((id, order) => {
    const current = records.get(id)?.data;
    if ((isTracker(current) || isGroup(current)) && current.order !== order) changes.push({ id, data: { ...current, order } });
  });
  if (changes.length) await put(changes);
}

export async function createGroup(name: string): Promise<string> {
  const id = crypto.randomUUID();
  await put([{ id, data: { type: "group", name, createdAt: Date.now() } }]);
  return id;
}

export async function renameGroup(id: string, name: string): Promise<void> {
  const current = records.get(id)?.data;
  if (!isGroup(current)) return;
  await put([{ id, data: { ...current, name } }]);
}

/** Deletes a group. Its trackers and their entries are kept, and go to the end of the home screen. */
export async function deleteGroup(id: string): Promise<void> {
  const moving = trackersIn(id).map(({ id: trackerId, groupId: _, ...data }) => ({ id: trackerId, data }));
  const home = homeItems.value.filter((item) => item.id !== id);
  await put([{ id, data: null }, ...appendTo(home, moving)]);
}

export async function deleteTracker(id: string): Promise<void> {
  await put([{ id, data: null }, ...eventsFor(id).map((e) => ({ id: e.id, data: null }))]);
}

/** Logs an amount: at `ts`, or with a `start`, spread over the period from `start` to `ts`. */
export async function logEvent(trackerId: string, amount: number, ts = Date.now(), start?: number): Promise<string> {
  const id = crypto.randomUUID();
  const data: UsageEvent = { type: "event", trackerId, ts, amount };
  if (start !== undefined) data.start = start;
  await put([{ id, data }]);
  return id;
}

export async function deleteEvent(id: string): Promise<UsageEvent | null> {
  const data = records.get(id)?.data;
  if (!isUsageEvent(data)) return null;
  await put([{ id, data: null }]);
  return data;
}

/**
 * Changes an entry's time, start or amount. A `start` of null makes it a single moment again.
 * Returns the entry as it was, for undo.
 */
export async function updateEvent(id: string, patch: { ts?: number; amount?: number; start?: number | null }): Promise<UsageEvent | null> {
  const data = records.get(id)?.data;
  if (!isUsageEvent(data)) return null;
  const { start, ...rest } = patch;
  const next: UsageEvent = { ...data, ...rest };
  if (start === null) delete next.start;
  else if (start !== undefined) next.start = start;
  await put([{ id, data: next }]);
  return data;
}

export async function restoreEvent(id: string, event: UsageEvent): Promise<void> {
  await put([{ id, data: event }]);
}

/** Changes account-wide settings. Ones this version doesn't know (from a newer one) are kept. */
export async function updateSettings(patch: Partial<Omit<Settings, "type">>): Promise<void> {
  const current = records.get(SETTINGS_ID)?.data;
  await put([{ id: SETTINGS_ID, data: { ...(isSettings(current) ? current : {}), ...patch, type: "settings" } }]);
}

/** Saves changes: shown right away, and undone (and the promise rejected) if they can't be stored. */
async function put(changes: { id: string; data: RecordData | null }[]): Promise<void> {
  const before = new Map<string, LocalRecord | undefined>();
  const written = changes.map(({ id, data }) => {
    if (!before.has(id)) before.set(id, records.get(id));
    const record: LocalRecord = { id, data, dirty: true, rev: (records.get(id)?.rev ?? 0) + 1 };
    records.set(id, record);
    return record;
  });
  revision.value++;
  try {
    const tx = (await database()).transaction("records", "readwrite");
    await Promise.all([...written.map((record) => tx.store.put(record)), tx.done]);
  } catch (err) {
    const ours = new Set(written);
    for (const [id, record] of before) {
      if (!ours.has(records.get(id)!)) continue; // Changed again since.
      if (record) records.set(id, record);
      else records.delete(id);
    }
    revision.value++;
    forgetConnection();
    throw err;
  }
  scheduleSync();
}

// ---------------------------------------------------------------------------------------------
// Backups

export function exportBackup(): Backup {
  const { trackers, groups, events } = index.value;
  const entries = [...events.values()].flat().sort((a, b) => a.ts - b.ts);
  return createBackup({ trackers, groups, entries });
}

/**
 * Merges a backup into the account: its trackers, groups and entries are added, and any that are
 * already here are replaced with the backup's version. Nothing else is deleted.
 */
export async function importBackup(backup: ParsedBackup): Promise<void> {
  await put([...backup.groups, ...backup.trackers, ...backup.entries]);
}

// ---------------------------------------------------------------------------------------------
// Startup and accounts

export async function boot(): Promise<void> {
  const db = await database();
  const [storedKey, storedUserId, storedCursor, storedFormat] = await Promise.all([
    db.get("meta", "key"),
    db.get("meta", "userId"),
    db.get("meta", "cursor"),
    db.get("meta", "syncFormat"),
  ]);
  if (storedKey && storedUserId) {
    dataKey = storedKey;
    userId = storedUserId;
    cursor = storedFormat === SYNC_FORMAT ? (storedCursor ?? 0) : 0;
    for (const record of (await db.getAll("records")) as LocalRecord[]) records.set(record.id, record);
    revision.value++;
    phase.value = "ready";
    void syncNow();
  } else {
    phase.value = "signedOut";
  }

  addEventListener("online", () => void syncNow());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void syncNow();
  });
  setInterval(() => {
    if (document.visibilityState === "visible") void syncNow();
  }, 120_000);
}

/** Creates an account. The caller checks the key with isStrongEnough() first. */
export async function signUp(accountKey: string): Promise<"ok" | "taken"> {
  const keys = await deriveAccountKeys(accountKey);
  const keyBlob = await wrapDataKey(await generateDataKey(), keys.wrappingKey);
  try {
    await enter("/auth/signup", { authKey: keys.authKey, keyBlob }, keys.wrappingKey);
    return "ok";
  } catch (err) {
    if (err instanceof ApiError && err.status === 409) return "taken";
    throw err;
  }
}

/** Signs in with an account key as typed, pasted or filled in. */
export async function signIn(accountKey: string): Promise<"ok" | "unknown"> {
  const keys = await deriveAccountKeys(accountKey);
  try {
    await enter("/auth/signin", { authKey: keys.authKey }, keys.wrappingKey);
    return "ok";
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) return "unknown";
    throw err;
  }
}

/** Signs in or up with the server, then switches this device to that account. */
async function enter(path: string, body: unknown, wrappingKey: CryptoKey): Promise<void> {
  // Once the server has set the new account's session cookie, a sync would upload this device's
  // records (which may be another account's) to it, so none starts until the switch is done.
  syncPaused = true;
  try {
    const account = await api<AuthResponse>(path, { method: "POST", body });
    await useAccount(account, wrappingKey);
  } finally {
    syncPaused = false;
  }
  void syncNow();
}

async function useAccount(account: AuthResponse, wrappingKey: CryptoKey): Promise<void> {
  const key = await unwrapDataKey(account.keyBlob, wrappingKey);
  if (!key) throw new Error("Couldn't decrypt this account's key.");
  // Signing back in to the same account (after being signed out) keeps this device's data,
  // including changes that haven't synced yet.
  const switching = account.userId !== userId;
  if (switching) await clearLocal();
  dataKey = key;
  userId = account.userId;
  const tx = (await database()).transaction("meta", "readwrite");
  await Promise.all([tx.store.put(dataKey, "key"), tx.store.put(userId, "userId"), tx.store.put(cursor, "cursor"), tx.done]);
  phase.value = "ready";
  syncState.value = "idle";
  if (switching) otherTabs?.postMessage("reload");
}

export async function signOut(): Promise<void> {
  await fetch("/auth/signout", { method: "POST", signal: AbortSignal.timeout(10_000) }).catch(() => {});
  await clearLocal();
  phase.value = "signedOut";
}

export async function deleteAccount(): Promise<void> {
  await api("/api/account", { method: "DELETE" });
  await clearLocal();
  phase.value = "signedOut";
}

async function clearLocal(): Promise<void> {
  records.clear();
  dataKey = null;
  userId = null;
  cursor = 0;
  syncState.value = "idle";
  revision.value++;
  const db = await database();
  await Promise.all([db.clear("records"), db.clear("meta")]);
  otherTabs?.postMessage("reload");
}

// ---------------------------------------------------------------------------------------------
// Sync

let syncTimer: ReturnType<typeof setTimeout> | undefined;
let syncRunning: Promise<void> | null = null;
let syncAgain = false;
let syncPaused = false;

function scheduleSync(): void {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => void syncNow(), 400);
}

export function syncNow(): Promise<void> {
  if (phase.value !== "ready" || syncPaused) return Promise.resolve();
  if (syncRunning) {
    syncAgain = true;
    return syncRunning;
  }
  syncRunning = (async () => {
    do {
      syncAgain = false;
      await syncOnce();
    } while (syncAgain && phase.value === "ready");
  })().finally(() => (syncRunning = null));
  return syncRunning;
}

async function syncOnce(): Promise<void> {
  if (!dataKey) return;
  const key = dataKey;
  syncState.value = "syncing";
  try {
    for (;;) {
      if (syncPaused) return;
      const dirty = [...records.values()].filter((r) => r.dirty).slice(0, MAX_CHANGES_PER_SYNC);
      const sent = new Map(dirty.map((r) => [r.id, r.rev]));
      const changes = await Promise.all(
        dirty.map(async (r) => ({ id: r.id, data: r.data ? await encryptRecord(key, r.id, r.data) : null })),
      );
      const response = await api<SyncResponse>("/api/sync", { method: "POST", body: { cursor, changes } });
      // Everything that waits happens before local state is touched, so edits made meanwhile can't be
      // overwritten by what's applied below.
      const pulled = await Promise.all(response.changes.map(async ({ id, data }) => ({ id, data: data === null ? null : await decrypt(key, id, data) })));
      const db = await database();
      if (key !== dataKey) return; // Signed out or switched accounts mid-sync.

      const touched = new Set<string>();
      for (const [id, rev] of sent) {
        const record = records.get(id);
        if (!record || record.rev !== rev) continue; // Changed again while syncing; push next round.
        if (record.data === null) records.delete(id);
        else records.set(id, { ...record, dirty: false });
        touched.add(id);
      }
      for (const { id, data } of pulled) {
        const local = records.get(id);
        if (local?.dirty || data === undefined) continue; // Local edits win; they're pushed next round.
        if (data === null) records.delete(id);
        else records.set(id, { id, data, dirty: false, rev: local?.rev ?? 0 });
        touched.add(id);
      }
      if (touched.size > 0) revision.value++;

      // Stores records as they are now, so a stale copy can't overwrite a newer one.
      const tx = db.transaction(["records", "meta"], "readwrite");
      const store = tx.objectStore("records");
      const meta = tx.objectStore("meta");
      await Promise.all([
        ...[...touched].map((id) => {
          const record = records.get(id);
          return record ? store.put(record) : store.delete(id);
        }),
        meta.put(response.cursor, "cursor"),
        meta.put(SYNC_FORMAT, "syncFormat"),
        tx.done,
      ]);
      if (key !== dataKey) return;
      // Only once it's stored: if storing fails, the next round pulls these changes again.
      cursor = response.cursor;

      const moreToPush = [...records.values()].some((r) => r.dirty);
      if (!response.more && !moreToPush) break;
    }
    syncState.value = "idle";
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) syncState.value = "signedOut";
    else if (!navigator.onLine || err instanceof TypeError || (err instanceof DOMException && err.name === "TimeoutError")) syncState.value = "offline";
    else {
      console.error(err);
      syncState.value = "error";
      forgetConnection(); // In case it was storage that failed.
    }
  }
}

/**
 * A pulled record's contents, or undefined if it can't be decrypted. Records of types this version
 * doesn't know are kept (and not shown), so that a newer version can show them.
 */
async function decrypt(key: CryptoKey, id: string, data: string): Promise<RecordData | undefined> {
  try {
    const value = await decryptRecord(key, id, data);
    if (typeof value === "object" && value !== null) return value as RecordData;
  } catch {
    // Handled below.
  }
  console.warn("Skipping record that failed to decrypt", id);
  return undefined;
}

// ---------------------------------------------------------------------------------------------

class ApiError extends Error {
  constructor(
    public status: number,
    public body: unknown,
  ) {
    super(`HTTP ${status}`);
  }
}

async function api<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const response = await fetch(path, {
    // A request that never settles (e.g. suspended with the app) would otherwise stall sync for good.
    signal: AbortSignal.timeout(30_000),
    method: init.method ?? "GET",
    headers: init.body === undefined ? undefined : { "Content-Type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response.status, body);
  return body as T;
}
