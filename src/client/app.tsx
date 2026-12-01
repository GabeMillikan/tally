import { useState } from "preact/hooks";
import { Home } from "./home";
import { Settings } from "./settings";
import { connectError, phase, resetAccount, signIn, signOut, unlock } from "./store";
import { TrackerSettings } from "./tracker-settings";
import { TrackerScreen } from "./tracker";
import { Icon, ToastView, route } from "./ui";

const loginFailed = new URLSearchParams(location.search).get("login") === "failed";
if (location.search) history.replaceState(null, "", location.pathname + location.hash);

export function App() {
  return (
    <>
      <Screen />
      <ToastView />
    </>
  );
}

function Screen() {
  switch (phase.value) {
    case "loading":
      return null;
    case "signedOut":
      return <SignIn />;
    case "locked":
      return <Unlock />;
    case "ready":
      return <Router />;
  }
}

function Router() {
  const [first, id, sub] = route.value;
  if (first === "settings") return <Settings />;
  if (first === "t" && id) {
    if (sub === "edit") return <TrackerSettings key={id} id={id} />;
    return <TrackerScreen key={id} id={id} tab={sub === "trends" || sub === "history" ? sub : "log"} />;
  }
  return <Home />;
}

function SignIn() {
  return (
    <main class="gate">
      <img class="logo" src="/icons/icon-192.png" alt="" />
      <div class="stack">
        <h1>Tally</h1>
        <p class="lede">Keep count of the things you want to cut back on. Set limits, watch your trends, and taper off at your own pace.</p>
      </div>
      <div class="stack">
        <button class="btn primary block" onClick={signIn}>
          Sign in with Google
        </button>
        {import.meta.env.DEV && (
          <a class="btn block" href="/auth/dev-login?user=demo">
            Dev sign-in (local only)
          </a>
        )}
        {(connectError.value || loginFailed) && <p class="error">{connectError.value ?? "Sign-in didn't complete. Please try again."}</p>}
      </div>
      <div class="note">
        <Icon name="shield" />
        <span>
          Your trackers and entries are encrypted on your device before they're saved, so the server can't read them. Your email is never
          stored. Signing in lets you back up and sync between devices.
        </span>
      </div>
    </main>
  );
}

function Unlock() {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forgot, setForgot] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  async function submit(e: Event) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const ok = await unlock(password);
    setBusy(false);
    if (!ok) setError("That password didn't work. Try again.");
  }

  return (
    <main class="gate">
      <div class="stack">
        <h1>Enter your password</h1>
        <p class="lede">Your data is protected by an encryption password. You only need to enter it once on this device.</p>
      </div>
      <form class="stack" onSubmit={submit} data-form-type="login">
        <input
          class="input"
          type="password"
          id="current-password"
          name="current-password"
          aria-label="Encryption password"
          autoComplete="current-password"
          data-form-type="password"
          placeholder="Encryption password"
          value={password}
          onInput={(e) => setPassword(e.currentTarget.value)}
          autoFocus
        />
        {error && <p class="error">{error}</p>}
        <button type="submit" class="btn primary block" disabled={busy || !password}>
          {busy ? "Unlocking…" : "Unlock"}
        </button>
      </form>
      {!forgot ? (
        <div class="row" style={{ justifyContent: "space-between" }}>
          <button class="btn ghost" onClick={() => setForgot(true)}>
            Forgot password?
          </button>
          <button class="btn ghost" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      ) : (
        <div class="card stack">
          <p>
            Your password can't be recovered, because your data is encrypted with it. You can erase everything stored for this account and
            start fresh. <strong>All of your trackers and entries will be lost.</strong>
          </p>
          <button
            class="btn danger block"
            onClick={async () => {
              if (!confirmReset) return setConfirmReset(true);
              try {
                await resetAccount();
              } catch {
                setError("Couldn't reset. Check your connection.");
              }
            }}
          >
            {confirmReset ? "Tap again to erase all data" : "Erase data and start over"}
          </button>
          <button class="btn" onClick={() => setForgot(false)}>
            Cancel
          </button>
        </div>
      )}
    </main>
  );
}
