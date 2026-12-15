import { useState } from "preact/hooks";
import { MIN_SECRET_LENGTH, generateAccountKey, isStrongEnough } from "./crypto";
import { EntryEditor, NewEntry } from "./entry";
import { GroupScreen, GroupSettings } from "./group";
import { Home } from "./home";
import { Settings } from "./settings";
import { pendingChanges, phase, signIn, signUp } from "./store";
import { TrackerSettings } from "./tracker-settings";
import { TrackerScreen } from "./tracker";
import { Landing, TechPage } from "./site";
import { Icon, ToastView, goBack, navigate, page, route, showToast } from "./ui";

export function App() {
  return (
    <>
      <Screen />
      <ToastView />
    </>
  );
}

function Screen() {
  if (phase.value === "loading") return null;
  if (page.value === "/tech") return <TechPage />;
  if (page.value === "/about") return <Landing />;
  return phase.value === "ready" ? <Router /> : <SignedOut />;
}

/** The welcome page, or the screens it opens to sign in or create an account. */
function SignedOut() {
  const [first] = route.value;
  if (first === "login") return <Gate />;
  if (first === "create") return <CreateAccount onBack={() => goBack()} />;
  return <Landing />;
}

function Router() {
  const [first, id, sub, subId] = route.value;
  if (first === "settings") return <Settings />;
  if (first === "signin") return <SignInAgain />;
  if (first === "g" && id) {
    if (sub === "edit") return <GroupSettings key={id} id={id} />;
    return <GroupScreen key={id} id={id} />;
  }
  if (first === "t" && id) {
    if (sub === "edit") return <TrackerSettings key={id} id={id} />;
    if (sub === "entry" && subId) return <EntryEditor key={subId} trackerId={id} id={subId} />;
    if (sub === "custom") return <NewEntry key={id} trackerId={id} amount={subId} />;
    return <TrackerScreen key={id} id={id} tab={sub === "trends" || sub === "history" ? sub : "log"} />;
  }
  return <Home />;
}

/** Signing in, from the welcome page. */
function Gate() {
  return (
    <main class="gate">
      <button class="icon-btn gate-back" onClick={() => goBack()} aria-label="Back">
        <Icon name="back" />
      </button>
      <img class="logo" src="/icons/icon-192.png" alt="" />
      <div class="stack">
        <h1>Welcome back</h1>
        <p class="lede">Sign in with your account key. Your password manager may fill it in for you.</p>
      </div>
      <SignInForm onDone={enterApp} />
      <button class="btn ghost" onClick={() => navigate("/create", true)}>
        New here? Create an account
      </button>
      <div class="note">
        <Icon name="shield" />
        <span>
          Your trackers and entries are encrypted on your device with your account key before they're uploaded, so the server can't read
          them. The key never leaves your device.
        </span>
      </div>
    </main>
  );
}

/** Leaves the sign-in or sign-up screen for the app's home screen, once signed in. */
function enterApp() {
  navigate("/", true);
}

/** Shown when the session ended but this device still has the account's data. */
function SignInAgain() {
  const pending = pendingChanges.value;
  return (
    <main class="gate">
      <div class="stack">
        <h1>Sign in again</h1>
        <p class="lede">You were signed out. Your entries are still on this device. Sign in with the same account key to keep backing them up.</p>
        {pending > 0 && (
          <p class="muted small">
            Signing in to a different account replaces this device's data, and the {pending} change{pending === 1 ? "" : "s"} not backed up yet
            would be lost.
          </p>
        )}
      </div>
      <SignInForm onDone={() => goBack()} />
      <button class="btn ghost" onClick={() => goBack()}>
        Not now
      </button>
    </main>
  );
}

function SignInForm(props: { onDone?: () => void }) {
  const [accountKey, setAccountKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: Event) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await signIn(accountKey);
      if (result === "unknown") return setError("No account uses that key.");
      props.onDone?.();
    } catch (err) {
      console.error(err);
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form class="stack" onSubmit={submit} data-form-type="login">
      <input
        class="input"
        type="password"
        id="current-password"
        name="current-password"
        aria-label="Account key"
        autoComplete="current-password"
        data-form-type="password"
        placeholder="Account key"
        value={accountKey}
        onInput={(e) => setAccountKey(e.currentTarget.value)}
        autoFocus
      />
      {error && <p class="error">{error}</p>}
      <button type="submit" class="btn primary block" disabled={busy || !accountKey.trim()}>
        {busy ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}

function CreateAccount(props: { onBack: () => void }) {
  const [accountKey, setAccountKey] = useState(generateAccountKey);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: Event) {
    e.preventDefault();
    setError(null);
    if (!isStrongEnough(accountKey)) return setError(`Use a key of at least ${MIN_SECRET_LENGTH} characters.`);
    setBusy(true);
    try {
      const result = await signUp(accountKey);
      if (result === "taken") setError("That key is already in use. Sign in with it instead.");
      else enterApp();
    } catch (err) {
      console.error(err);
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(accountKey);
      showToast("Account key copied");
    } catch {
      setShown(true);
    }
  }

  return (
    <main class="gate">
      <button class="icon-btn gate-back" onClick={props.onBack} disabled={busy} aria-label="Back">
        <Icon name="back" />
      </button>
      <div class="stack">
        <h1>Your account key</h1>
        <p class="lede">
          This key is how you sign in, and it encrypts your data. Save it in your password manager. If your password manager suggests a
          strong password instead, that works too.
        </p>
      </div>
      {/* A real password field, so password managers offer to save the key or to suggest their own. */}
      <form class="stack" onSubmit={submit} data-form-type="register">
        <input
          class="input"
          type="password"
          id="new-password"
          name="new-password"
          aria-label="Account key"
          autoComplete="new-password"
          data-form-type="password,new"
          value={accountKey}
          onInput={(e) => setAccountKey(e.currentTarget.value)}
        />
        {accountKey ? (
          <>
            {shown && <p class="account-key">{accountKey}</p>}
            <div class="row">
              <button type="button" class="btn" style={{ flex: 1 }} onClick={() => void copy()}>
                Copy
              </button>
              <button type="button" class="btn" style={{ flex: 1 }} onClick={() => setShown(!shown)}>
                {shown ? "Hide" : "Show"}
              </button>
            </div>
          </>
        ) : (
          <button type="button" class="btn block" onClick={() => setAccountKey(generateAccountKey())}>
            Suggest a key
          </button>
        )}
        <p class="muted small">
          It can't be recovered or reset. <strong>If you lose it, your data is gone for good.</strong>
        </p>
        {error && <p class="error">{error}</p>}
        <button type="submit" class="btn primary block" disabled={busy || !accountKey.trim()}>
          {busy ? "Creating account…" : "I've saved it, continue"}
        </button>
      </form>
      <button class="btn ghost" onClick={() => navigate("/login", true)} disabled={busy}>
        Already have an account? Sign in
      </button>
    </main>
  );
}
