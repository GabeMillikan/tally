import { useState } from "preact/hooks";
import { changePassword, deleteAccount, hasPassword, pendingChanges, signOut, syncNow, syncState } from "./store";
import { Icon, TopBar, goBack, showToast } from "./ui";

export function Settings() {
  return (
    <div class="screen">
      <TopBar title="Settings" back={() => goBack()} />
      <main class="content">
        <PasswordSection />
        <SyncSection />
        <AccountSection />
        <section class="settings-group">
          <h2 class="section-title">Privacy</h2>
          <div class="card stack small muted">
            <p>
              Everything you log is encrypted on your device before it's uploaded. The server stores only scrambled data. It can't read your
              tracker names, amounts or times, and it can't tell trackers and entries apart.
            </p>
            <p>
              The server knows your Google account ID, roughly how many records you have, and when your device syncs. It never sees your
              email or name.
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

function PasswordSection() {
  const has = hasPassword.value;
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: Event, newPassword: string) {
    e.preventDefault();
    setError(null);
    if (newPassword !== "" && newPassword !== confirm) return setError("The new passwords don't match.");
    setBusy(true);
    try {
      const result = await changePassword(has ? current : "", newPassword);
      if (result === "wrong-password") return setError("Your current password is incorrect.");
      showToast(newPassword ? "Password saved" : "Password removed");
      setOpen(false);
      setCurrent("");
      setNext("");
      setConfirm("");
    } catch (err) {
      setError(err instanceof Error && err.message.startsWith("This account") ? err.message : "Couldn't save. Check your connection.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section class="settings-group">
      <h2 class="section-title">Encryption password</h2>
      <div class="card stack">
        <div class="note" style={{ color: "var(--text)" }}>
          <Icon name={has ? "shield" : "lock"} />
          <span>
            {has ? (
              <>
                <strong>Protected by your password.</strong> Only someone with your password can decrypt your data.
              </>
            ) : (
              <>
                <strong>No password set.</strong> Your data is encrypted, but the key isn't protected by a password. Set one to keep the
                server operator from being able to read your data.
              </>
            )}
          </span>
        </div>
        {!open ? (
          <button class="btn block" onClick={() => setOpen(true)}>
            {has ? "Change password" : "Set a password"}
          </button>
        ) : (
          <form class="stack" onSubmit={(e) => submit(e, next)} data-form-type="change_password">
            {has && (
              <label class="field">
                Current password
                <input class="input" type="password" id="current-password" name="current-password" autoComplete="current-password" data-form-type="password" value={current} onInput={(e) => setCurrent(e.currentTarget.value)} />
              </label>
            )}
            <label class="field">
              New password
              <input class="input" type="password" id="new-password" name="new-password" autoComplete="new-password" data-form-type="password,new" value={next} onInput={(e) => setNext(e.currentTarget.value)} />
            </label>
            <label class="field">
              Confirm new password
              <input class="input" type="password" id="confirm-password" name="confirm-password" autoComplete="new-password" data-form-type="password,confirmation" value={confirm} onInput={(e) => setConfirm(e.currentTarget.value)} />
            </label>
            <p class="muted small">
              You'll enter it once on each new device. Devices that are already signed in stay unlocked.{" "}
              <strong>If you forget it, your data can't be recovered.</strong>
            </p>
            {error && <p class="error">{error}</p>}
            <div class="row">
              <button type="button" class="btn" onClick={() => setOpen(false)} disabled={busy}>
                Cancel
              </button>
              <button type="submit" class="btn primary" style={{ flex: 1 }} disabled={busy || !next}>
                {busy ? "Saving…" : "Save password"}
              </button>
            </div>
            {has && (
              <button type="button" class="btn ghost" onClick={(e) => submit(e, "")} disabled={busy}>
                Remove password
              </button>
            )}
          </form>
        )}
      </div>
    </section>
  );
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
              : "Everything is backed up.";
  return (
    <section class="settings-group">
      <h2 class="section-title">Sync</h2>
      <div class="card row">
        <span style={{ flex: 1 }}>{status}</span>
        <button class="btn" onClick={() => void syncNow()} disabled={state === "syncing"}>
          Sync now
        </button>
      </div>
    </section>
  );
}

function AccountSection() {
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const pending = pendingChanges.value;

  return (
    <section class="settings-group">
      <h2 class="section-title">Account</h2>
      <button
        class="btn block"
        onClick={() => {
          if (pending > 0 && !confirmSignOut) return setConfirmSignOut(true);
          void signOut();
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
