import { useRef, useState } from "preact/hooks";
import { BackupError, parseBackup, type ParsedBackup } from "./backup";
import { toDateInput } from "./stats";
import { deleteAccount, exportBackup, importBackup, pendingChanges, signOut, syncNow, syncState } from "./store";
import { TopBar, goBack, keepScreenOnNextReturn, navigate, showToast } from "./ui";

export function Settings() {
  return (
    <div class="screen">
      <TopBar title="Settings" back={() => goBack()} />
      <main class="content">
        <AccountSection />
        <BackupSection />
        <SyncSection />
        <section class="settings-group">
          <h2 class="section-title">Privacy</h2>
          <div class="card stack small muted">
            <p>
              Everything you log is encrypted on your device with your account key before it's uploaded. The server stores only scrambled
              data. It can't read your tracker names, amounts or times.
            </p>
            <p>
              The server knows roughly how many records you have, how big they are, and when your device syncs, which may hint at how much
              you log. Your account key never leaves your device.
            </p>
          </div>
        </section>
        <p class="small muted" style={{ textAlign: "center" }}>
          Version {__COMMIT__}
        </p>
      </main>
    </div>
  );
}

function AccountSection() {
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const pending = pendingChanges.value;

  return (
    <section class="settings-group">
      <h2 class="section-title">Account</h2>
      <p class="card muted small">
        Your account key, saved in your password manager, is how you sign in on another device. It can't be recovered, so keep it safe.
      </p>
      <button
        class="btn block"
        onClick={() => {
          if (pending > 0 && !confirmSignOut) return setConfirmSignOut(true);
          // Back to the home screen, so signing in again doesn't land here.
          void signOut().then(() => navigate("/", true));
        }}
      >
        {confirmSignOut ? `Sign out and lose ${pending} unsynced change${pending === 1 ? "" : "s"}?` : "Sign out of this device"}
      </button>
      <button
        class="btn danger block"
        onClick={async () => {
          if (!confirmDelete) return setConfirmDelete(true);
          try {
            await deleteAccount();
            navigate("/", true);
          } catch {
            showToast("Couldn't delete your account. Check your connection.", { tone: "danger" });
          }
        }}
      >
        {confirmDelete ? "Tap again to permanently delete all your data" : "Delete account and all data"}
      </button>
    </section>
  );
}

function BackupSection() {
  const fileInput = useRef<HTMLInputElement>(null);
  const [pendingImport, setPendingImport] = useState<{ name: string; backup: ParsedBackup } | null>(null);
  const [busy, setBusy] = useState(false);

  async function chooseFile(file: File | undefined) {
    if (!file) return;
    try {
      setPendingImport({ name: file.name, backup: parseBackup(await file.text()) });
    } catch (err) {
      showToast(err instanceof BackupError ? err.message : "Couldn't read that file.", { tone: "danger" });
    }
  }

  async function confirmImport() {
    if (!pendingImport) return;
    setBusy(true);
    try {
      await importBackup(pendingImport.backup);
      showToast(`Imported ${describe(pendingImport.backup)}`);
      setPendingImport(null);
    } catch (err) {
      console.error(err);
      showToast("Couldn't import the backup.", { tone: "danger" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section class="settings-group">
      <h2 class="section-title">Backup</h2>
      <div class="card stack">
        <p class="muted small">
          Export saves all your trackers, groups and entries to a file. The file isn't encrypted, so keep it somewhere private.
        </p>
        {pendingImport ? (
          <>
            <p>
              Import {describe(pendingImport.backup)} from <strong>{pendingImport.name}</strong>? Anything already here that's also in the
              backup is replaced with the backup's version. Nothing is deleted.
            </p>
            <div class="row">
              <button class="btn" onClick={() => setPendingImport(null)} disabled={busy}>
                Cancel
              </button>
              <button class="btn primary" style={{ flex: 1 }} onClick={() => void confirmImport()} disabled={busy}>
                {busy ? "Importing…" : "Import"}
              </button>
            </div>
          </>
        ) : (
          <div class="row">
            <button class="btn" style={{ flex: 1 }} onClick={() => void exportFile()}>
              Export
            </button>
            <button
              class="btn"
              style={{ flex: 1 }}
              onClick={() => {
                keepScreenOnNextReturn();
                fileInput.current?.click();
              }}
            >
              Import
            </button>
          </div>
        )}
        <input
          ref={fileInput}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(e) => {
            void chooseFile(e.currentTarget.files?.[0]);
            e.currentTarget.value = "";
          }}
        />
      </div>
    </section>
  );
}

function describe(backup: ParsedBackup): string {
  const t = backup.trackers.length;
  const g = backup.groups.length;
  const e = backup.entries.length;
  const groups = g ? `, ${g} group${g === 1 ? "" : "s"}` : "";
  return `${t} tracker${t === 1 ? "" : "s"}${groups} and ${e} entr${e === 1 ? "y" : "ies"}`;
}

/** Saves the backup: the share sheet on phones (so it can go to Files, Drive…), a download elsewhere. */
async function exportFile(): Promise<void> {
  const name = `tally-backup-${toDateInput(new Date())}.json`;
  const file = new File([JSON.stringify(exportBackup(), null, 2)], name, { type: "application/json" });
  if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
    try {
      keepScreenOnNextReturn();
      await navigator.share({ files: [file] });
      return;
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      // Otherwise fall back to a download.
    }
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function SyncSection() {
  const state = syncState.value;
  const pending = pendingChanges.value;
  const status =
    state === "syncing"
      ? "Syncing…"
      : state === "offline"
        ? "Offline. Changes are saved on this device."
        : state === "signedOut"
          ? "Signed out. Sign in again to sync."
          : state === "error"
            ? "Sync failed. It will retry automatically."
            : pending
              ? `${pending} change${pending === 1 ? "" : "s"} waiting to sync`
              : "Everything is synced.";
  return (
    <section class="settings-group">
      <h2 class="section-title">Sync</h2>
      <div class="card row">
        <span style={{ flex: 1 }}>{status}</span>
        {state === "signedOut" ? (
          <button class="btn primary" onClick={() => navigate("/signin")}>
            Sign in
          </button>
        ) : (
          <button class="btn" onClick={() => void syncNow()} disabled={state === "syncing"}>
            Sync now
          </button>
        )}
      </div>
    </section>
  );
}
