// App state: local IndexedDB storage, background sync with the server, and sign-in / unlock flow.
//
// The device is the source of truth for display. Every change is written to IndexedDB first and
// marked dirty; sync pushes dirty records (encrypted) and pulls everything newer than our cursor.
// Conflicts resolve last-writer-wins per record.

import { computed, signal } from "@preact/signals";
import { openDB, type IDBPDatabase } from "idb";
import { MAX_CHANGES_PER_SYNC, type KeyResponse, type ServerKey, type SyncResponse } from "../shared/api";
import { decryptRecord, encryptRecord, generateDataKey, parseWrappedKey, unwrapDataKey, wrapDataKey } from "./crypto";
import { isTracker, isUsageEvent, type RecordData, type Tracker, type UsageEvent } from "./model";

export type WithId<T> = T & { id: string };

interface LocalRecord {
  id: string;
  /** null = deleted locally, tombstone waiting to be pushed. */
  data: RecordData | null;
  dirty: boolean;
  /** Bumped on every local change, so a sync can tell whether a record changed while in flight. */
  rev: number;
}

type Phase = "loading" | "signedOut" | "locked" | "ready";
type SyncState = "idle" | "syncing" | "offline" | "error" | "signedOut";

export const phase = signal<Phase>("loading");
export const connectError = signal<string | null>(null);
export const syncState = signal<SyncState>("idle");
export const hasPassword = signal(false);
/** Bumped whenever records change; read it to subscribe to data changes. */
export const revision = signal(0);

const records = new Map<string, LocalRecord>();
let db: IDBPDatabase;
let dataKey: CryptoKey | null = null;
let keyId: string | null = null;
let cursor = 0;
/** The server's wrapped key while waiting for the user to enter their password. */
let lockedKey: ServerKey | null = null;

// ---------------------------------------------------------------------------------------------
// Derived views

const index = computed(() => {
  void revision.value;
  const trackers: WithId<Tracker>[] = [];
  const events = new Map<string, WithId<UsageEvent>[]>();
  for (const { id, data } of records.values()) {
    if (isTracker(data)) trackers.push({ ...data, id });
    else if (isUsageEvent(data)) {
      let list = events.get(data.trackerId);
      if (!list) events.set(data.trackerId, (list = []));
      list.push({ ...data, id });
    }
  }
  trackers.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || a.createdAt - b.createdAt);
  for (const list of events.values()) list.sort((a, b) => a.ts - b.ts);
  return { trackers, events };
});

export const trackers = computed(() => index.value.trackers);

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

export async function createTracker(name: string): Promise<string> {
  const id = crypto.randomUUID();
  await put([{ id, data: { type: "tracker", name, createdAt: Date.now() } }]);
  return id;
}

export async function updateTracker(id: string, patch: Partial<Omit<Tracker, "type">>): Promise<void> {
  const current = records.get(id)?.data;
  if (!isTracker(current)) return;
  await put([{ id, data: { ...current, ...patch } }]);
}

/** Saves the home screen order. `ids` is every tracker, in the new order. */
export async function reorderTrackers(ids: string[]): Promise<void> {
  const changes: { id: string; data: Tracker }[] = [];
  ids.forEach((id, order) => {
    const current = records.get(id)?.data;
    if (isTracker(current) && current.order !== order) changes.push({ id, data: { ...current, order } });
  });
  if (changes.length) await put(changes);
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
// Startup, sign-in and unlock

export async function boot(): Promise<void> {
  db = await openDB("tally", 1, {
    upgrade(database) {
      database.createObjectStore("records", { keyPath: "id" });
      database.createObjectStore("meta");
    },
  });
  const [storedKey, storedKeyId, storedCursor, storedHasPassword] = await Promise.all([
    db.get("meta", "key"),
    db.get("meta", "keyId"),
    db.get("meta", "cursor"),
    db.get("meta", "hasPassword"),
  ]);
  if (storedKey && storedKeyId) {
    dataKey = storedKey;
    keyId = storedKeyId;
    cursor = storedCursor ?? 0;
    hasPassword.value = storedHasPassword ?? false;
    for (const record of (await db.getAll("records")) as LocalRecord[]) records.set(record.id, record);
    revision.value++;
    phase.value = "ready";
    void syncNow();
  } else {
    await connect();
  }

  addEventListener("online", () => void syncNow());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void syncNow();
  });
  setInterval(() => {
    if (document.visibilityState === "visible") void syncNow();
  }, 120_000);
}

/** No usable key on this device: sign in, then fetch (or create) the account's key. */
async function connect(): Promise<void> {
  connectError.value = null;
  try {
    const me = await fetch("/api/me");
    if (me.status === 401) {
      phase.value = "signedOut";
      return;
    }
    if (!me.ok) throw new Error(`HTTP ${me.status}`);

    let { key } = await api<KeyResponse>("/api/key");
    if (!key) key = await createKey();
    const wrapped = parseWrappedKey(key.blob);
    if (!wrapped.pw && (await unlockWith(key, ""))) return;
    lockedKey = key;
    phase.value = "locked";
  } catch (err) {
    console.error(err);
    connectError.value = "Couldn't reach the server. Check your connection and try again.";
    phase.value = "signedOut";
  }
}

async function createKey(): Promise<ServerKey> {
  const id = crypto.randomUUID();
  const key: ServerKey = { id, blob: await wrapDataKey(await generateDataKey(), id, "") };
  try {
    await api("/api/key", { method: "PUT", body: { key, expectedId: null } });
    return key;
  } catch (err) {
    // Another device created the key first; use theirs.
    if (err instanceof ApiError && err.status === 409) return (err.body as KeyResponse).key!;
    throw err;
  }
}

/** Tries a password against the locked key. Returns false if it's wrong. */
export async function unlock(password: string): Promise<boolean> {
  return lockedKey ? unlockWith(lockedKey, password) : false;
}

async function unlockWith(key: ServerKey, password: string): Promise<boolean> {
  const unwrapped = await unwrapDataKey(key.blob, key.id, password);
  if (!unwrapped) return false;
  dataKey = unwrapped;
  keyId = key.id;
  cursor = 0;
  lockedKey = null;
  hasPassword.value = parseWrappedKey(key.blob).pw;
  const tx = db.transaction("meta", "readwrite");
  void tx.store.put(dataKey, "key");
  void tx.store.put(keyId, "keyId");
  void tx.store.put(cursor, "cursor");
  void tx.store.put(hasPassword.value, "hasPassword");
  await tx.done;
  phase.value = "ready";
  void syncNow();
  return true;
}

export function signIn(): void {
  location.href = "/auth/login";
}

export async function signOut(): Promise<void> {
  await fetch("/auth/logout", { method: "POST" }).catch(() => {});
  await clearLocal();
  phase.value = "signedOut";
}

/** Forgot password: erase the account's server data and start over with a fresh key. */
export async function resetAccount(): Promise<void> {
  await api("/api/reset", { method: "POST" });
  await clearLocal();
  await connect();
}

export async function deleteAccount(): Promise<void> {
  await api("/api/account", { method: "DELETE" });
  await clearLocal();
  phase.value = "signedOut";
}

export type ChangePasswordResult = "ok" | "wrong-password";

export async function changePassword(current: string, next: string): Promise<ChangePasswordResult> {
  const { key } = await api<KeyResponse>("/api/key");
  if (!key || key.id !== keyId) {
    await handleKeyChanged();
    throw new Error("This account's data was reset from another device.");
  }
  const extractable = await unwrapDataKey(key.blob, key.id, current, true);
  if (!extractable) return "wrong-password";
  const blob = await wrapDataKey(extractable, key.id, next);
  await api("/api/key", { method: "PUT", body: { key: { id: key.id, blob }, expectedId: key.id } });
  hasPassword.value = next !== "";
  await db.put("meta", hasPassword.value, "hasPassword");
  return "ok";
}

async function clearLocal(): Promise<void> {
  records.clear();
  dataKey = null;
  keyId = null;
  cursor = 0;
  lockedKey = null;
  hasPassword.value = false;
  await Promise.all([db.clear("records"), db.clear("meta")]);
  revision.value++;
}

/** The account was reset elsewhere, so our key and data are stale. Start over from the server. */
async function handleKeyChanged(): Promise<void> {
  await clearLocal();
  await connect();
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
  if (!dataKey || !keyId) return;
  const key = dataKey;
  syncState.value = "syncing";
  try {
    for (;;) {
      const dirty = [...records.values()].filter((r) => r.dirty).slice(0, MAX_CHANGES_PER_SYNC);
      const sent = new Map(dirty.map((r) => [r.id, r.rev]));
      const changes = await Promise.all(
        dirty.map(async (r) => ({ id: r.id, data: r.data ? await encryptRecord(key, r.id, r.data) : null })),
      );
      const response = await api<SyncResponse>("/api/sync", { method: "POST", body: { keyId, cursor, changes } });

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
        if (!isTracker(data) && !isUsageEvent(data)) continue;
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
    else if (err instanceof ApiError && err.status === 409) await handleKeyChanged();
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
