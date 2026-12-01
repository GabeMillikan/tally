// App state: local IndexedDB storage, background sync with the server, and the sign-in flow.
//
// The device is the source of truth for display. Every change is written to IndexedDB first and
// marked dirty; sync pushes dirty records (encrypted) and pulls everything newer than our cursor.
// Conflicts resolve last-writer-wins per record.

import { computed, signal } from "@preact/signals";
import { openDB, type IDBPDatabase } from "idb";
import { MAX_CHANGES_PER_SYNC, type AuthResponse, type SyncResponse } from "../shared/api";
import { createBackup, type Backup, type ParsedBackup } from "./backup";
import { decryptRecord, deriveAccountKeys, encryptRecord, generateDataKey, unwrapDataKey, wrapDataKey } from "./crypto";
import { isGroup, isTracker, isUsageEvent, type Group, type RecordData, type Tracker, type UsageEvent } from "./model";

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
let db: IDBPDatabase;
let dataKey: CryptoKey | null = null;
let userId: string | null = null;
let cursor = 0;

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
    if (isTracker(data)) trackers.push({ ...data, id });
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
  await put([{ id, data: { ...current, ...patch } }]);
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

export async function logEvent(trackerId: string, amount: number, ts = Date.now()): Promise<string> {
  const id = crypto.randomUUID();
  await put([{ id, data: { type: "event", trackerId, ts, amount } }]);
  return id;
}

export async function deleteEvent(id: string): Promise<UsageEvent | null> {
  const data = records.get(id)?.data;
  if (!isUsageEvent(data)) return null;
  await put([{ id, data: null }]);
  return data;
}

/** Changes an entry's time or amount. Returns the entry as it was, for undo. */
export async function updateEvent(id: string, patch: Partial<Pick<UsageEvent, "ts" | "amount">>): Promise<UsageEvent | null> {
  const data = records.get(id)?.data;
  if (!isUsageEvent(data)) return null;
  await put([{ id, data: { ...data, ...patch } }]);
  return data;
}

export async function restoreEvent(id: string, event: UsageEvent): Promise<void> {
  await put([{ id, data: event }]);
}

async function put(changes: { id: string; data: RecordData | null }[]): Promise<void> {
  const tx = db.transaction("records", "readwrite");
  for (const { id, data } of changes) {
    const record: LocalRecord = { id, data, dirty: true, rev: (records.get(id)?.rev ?? 0) + 1 };
    records.set(id, record);
    void tx.store.put(record);
  }
  await tx.done;
  revision.value++;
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
  db = await openDB("tally", 2, {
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
  });
  const [storedKey, storedUserId, storedCursor] = await Promise.all([db.get("meta", "key"), db.get("meta", "userId"), db.get("meta", "cursor")]);
  if (storedKey && storedUserId) {
    dataKey = storedKey;
    userId = storedUserId;
    cursor = storedCursor ?? 0;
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
    const account = await api<AuthResponse>("/auth/signup", { method: "POST", body: { authKey: keys.authKey, keyBlob } });
    await useAccount(account, keys.wrappingKey);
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
    const account = await api<AuthResponse>("/auth/signin", { method: "POST", body: { authKey: keys.authKey } });
    await useAccount(account, keys.wrappingKey);
    return "ok";
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) return "unknown";
    throw err;
  }
}

async function useAccount(account: AuthResponse, wrappingKey: CryptoKey): Promise<void> {
  const key = await unwrapDataKey(account.keyBlob, wrappingKey);
  if (!key) throw new Error("Couldn't decrypt this account's key.");
  // Signing back in to the same account (after being signed out) keeps this device's data,
  // including changes that haven't synced yet.
  if (account.userId !== userId) await clearLocal();
  dataKey = key;
  userId = account.userId;
  const tx = db.transaction("meta", "readwrite");
  void tx.store.put(dataKey, "key");
  void tx.store.put(userId, "userId");
  void tx.store.put(cursor, "cursor");
  await tx.done;
  phase.value = "ready";
  syncState.value = "idle";
  void syncNow();
}

export async function signOut(): Promise<void> {
  await fetch("/auth/signout", { method: "POST" }).catch(() => {});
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
  await Promise.all([db.clear("records"), db.clear("meta")]);
  revision.value++;
}

// ---------------------------------------------------------------------------------------------
// Sync

let syncTimer: ReturnType<typeof setTimeout> | undefined;
let syncRunning: Promise<void> | null = null;
let syncAgain = false;

function scheduleSync(): void {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => void syncNow(), 400);
}

export function syncNow(): Promise<void> {
  if (phase.value !== "ready") return Promise.resolve();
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
      const dirty = [...records.values()].filter((r) => r.dirty).slice(0, MAX_CHANGES_PER_SYNC);
      const sent = new Map(dirty.map((r) => [r.id, r.rev]));
      const changes = await Promise.all(
        dirty.map(async (r) => ({ id: r.id, data: r.data ? await encryptRecord(key, r.id, r.data) : null })),
      );
      const response = await api<SyncResponse>("/api/sync", { method: "POST", body: { cursor, changes } });
      if (key !== dataKey) return; // Signed out or switched accounts mid-sync.

      const toPut: LocalRecord[] = [];
      const toDelete: string[] = [];
      for (const [id, rev] of sent) {
        const record = records.get(id);
        if (!record || record.rev !== rev) continue; // Changed again while syncing; push next round.
        if (record.data === null) {
          records.delete(id);
          toDelete.push(id);
        } else {
          record.dirty = false;
          toPut.push(record);
        }
      }
      let changed = false;
      for (const change of response.changes) {
        const local = records.get(change.id);
        if (local?.dirty) continue; // Local edit wins; it'll be pushed next round.
        if (change.data === null) {
          if (local) {
            records.delete(change.id);
            toDelete.push(change.id);
            changed = true;
          }
          continue;
        }
        let data: unknown;
        try {
          data = await decryptRecord(key, change.id, change.data);
        } catch {
          console.warn("Skipping record that failed to decrypt", change.id);
          continue;
        }
        if (!isTracker(data) && !isGroup(data) && !isUsageEvent(data)) continue;
        const record: LocalRecord = { id: change.id, data, dirty: false, rev: local?.rev ?? 0 };
        records.set(change.id, record);
        toPut.push(record);
        changed = true;
      }
      cursor = response.cursor;

      const tx = db.transaction(["records", "meta"], "readwrite");
      for (const record of toPut) void tx.objectStore("records").put(record);
      for (const id of toDelete) void tx.objectStore("records").delete(id);
      void tx.objectStore("meta").put(cursor, "cursor");
      await tx.done;
      if (changed || sent.size > 0) revision.value++;

      const moreToPush = [...records.values()].some((r) => r.dirty);
      if (!response.more && !moreToPush) break;
    }
    syncState.value = "idle";
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) syncState.value = "signedOut";
    else if (!navigator.onLine || err instanceof TypeError) syncState.value = "offline";
    else {
      console.error(err);
      syncState.value = "error";
    }
  }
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
    method: init.method ?? "GET",
    headers: init.body === undefined ? undefined : { "Content-Type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response.status, body);
  return body as T;
}
