// The pages about Tally: the welcome page (the home page when signed out, and /about), and /tech,
// how it's built. They're wider than the app's screens, and work signed in or out.

import { signal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useEffect } from "preact/hooks";
import { phase } from "./store";
import { GoalMeter, Icon, LimitMeter, PageLink, Timers, installed, navigate, now, openPage } from "./ui";

const SOURCE = "https://github.com/GabeMillikan/tally";
const AUTHOR = "https://github.com/GabeMillikan";

// ---------- Install ----------

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

/** Chrome and Edge's install prompt, kept for an "Install app" button. Null where it isn't offered. */
const installPrompt = signal<InstallPromptEvent | null>(null);
addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installPrompt.value = e as InstallPromptEvent;
});
addEventListener("appinstalled", () => (installPrompt.value = null));

async function install(): Promise<void> {
  const prompt = installPrompt.value;
  if (!prompt) return;
  await prompt.prompt();
  if ((await prompt.userChoice).outcome === "accepted") installPrompt.value = null;
}

// ---------- Shared pieces ----------

/** Sets the tab's title while a page is open. */
function useTitle(title: string): void {
  useEffect(() => {
    document.title = title;
    return () => void (document.title = "Tally");
  }, [title]);
}

const signedIn = () => phase.value === "ready";

/** The primary call to action: sign up, or once signed in, back to the app. */
function PrimaryCta({ large }: { large?: boolean }) {
  const cls = `btn primary${large ? " lg" : ""}`;
  if (signedIn()) {
    return (
      <PageLink to="/" class={cls}>
        Open Tally <Icon name="arrow" />
      </PageLink>
    );
  }
  return (
    <button class={cls} onClick={() => navigate("/create")}>
      Get started, it's free <Icon name="arrow" />
    </button>
  );
}

function SiteHeader() {
  return (
    <header class="site-header">
      <div class="site-wrap site-header-row">
        <PageLink to={signedIn() ? "/about" : "/"} class="brand" aria-label="Tally home">
          <img src="/icons/favicon.svg" alt="" width={30} height={30} />
          Tally
        </PageLink>
        <nav class="site-nav" aria-label="Pages">
          <PageLink to="/tech" class="nav-link hide-narrow">
            How it's built
          </PageLink>
          <a class="nav-link icon-link hide-narrow" href={SOURCE} target="_blank" rel="noopener" aria-label="Source code on GitHub">
            <GitHubMark />
          </a>
          {signedIn() ? (
            <PageLink to="/" class="btn primary sm">
              Open Tally
            </PageLink>
          ) : (
            <>
              <button class="btn ghost sm" onClick={() => navigate("/login")}>
                Sign in
              </button>
              <button class="btn primary sm" onClick={() => navigate("/create")}>
                Get started
              </button>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}

function SiteFooter() {
  return (
    <footer class="site-footer">
      <div class="site-wrap footer-row">
        <div class="footer-brand">
          <img src="/icons/favicon.svg" alt="" width={24} height={24} />
          <span>
            <strong>Tally</strong>
            <span class="muted"> · Made by </span>
            <a href={AUTHOR} target="_blank" rel="noopener">
              Gabe Millikan
            </a>
          </span>
        </div>
        <nav class="footer-links" aria-label="More">
          <PageLink to={signedIn() ? "/about" : "/"}>About</PageLink>
          <PageLink to="/tech">How it's built</PageLink>
          <a href={SOURCE} target="_blank" rel="noopener">
            Source code
          </a>
          {signedIn() ? <PageLink to="/">Open app</PageLink> : <button onClick={() => navigate("/login")}>Sign in</button>}
        </nav>
      </div>
    </footer>
  );
}

function GitHubMark() {
  return (
    <svg class="icon" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

function Section(props: { id?: string; class?: string; eyebrow?: string; title: string; lede?: ComponentChildren; children: ComponentChildren }) {
  return (
    <section id={props.id} class={`site-section ${props.class ?? ""}`}>
      <div class="site-wrap">
        <div class="section-head">
          {props.eyebrow && <p class="eyebrow">{props.eyebrow}</p>}
          <h2>{props.title}</h2>
          {props.lede && <p class="section-lede">{props.lede}</p>}
        </div>
        {props.children}
      </div>
    </section>
  );
}

function Feature(props: { icon: string; title: string; children: ComponentChildren }) {
  return (
    <article class="feature">
      <span class="feature-icon">
        <Icon name={props.icon} />
      </span>
      <h3>{props.title}</h3>
      <p>{props.children}</p>
    </article>
  );
}

// ---------- Welcome page ----------

export function Landing() {
  useTitle("Tally: keep count, change at your own pace");
  return (
    <div class="site">
      <SiteHeader />
      <main>
        <section class="hero">
          <div class="site-wrap hero-grid">
            <div class="hero-copy">
              <p class="pill">
                <Icon name="shield" /> Free · End-to-end encrypted · Works offline
              </p>
              <h1>
                Keep count.
                <br />
                <span class="accent-text">Change at your own pace.</span>
              </h1>
              <p class="hero-lede">
                Tally is a simple tracker for the things you want to cut back on, like coffee, drinks or cigarettes, and the things you
                want to keep up with, like water and workouts. Log in a tap, set limits and goals that roll with you, and see how
                you're really doing.
              </p>
              <div class="cta-row">
                <PrimaryCta large />
                {signedIn() ? (
                  <PageLink to="/tech" class="btn lg">
                    How it's built
                  </PageLink>
                ) : (
                  <button class="btn lg" onClick={() => navigate("/login")}>
                    Sign in
                  </button>
                )}
              </div>
              <p class="hero-note">No email or password. No ads. Your data is encrypted before it leaves your device.</p>
            </div>
            <PhonePreview />
          </div>
        </section>

        <section class="uses" aria-label="Things people track">
          <div class="site-wrap uses-row">
            <div>
              <p class="eyebrow">Cut back on</p>
              <ul class="tags">
                {["Coffee", "Drinks", "Cigarettes", "Vaping", "Sugar", "Takeout"].map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </div>
            <div>
              <p class="eyebrow">Keep up with</p>
              <ul class="tags good">
                {["Water", "Workouts", "Stretching", "Reading", "Vitamins", "Steps outside"].map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        <Section id="features" eyebrow="Features" title="Everything you need, nothing you don't" lede="Built to be opened twenty times a day: fast, calm, and out of the way.">
          <div class="feature-grid">
            <Feature icon="clock" title="Limits that roll with you">
              "At most 3 in any 24 hours", counted back from right now rather than from midnight. Tally warns you before you go over,
              and counts down to when there's room again.
            </Feature>
            <Feature icon="target" title="Goals to keep up with">
              "At least 1 in any 7 days", for each muscle group or each glass of water. See what's left to go, and when a goal is due
              again.
            </Feature>
            <Feature icon="chart" title="Trends that tell the truth">
              Hourly, daily, weekly and monthly charts, compared with what's usual for you. Swipe back through any earlier period.
              Add what it costs, and see it all in dollars too.
            </Feature>
            <Feature icon="tap" title="Log in a tap">
              One big button, with a numpad for amounts. Forgot your phone? Log it for earlier, or spread it over a few hours.
            </Feature>
            <Feature icon="folder" title="Groups">
              Keep related trackers together, like a Gym group with one tracker per muscle group, and see at a glance which are
              behind.
            </Feature>
            <Feature icon="cloud" title="Offline first, synced everywhere">
              Install it on your home screen. Entries save on your device instantly and sync across your devices when you're back
              online.
            </Feature>
          </div>
        </Section>

        <Section eyebrow="How it works" title="Three steps, then just tap">
          <ol class="steps">
            <li>
              <span class="step-num">1</span>
              <h3>Make a tracker</h3>
              <p>Name it, and add a limit like "3 in any 24 hours", a goal, or both. Or neither: just keep count.</p>
            </li>
            <li>
              <span class="step-num">2</span>
              <h3>Log it when it happens</h3>
              <p>Tap Log. Tally tells you if that puts you over, or meets your goal, and you can undo it.</p>
            </li>
            <li>
              <span class="step-num">3</span>
              <h3>See where you stand</h3>
              <p>Meters, countdowns and charts show how today compares with what's usual, and whether you're trending the right way.</p>
            </li>
          </ol>
        </Section>

        <section class="site-section privacy">
          <div class="site-wrap privacy-grid">
            <div>
              <p class="eyebrow">Private by design</p>
              <h2>What you track is nobody else's business</h2>
              <p class="section-lede">
                Everything you log is encrypted on your device before it's uploaded. The server stores scrambled data it has no way to
                read: not your tracker names, not your amounts, not your times.
              </p>
              <PageLink to="/tech" class="text-link">
                How the encryption works <Icon name="arrow" />
              </PageLink>
            </div>
            <ul class="privacy-list">
              <li>
                <Icon name="lock" />
                <div>
                  <strong>End-to-end encrypted</strong>
                  <span>AES-256 on your device, with a key that never leaves it.</span>
                </div>
              </li>
              <li>
                <Icon name="key" />
                <div>
                  <strong>No email, no password</strong>
                  <span>One account key, saved in your password manager. That's your whole account.</span>
                </div>
              </li>
              <li>
                <Icon name="eyeOff" />
                <div>
                  <strong>No ads, no third-party trackers</strong>
                  <span>Nothing on the page loads from anywhere but Tally itself.</span>
                </div>
              </li>
              <li>
                <Icon name="download" />
                <div>
                  <strong>Your data, your copy</strong>
                  <span>Export everything as a plain file whenever you like, or delete your account and all of it.</span>
                </div>
              </li>
            </ul>
          </div>
        </section>

        {!installed && <InstallSection />}

        <section class="site-section final-cta">
          <div class="site-wrap final-cta-box">
            <img src="/icons/icon-192.png" alt="" width={64} height={64} />
            <h2>{signedIn() ? "Your trackers are waiting" : "Start keeping count"}</h2>
            <p class="section-lede">{signedIn() ? "Pick up right where you left off." : "It takes about ten seconds, and it's free."}</p>
            <PrimaryCta large />
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}

function InstallSection() {
  return (
    <Section eyebrow="Install" title="Put it on your home screen" lede="Tally is a web app that installs like any other: full screen, its own icon, and it works offline.">
      <div class="platforms">
        <div class="platform">
          <Icon name="phone" />
          <h3>iPhone and iPad</h3>
          <p>
            Open this page in Safari, tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>.
          </p>
        </div>
        <div class="platform">
          <Icon name="phone" />
          <h3>Android</h3>
          <p>
            In Chrome, open the <strong>⋮</strong> menu and tap <strong>Add to home screen</strong> or <strong>Install app</strong>.
          </p>
        </div>
        <div class="platform">
          <Icon name="download" />
          <h3>Computer</h3>
          <p>In Chrome or Edge, click the install icon at the end of the address bar. Or just keep it in a tab.</p>
        </div>
      </div>
      {installPrompt.value && (
        <div class="center">
          <button class="btn primary" onClick={() => void install()}>
            <Icon name="download" /> Install Tally
          </button>
        </div>
      )}
    </Section>
  );
}

/** A phone showing the home screen, made of the app's own cards and meters. */
function PhonePreview() {
  const nowMs = now.value;
  return (
    <div class="hero-visual" aria-label="Tally's home screen, with two trackers and a group" role="img">
      <div class="phone" aria-hidden="true">
        <div class="phone-screen">
          <div class="phone-status">
            <span>9:41</span>
            <span class="notch" />
            <span class="dots">
              <i />
              <i />
              <i />
            </span>
          </div>
          <div class="phone-bar">
            <img src="/icons/favicon.svg" alt="" width={22} height={22} />
            <strong>Tally</strong>
            <span class="sync-dot">Synced</span>
          </div>
          <div class="phone-list">
            <div class="tracker-card">
              <div class="top">
                <span class="name">Coffee</span>
                <span class="today">3</span>
              </div>
              <LimitMeter status={{ total: 3, limit: 3, state: "at" }} label="Past 24 hours" compact />
              <span class="sub">Last 48m ago · Room for 1 in 2h 15m</span>
            </div>
            <div class="tracker-card">
              <div class="top">
                <span class="name">Water</span>
                <span class="today">5</span>
              </div>
              <GoalMeter status={{ total: 5, goal: 8, state: "short" }} label="Past day" />
              <span class="sub">Last 20m ago</span>
            </div>
            <div class="tracker-card group-card">
              <div class="top">
                <Icon name="folder" />
                <span class="name">Gym</span>
                <Icon name="chevron" />
              </div>
              <span class="sub short">
                <Icon name="target" /> Below goal: Back
              </span>
              <span class="sub">4 trackers · Legs 1 day ago</span>
            </div>
            <div class="row">
              <span class="btn" style={{ flex: 1 }}>
                <Icon name="plus" /> New tracker
              </span>
              <span class="btn" style={{ flex: 1 }}>
                <Icon name="folder" /> New group
              </span>
            </div>
          </div>
        </div>
      </div>
      <div class="float-card float-goal" aria-hidden="true">
        <Icon name="check" />
        <span>
          <strong>Goal met</strong>
          <br />
          Stretching: 1 of 1 today
        </span>
      </div>
      <div class="float-card float-timers" aria-hidden="true">
        <Timers
          label="Coffee"
          nowMs={nowMs}
          milestones={[
            { label: "Room for 1", at: nowMs + 135 * 60_000 },
            { label: "Full reset", at: nowMs + 20 * 3_600_000 },
          ]}
        />
      </div>
    </div>
  );
}

// ---------- How it's built ----------

const STACK: { group: string; icon: string; items: { name: string; what: string }[] }[] = [
  {
    group: "Frontend",
    icon: "phone",
    items: [
      { name: "TypeScript", what: "Strict, end to end, with types shared by client and server" },
      { name: "Preact", what: "3 kB React-compatible UI library" },
      { name: "Preact Signals", what: "Fine-grained reactive state, no store boilerplate" },
      { name: "Hand-written CSS", what: "Light and dark themes from one set of variables; no UI kit" },
    ],
  },
  {
    group: "On the device",
    icon: "database",
    items: [
      { name: "IndexedDB", what: "Local source of truth for every record, via idb" },
      { name: "Web Crypto API", what: "AES-256-GCM, HKDF and PBKDF2, all native" },
      { name: "Service Worker", what: "Offline app shell and update detection" },
      { name: "Web App Manifest", what: "Installs to the home screen as a PWA" },
    ],
  },
  {
    group: "Backend",
    icon: "server",
    items: [
      { name: "Cloudflare Workers", what: "Auth, sessions and the sync API, at the edge" },
      { name: "Cloudflare D1", what: "SQLite database of opaque, encrypted records" },
      { name: "Workers Static Assets", what: "Serves the app from the same Worker" },
    ],
  },
  {
    group: "Tooling and delivery",
    icon: "rocket",
    items: [
      { name: "Vite", what: "Dev server and production build, with the Cloudflare plugin" },
      { name: "Vitest", what: "Unit tests for crypto, backups and the stats engine" },
      { name: "GitHub Actions", what: "Typecheck, test, build, migrate and deploy on every push" },
      { name: "Wrangler", what: "D1 migrations and deploys" },
    ],
  },
];

export function TechPage() {
  useTitle("How Tally is built");
  return (
    <div class="site">
      <SiteHeader />
      <main>
        <section class="hero tech-hero">
          <div class="site-wrap">
            <p class="pill">
              <Icon name="code" /> How it's built
            </p>
            <h1>
              A local-first, end-to-end encrypted
              <br />
              <span class="accent-text">web app on the edge.</span>
            </h1>
            <p class="hero-lede">
              Tally is a TypeScript PWA with a Preact front end and a Cloudflare Workers back end. Your data lives on your device first,
              is encrypted before it's uploaded, and syncs through a server that can't read it. The whole thing runs on Cloudflare's free
              tier.
            </p>
            <div class="cta-row">
              <a class="btn primary lg" href={SOURCE} target="_blank" rel="noopener">
                <GitHubMark /> View the source
              </a>
              <PageLink to={signedIn() ? "/" : "/about"} class="btn lg">
                {signedIn() ? "Open Tally" : "Try Tally"}
              </PageLink>
            </div>
          </div>
        </section>

        <section class="site-section tight">
          <div class="site-wrap stats-row">
            <Stat value="0" label="bytes of readable data on the server" />
            <Stat value="1 + 1" label="Worker and D1 database: the entire backend" />
            <Stat value="3" label="runtime dependencies: Preact, Signals, idb" />
            <Stat value="$0" label="a month to host, on the free tier" />
          </div>
        </section>

        <Section eyebrow="Architecture" title="Your device does the work" lede="The server is a small, dumb relay for ciphertext. Everything interesting happens in the browser.">
          <ArchitectureDiagram />
        </Section>

        <Section eyebrow="The stack" title="Small, boring, and fast">
          <div class="stack-grid">
            {STACK.map((g) => (
              <div class="stack-card" key={g.group}>
                <h3>
                  <Icon name={g.icon} /> {g.group}
                </h3>
                <ul>
                  {g.items.map((item) => (
                    <li key={item.name}>
                      <strong>{item.name}</strong>
                      <span>{item.what}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Section>

        <Section eyebrow="Deep dive" title="End-to-end encryption" lede="One secret, the account key, and a key hierarchy that lets the server recognize you without being able to read anything.">
          <div class="split">
            <KeyDiagram />
            <div class="prose">
              <ul class="checks">
                <li>
                  Sign-up generates a <strong>120-bit account key</strong> on the device, shown in Crockford base32 and saved to your
                  password manager. A password manager's own suggestion works too: anything else is stretched with{" "}
                  <strong>PBKDF2-SHA256 (600k iterations)</strong> first.
                </li>
                <li>
                  <strong>HKDF</strong> splits it into two independent keys. The <em>auth key</em> signs you in; the server keeps only its
                  SHA-256 and looks accounts up by it. The <em>wrapping key</em> never leaves the device.
                </li>
                <li>
                  A random <strong>AES-256-GCM data key</strong> encrypts every record, with the record's ID bound in as authenticated
                  data so ciphertext can't be swapped between records. It's stored on the server only wrapped.
                </li>
                <li>
                  Each device keeps the data key in IndexedDB as a <strong>non-extractable CryptoKey</strong>, so you enter the account
                  key once per device.
                </li>
              </ul>
              <p class="callout">
                <Icon name="eyeOff" />
                <span>
                  <strong>What the server can see:</strong> how many records you have, their sizes, and when your devices sync. Not
                  what they say.
                </span>
              </p>
            </div>
          </div>
        </Section>

        <Section eyebrow="Deep dive" title="Local-first sync" lede="The app never waits on the network. Changes land in IndexedDB and on screen at once, then sync in the background.">
          <div class="split">
            <div class="prose">
              <ul class="checks">
                <li>
                  Every tracker, group, entry and setting is a <strong>record</strong> with a random ID. Edits mark it dirty locally; a
                  delete leaves a tombstone.
                </li>
                <li>
                  One <code>POST /api/sync</code> pushes dirty records and pulls everything changed since the device's{" "}
                  <strong>cursor</strong>, in pages of 500.
                </li>
                <li>
                  The Worker reserves a block of versions from a per-account counter and writes the batch in{" "}
                  <strong>one D1 transaction</strong>, so cursors never skip or repeat a change.
                </li>
                <li>
                  Local edits made mid-sync win and go out next round. Syncs run shortly after a change, on reconnect, when the app comes
                  back to the foreground, and every two minutes.
                </li>
              </ul>
            </div>
            <pre class="code" aria-label="The sync API's types">
              <code>
                <span class="c">{"// src/shared/api.ts"}</span>
                {"\n"}
                <span class="k">interface</span> <span class="t">SyncRequest</span> {"{\n  cursor: "}
                <span class="t">number</span>
                {";\n  changes: "}
                <span class="t">RecordChange</span>
                {"[];\n}\n\n"}
                <span class="k">interface</span> <span class="t">RecordChange</span> {"{\n  id: "}
                <span class="t">string</span>
                {";\n  "}
                <span class="c">{"// base64(iv ‖ AES-GCM ciphertext),"}</span>
                {"\n  "}
                <span class="c">{"// or null for a deletion"}</span>
                {"\n  data: "}
                <span class="t">string</span> | <span class="k">null</span>
                {";\n}\n\n"}
                <span class="k">interface</span> <span class="t">SyncResponse</span> {"{\n  cursor: "}
                <span class="t">number</span>
                {";\n  changes: "}
                <span class="t">RecordChange</span>
                {"[];\n  more: "}
                <span class="t">boolean</span>
                {";\n}"}
              </code>
            </pre>
          </div>
        </Section>

        <Section eyebrow="Details" title="The parts that were fun to get right">
          <div class="feature-grid">
            <Feature icon="clock" title="Rolling-window math">
              Limits and goals are rolling windows ending now, not calendar days. Entries spread over a period count pro rata, so
              countdowns solve for the exact moment there's room again. Charts are drawn against the limits that applied at the time.
            </Feature>
            <Feature icon="key" title="Passwordless accounts">
              The sign-up form is a real <code>new-password</code> field, so password managers save the key, or swap in their own.
              Sessions are random 256-bit tokens in a <code>__Host-</code> HttpOnly cookie, stored hashed, with a sliding one-year
              expiry.
            </Feature>
            <Feature icon="sync" title="Updates that just happen">
              The service worker caches the shell and hashed assets, serving the network first with a 4-second fallback. An installed
              app checks for a new deploy when it comes back to the foreground, and reloads into it.
            </Feature>
            <Feature icon="tap" title="Haptics on iPhone">
              iOS has no vibration API, but Safari ticks when a switch is toggled. Buttons that should buzz carry a see-through label
              for a hidden <code>&lt;input switch&gt;</code>, so the tap itself toggles it.
            </Feature>
            <Feature icon="shield" title="Locked-down by default">
              A strict Content Security Policy allows only Tally's own origin, with no third-party scripts, fonts or analytics. The
              Worker rejects cross-origin writes, and validates every ID and payload size.
            </Feature>
            <Feature icon="test" title="Tested where it counts">
              Vitest covers the crypto (key derivation, wrapping, record encryption), the backup format, and the stats engine behind
              every meter, countdown and chart. CI runs the typecheck and tests before every deploy.
            </Feature>
          </div>
        </Section>

        <Section eyebrow="Delivery" title="From push to production">
          <ol class="pipeline">
            {[
              ["Push to main", "GitHub Actions picks it up"],
              ["Typecheck", "Client and Worker, separately"],
              ["Test", "Vitest unit tests"],
              ["Build", "Vite bundles the client"],
              ["Migrate", "D1 schema migrations"],
              ["Deploy", "Wrangler ships the Worker and assets"],
            ].map(([step, what]) => (
              <li key={step}>
                <strong>{step}</strong>
                <span>{what}</span>
              </li>
            ))}
          </ol>
          <pre class="code layout">
            <code>
              {`src/
  client/     Preact PWA
    crypto.ts   Account keys, key wrapping, record encryption
    store.ts    IndexedDB storage, sync engine, sign-in flow
    stats.ts    Rolling windows, limits, goals, chart buckets
  worker/     Cloudflare Worker: accounts, sessions, sync API
  shared/     Types shared by the Worker and the client
public/       Manifest, icons, service worker, security headers
migrations/   D1 schema
test/         Vitest unit tests`}
            </code>
          </pre>
        </Section>

        <section class="site-section final-cta">
          <div class="site-wrap final-cta-box">
            <img src="/icons/icon-192.png" alt="" width={64} height={64} />
            <h2>See it for yourself</h2>
            <p class="section-lede">Try the app, or read the code. It's all on GitHub.</p>
            <div class="cta-row center">
              <PageLink to={signedIn() ? "/" : "/about"} class="btn primary lg">
                {signedIn() ? "Open Tally" : "Try Tally"} <Icon name="arrow" />
              </PageLink>
              <a class="btn lg" href={SOURCE} target="_blank" rel="noopener">
                <GitHubMark /> GitHub
              </a>
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div class="stat">
      <span class="stat-value">{value}</span>
      <span class="stat-label">{label}</span>
    </div>
  );
}

function ArchitectureDiagram() {
  return (
    <div class="arch" role="img" aria-label="Your device runs the UI, local store, sync engine and encryption. It sends only ciphertext over HTTPS to a Cloudflare Worker, which stores it in D1.">
      <div class="arch-col device" aria-hidden="true">
        <p class="arch-label">
          <Icon name="phone" /> Your device
        </p>
        <div class="arch-box">
          <strong>Preact UI</strong>
          <span>Screens, meters, charts</span>
        </div>
        <div class="arch-box">
          <strong>Local store</strong>
          <span>IndexedDB, the source of truth</span>
        </div>
        <div class="arch-box">
          <strong>Sync engine</strong>
          <span>Pushes and pulls changes</span>
        </div>
        <div class="arch-box crypto">
          <strong>
            <Icon name="lock" /> Web Crypto
          </strong>
          <span>Encrypts on the way out, decrypts on the way in</span>
        </div>
      </div>
      <div class="arch-link" aria-hidden="true">
        <span class="arch-wire" />
        <span class="arch-tag">HTTPS · ciphertext only</span>
        <span class="arch-wire" />
      </div>
      <div class="arch-col edge" aria-hidden="true">
        <p class="arch-label">
          <Icon name="bolt" /> Cloudflare
        </p>
        <div class="arch-box">
          <strong>Worker</strong>
          <span>
            <code>/auth/*</code> sign-up, sign-in, sessions
          </span>
          <span>
            <code>/api/sync</code> versioned record sync
          </span>
        </div>
        <div class="arch-box">
          <strong>Static assets</strong>
          <span>The app, from the same Worker</span>
        </div>
        <div class="arch-box db">
          <strong>
            <Icon name="database" /> D1 (SQLite)
          </strong>
          <span>
            <code>users</code> auth hash, wrapped key
          </span>
          <span>
            <code>sessions</code> token hashes
          </span>
          <span>
            <code>records</code> id, version, ciphertext
          </span>
        </div>
      </div>
    </div>
  );
}

function KeyDiagram() {
  return (
    <div class="keys" role="img" aria-label="The account key goes through HKDF to make an auth key, which the server stores only as a hash, and a wrapping key, which encrypts the data key. The data key encrypts every record.">
      <div class="key-node root" aria-hidden="true">
        <Icon name="key" />
        <div>
          <strong>Account key</strong>
          <span>In your password manager. Never sent.</span>
        </div>
      </div>
      <div class="key-step" aria-hidden="true">
        HKDF
      </div>
      <div class="key-pair" aria-hidden="true">
        <div class="key-node">
          <strong>Auth key</strong>
          <span>Sent at sign-in</span>
          <span class="key-out server">Server keeps SHA-256</span>
        </div>
        <div class="key-node">
          <strong>Wrapping key</strong>
          <span>Stays on the device</span>
          <span class="key-out">Wraps the data key</span>
        </div>
      </div>
      <div class="key-step" aria-hidden="true">
        unwraps
      </div>
      <div class="key-node data" aria-hidden="true">
        <Icon name="lock" />
        <div>
          <strong>Data key · AES-256-GCM</strong>
          <span>Encrypts every record, with its ID as associated data</span>
        </div>
      </div>
    </div>
  );
}
