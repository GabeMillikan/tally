// Small shared UI pieces: routing, toasts, icons, formatting.

import { signal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { isSpan, type Rolling, type Tracker, type UsageEvent } from "./model";
import type { Crossings, GoalStatus, LimitStatus, Milestone } from "./stats";
import { costOf, daysBetween, formatAmount, startOf } from "./stats";

// ---------- Routing ----------
// The app's screens are in the hash (#/t/<id>), so the static asset server needs no route config.
// The pages about Tally have real paths, so they can be linked to: see PAGES.

function parseHash(): string[] {
  return location.hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
}

/** Pages with their own address: what Tally is (also the signed-out home page), and how it's built. */
export const PAGES = ["/about", "/tech"] as const;
export type Page = "/" | (typeof PAGES)[number];

/** The page at this address; "/" (the app, or the welcome page when signed out) for any other path. */
function parsePage(): Page {
  const path = location.pathname.replace(/\/+$/, "") || "/";
  return (PAGES as readonly string[]).includes(path) ? (path as Page) : "/";
}

/** Drops the screen from the URL, leaving `page` (by default, this one) with no screen open. */
function resetToHome(page: Page = parsePage()): void {
  if (location.hash || location.pathname !== page) history.replaceState(null, "", page + location.search);
}

// Opening the app lands on the home screen: on launch, and when it comes back from a while in the background.
resetToHome();

export const route = signal(parseHash());
export const page = signal(parsePage());

function readLocation(): void {
  route.value = parseHash();
  page.value = parsePage();
}
addEventListener("hashchange", readLocation);
addEventListener("popstate", readLocation);

/** Whether this is the installed app, rather than a browser tab. */
export const installed = matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

/**
 * How long the app can be in the background and still come back to the screen it was on. This also
 * covers file pickers and share sheets, which hide the page while they're open.
 */
const RESUME_WITHIN = 5 * 60_000;
let hiddenAt = 0;

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") {
    hiddenAt = Date.now();
    return;
  }
  if (Date.now() - hiddenAt < RESUME_WITHIN) return;
  // The installed app goes back to its home screen. A browser tab stays on the page it was showing,
  // which may be one someone was linked to.
  resetToHome(installed ? "/" : parsePage());
  readLocation();
  scrollTo(0, 0);
  if (import.meta.env.PROD) void reloadIfUpdated();
});

/**
 * Closes the keyboard before a screen changes. Otherwise iOS can leave the page shifted up after
 * the keyboard goes away, with the top bar partly or fully off screen.
 */
function closeKeyboard(): void {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
}

/** Opens a screen of the app, at its top. */
export function navigate(path: string, replace = false): void {
  go(path === "/" ? "/" : `/#${path}`, replace);
}

/** Opens one of the PAGES, or with "/", the app (or when signed out, the welcome page). */
export function openPage(path: Page, replace = false): void {
  go(path, replace);
}

function go(url: string, replace: boolean): void {
  closeKeyboard();
  if (replace) history.replaceState(history.state, "", url);
  else history.pushState({ inApp: true }, "", url);
  readLocation();
  scrollTo(0, 0);
}

/**
 * A link to one of the PAGES that opens it without reloading. Modified clicks (a new tab, say)
 * are left to the browser, since it's a real address.
 */
export function PageLink(props: { to: Page; class?: string; children: ComponentChildren; "aria-label"?: string }) {
  return (
    <a
      href={props.to}
      class={props.class}
      aria-label={props["aria-label"]}
      onClick={(e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        openPage(props.to);
      }}
    >
      {props.children}
    </a>
  );
}

/** Leaves this screen and the one it was opened from, e.g. a settings screen after deleting what it was for. */
export function goBackTwice(fallback = "/"): void {
  closeKeyboard();
  if (history.state?.inApp && history.length > 2) history.go(-2);
  else navigate(fallback, true);
}

/** Goes back if this history entry was pushed by the app, otherwise replaces it with `fallback`. */
export function goBack(fallback = "/"): void {
  closeKeyboard();
  if (history.state?.inApp) history.back();
  else navigate(fallback, true);
}

/** Reloads if a new version was deployed since this page loaded, since an installed app can stay open for days. */
async function reloadIfUpdated(): Promise<void> {
  if ((await checkForUpdate()) === "updating") reloadToUpdate();
}

/**
 * Asks the server whether a newer build than this page's is out. "updating" means there is one,
 * and the service worker has been told to fetch its new version too; call `reloadToUpdate` next.
 */
export async function checkForUpdate(): Promise<"updating" | "latest" | "offline"> {
  const script = document.querySelector('script[type="module"][src]')?.getAttribute("src");
  try {
    const response = await fetch("/", { cache: "no-store" });
    if (!response.ok) return "offline";
    if (script && (await response.text()).includes(script)) return "latest";
    await (await navigator.serviceWorker?.getRegistration())?.update().catch(() => {});
    return "updating";
  } catch {
    return "offline";
  }
}

const UPDATED_FROM = "tally-updated-from";

/** Reloads into the new build, which then says it was updated (see `announceUpdate`). */
export function reloadToUpdate(): void {
  sessionStorage.setItem(UPDATED_FROM, String(__BUILT_AT__));
  location.reload();
}

/** After `reloadToUpdate`, confirms which build is now running, or says the reload didn't get a newer one. */
export function announceUpdate(): void {
  const from = sessionStorage.getItem(UPDATED_FROM);
  if (from === null) return;
  sessionStorage.removeItem(UPDATED_FROM);
  if (Number(from) < __BUILT_AT__) showToast(`Updated to the version released ${formatRelease(__BUILT_AT__)}`, { tone: "good" });
  else showToast("Couldn't load the update. Close and reopen the app.", { tone: "danger", ms: 8000 });
}

/** A build time in the viewer's locale and time zone, e.g. "Dec 4, 2026, 7:17 PM". */
export function formatRelease(ms: number): string {
  return new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/**
 * `value`, or the last one seen if it's gone. A screen for something just deleted keeps showing it
 * while it closes, instead of flashing "Not found".
 */
export function useLastSeen<T>(value: T | undefined): T | undefined {
  const last = useRef(value);
  if (value !== undefined) last.current = value;
  return last.current;
}

// ---------- Clock ----------

export const now = signal(Date.now());
setInterval(() => (now.value = Date.now()), 30_000);
document.addEventListener("visibilitychange", () => (now.value = Date.now()));

/** Updates the clock right at `at`, so a countdown to it ends on time rather than at the next tick. */
export function useWakeAt(at: number | null | undefined): void {
  useEffect(() => {
    if (at == null) return;
    const delay = at - Date.now();
    if (delay > 86_400_000) return; // The regular tick gets there first; and setTimeout overflows past ~24 days.
    const timer = setTimeout(() => (now.value = Date.now()), Math.max(0, delay) + 20);
    return () => clearTimeout(timer);
  }, [at]);
}

// ---------- Haptics ----------

// iOS has no `navigator.vibrate`. Safari (17.4+) ticks when a `<input switch>` is toggled, but
// since iOS 26.5 only when a real tap toggles it: a script's `label.click()` is silent. So the
// buttons that should tick carry a `HapticTap`, a see-through label for this one shared switch,
// laid over the button so the finger lands on it. The tap still reaches the button as usual.
const SWITCH_ID = "haptic-switch";
const iosHaptics = typeof navigator.vibrate !== "function";
let tappedAt = -Infinity;

function hapticSwitch(): void {
  if (document.getElementById(SWITCH_ID)) return;
  const input = document.createElement("input");
  input.type = "checkbox";
  input.setAttribute("switch", "");
  input.id = SWITCH_ID;
  input.tabIndex = -1;
  input.setAttribute("aria-hidden", "true");
  // Rendered, not `display: none`, so Safari draws (and ticks) the switch; just never seen or hit.
  input.style.cssText = "position:fixed;top:0;left:0;opacity:0;pointer-events:none;z-index:-1;margin:0";
  document.body.append(input);
}

/**
 * Put inside a button that calls `haptic`, as its last child, to make it tick on iPhones. Renders
 * nothing where `navigator.vibrate` works. Leave it out while the button is disabled.
 */
export function HapticTap() {
  if (!iosHaptics) return null;
  hapticSwitch();
  // A label's activation toggles its switch: that's the tick. Its click then bubbles to the button.
  return <label for={SWITCH_ID} class="haptic-tap" aria-hidden="true" onClick={() => (tappedAt = performance.now())} />;
}

let iosSwitch: HTMLLabelElement | undefined;

/** One tick on iOS before 26.5, for buttons without a `HapticTap`: there a script can toggle a switch. */
function iosTick(): void {
  if (!iosSwitch) {
    iosSwitch = document.createElement("label");
    iosSwitch.setAttribute("aria-hidden", "true");
    iosSwitch.style.display = "none";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.setAttribute("switch", "");
    input.tabIndex = -1;
    iosSwitch.append(input);
    document.body.append(iosSwitch);
  }
  iosSwitch.click();
}

const PATTERNS = { tap: [5], success: [30], goal: [20, 60, 20], warning: [60, 80, 60] } as const;

/**
 * Vibrates, where the device can. Call it straight from a tap's handler, before any `await`: both
 * Android and iOS ignore it once the tap has been handled.
 */
export function haptic(kind: keyof typeof PATTERNS): void {
  const pattern = PATTERNS[kind];
  if (typeof navigator.vibrate === "function") {
    navigator.vibrate(pattern as unknown as number[]);
    return;
  }
  // This tap already ticked, through the `HapticTap` it landed on.
  if (performance.now() - tappedAt < 100) return;
  // iOS ticks are all alike, so a pattern becomes that many ticks.
  const pulses = Math.ceil(pattern.length / 2);
  for (let i = 0; i < pulses; i++) {
    if (i === 0) iosTick();
    else setTimeout(iosTick, i * 120);
  }
}

/**
 * The haptic for logging or saving an entry: a warning if it puts the tracker over its limit, or a
 * flourish if it meets its goal.
 */
export function entryHaptic({ crossed, met }: Crossings): void {
  haptic(crossed ? "warning" : met ? "goal" : "success");
}

// ---------- Toast ----------

interface Toast {
  id: number;
  message: string;
  tone: "default" | "danger" | "good";
  action?: { label: string; run: () => void };
}

export const toast = signal<Toast | null>(null);
let toastTimer: ReturnType<typeof setTimeout> | undefined;

export function showToast(message: string, options: { tone?: Toast["tone"]; action?: Toast["action"]; ms?: number } = {}): void {
  clearTimeout(toastTimer);
  const id = Date.now();
  toast.value = { id, message, tone: options.tone ?? "default", action: options.action };
  toastTimer = setTimeout(() => {
    if (toast.value?.id === id) toast.value = null;
  }, options.ms ?? 5000);
}

/**
 * Confirms that an entry was logged or saved, with undo. If that's what put the tracker over its
 * limit, warns about that instead; or if it's what met its goal, says so. Doesn't vibrate: that's
 * `entryHaptic`, which has to run before the save's `await`.
 */
export function announceEntry(message: string, { crossed, met }: Crossings, undo: () => void): void {
  const action = { label: "Undo", run: undo };
  if (crossed) {
    const { status, limit } = crossed;
    showToast(`Over your limit: ${formatAmount(status.total)} of ${formatAmount(status.limit)} in the ${windowLabel(limit).toLowerCase()}`, {
      tone: "danger",
      action,
      ms: 8000,
    });
  } else if (met) {
    const { status, goal } = met;
    showToast(`Goal met: ${formatAmount(status.total)} of ${formatAmount(status.goal)} in the ${windowLabel(goal).toLowerCase()}`, { tone: "good", action });
  } else {
    showToast(message, { action });
  }
}

export function ToastView() {
  const t = toast.value;
  if (!t) return null;
  return (
    <div class={`toast ${t.tone}`} role="status" aria-live="polite">
      <span class="msg">
        {t.tone === "danger" && <Icon name="alert" />}
        {t.tone === "good" && <Icon name="check" />}
        {t.message}
      </span>
      {t.action && (
        <button
          onClick={() => {
            t.action!.run();
            toast.value = null;
          }}
        >
          {t.action.label}
        </button>
      )}
    </div>
  );
}

// ---------- Layout ----------

/** A screen's top bar. With `brand`, the title is the app's name and logo, linking to what Tally is. */
export function TopBar(props: { title: string; back?: () => void; brand?: boolean; children?: ComponentChildren }) {
  return (
    <header class="bar">
      {props.back && (
        <button class="icon-btn" onClick={props.back} aria-label="Back">
          <Icon name="back" />
        </button>
      )}
      {props.brand ? (
        <h1 class="bar-brand">
          <PageLink to="/about" class="brand" aria-label={`${props.title}: about this app`}>
            <img src="/icons/favicon.svg" alt="" width={28} height={28} />
            {props.title}
          </PageLink>
        </h1>
      ) : (
        <h1>{props.title}</h1>
      )}
      {props.children}
    </header>
  );
}

/** "Past 24 hours", "Past day", "Past 7 days". */
export function windowLabel(rolling: Rolling): string {
  return rolling.window === 1 ? `Past ${rolling.unit}` : `Past ${formatAmount(rolling.window)} ${rolling.unit}s`;
}

/** What `amount` costs, to sit beside it: "$2.50". Nothing for a tracker without a cost. */
export function Money({ tracker, amount }: { tracker: Pick<Tracker, "cost">; amount: number }) {
  const cost = costOf(tracker, amount);
  return cost === null ? null : <span class="money">{cost}</span>;
}

/** Share of a limit used past which its meter turns amber. */
const NEAR_LIMIT = 0.75;

export function LimitMeter({ status, label, compact }: { status: LimitStatus; label: string; compact?: boolean }) {
  const { total, limit, state } = status;
  const fraction = limit > 0 ? Math.min(total / limit, 1) : total > 0 ? 1 : 0;
  // Limits are styled apart from goals (muted, hatched, warming toward red) so filling one never reads as progress.
  const near = state === "ok" && fraction >= NEAR_LIMIT;
  return (
    <div class={`meter limit ${state}${near ? " near" : ""}`}>
      <div class="labels">
        <span>
          {label} <strong>{formatAmount(total)}</strong> / {formatAmount(limit)}
        </span>
        {state === "over" ? (
          <span class="status-flag">
            <Icon name="alert" /> Over by {formatAmount(total - limit)}
          </span>
        ) : state === "at" ? (
          <span class="status-flag">At limit</span>
        ) : (
          !compact && <span>{formatAmount(limit - total)} left</span>
        )}
      </div>
      <div
        class="track"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={total}
        aria-label={`${label}: ${formatAmount(total)} of ${formatAmount(limit)}`}
      >
        <div class="fill" style={{ width: `${fraction * 100}%` }} />
      </div>
    </div>
  );
}

/** How far a goal's rolling window is from it: "1 to go" while short, "Goal met" once it's reached. */
export function GoalMeter({ status, label }: { status: GoalStatus; label: string }) {
  const { total, goal, state } = status;
  return (
    <div class={`meter goal ${state}`}>
      <div class="labels">
        <span>
          {label} <strong>{formatAmount(total)}</strong> / {formatAmount(goal)}
        </span>
        {state === "met" ? (
          <span class="status-flag">
            <Icon name="check" /> Goal met
          </span>
        ) : (
          <span>{formatAmount(goal - total)} to go</span>
        )}
      </div>
      <div
        class="track"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={goal}
        aria-valuenow={total}
        aria-label={`Goal, ${label.toLowerCase()}: ${formatAmount(total)} of ${formatAmount(goal)}`}
      >
        <div class="fill" style={{ width: `${Math.min(total / goal, 1) * 100}%` }} />
      </div>
    </div>
  );
}

/** Countdowns to each milestone, e.g. "Room for 1 / in 1h 5m / 3:40 PM". */
export function Timers({ milestones, nowMs, label }: { milestones: Milestone[]; nowMs: number; label: string }) {
  if (milestones.length === 0) return null;
  return (
    <ul class="timers" aria-label={label}>
      {milestones.map((m) => (
        <li key={m.label} class="timer">
          <span class="label">{m.label}</span>
          <span class="value">
            <small>in </small>
            {formatWait(m.at - nowMs)}
          </span>
          <span class="when">{formatWhen(m.at, nowMs)}</span>
        </li>
      ))}
    </ul>
  );
}

// ---------- Formatting ----------

/** A wait as "45m", "1h 5m" or "2d 4h", rounded up so it never says less than is left. */
export function formatWait(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 24 * 60) return minutes % 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes / 60}h`;
  const hours = Math.ceil(ms / 3_600_000);
  return hours % 24 ? `${Math.floor(hours / 24)}d ${hours % 24}h` : `${hours / 24}d`;
}

/** A length of time as "45m", "5h", "5h 15m" or "2d 4h", to the nearest minute (or hour, past a day). */
export function formatDuration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 24 * 60) return minutes % 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes / 60}h`;
  const hours = Math.round(ms / 3_600_000);
  return hours % 24 ? `${Math.floor(hours / 24)}d ${hours % 24}h` : `${hours / 24}d`;
}

/**
 * When an entry happened: "3:40 PM", or for one spread over a period, "10:15 AM – 3:15 PM". A
 * period that began on an earlier day says which: "Wed 10:00 PM – 2:00 AM", "Nov 20, 9:00 AM – 2:00 AM".
 * `dayOf` says which day a moment belongs to (by default, its calendar day).
 */
export function formatEntryTime(event: UsageEvent, dayOf: (ts: number) => Date = (ts) => startOf("day", ts)): string {
  if (!isSpan(event)) return formatTime(event.ts);
  const days = daysBetween(dayOf(event.start).getTime(), dayOf(event.ts).getTime());
  const start = new Date(event.start);
  const day = days === 0 ? "" : days < 7 ? `${formatDate(start, { weekday: "short" })} ` : `${formatDate(start, { month: "short", day: "numeric" })}, `;
  return `${day}${formatTime(event.start)} – ${formatTime(event.ts)}`;
}

/** A time later today ("3:40 PM"), within the week ("Thu 8:12 AM"), or further off ("Dec 10"). */
export function formatWhen(ts: number, nowMs: number): string {
  const days = daysBetween(nowMs, ts);
  if (days === 0) return formatTime(ts);
  if (days < 7) return `${formatDate(new Date(ts), { weekday: "short" })} ${formatTime(ts)}`;
  return formatDate(new Date(ts), { month: "short", day: "numeric" });
}

export function timeAgo(ts: number, nowMs: number): string {
  const minutes = Math.floor((nowMs - ts) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours}h ${minutes % 60}m ago` : `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "1 day ago" : `${days} days ago`;
}

export function formatDate(date: Date, options: Intl.DateTimeFormatOptions): string {
  return date.toLocaleDateString(undefined, options);
}

export function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

// ---------- Icons ----------

const ICONS: Record<string, string> = {
  back: "M15 5l-7 7 7 7",
  gear: "M12 15a3 3 0 100-6 3 3 0 000 6z M18.74 9.46 L21.27 9.93 L21.27 14.07 L18.74 14.54 L18.56 14.97 L20.02 17.09 L17.09 20.02 L14.97 18.56 L14.54 18.74 L14.07 21.27 L9.93 21.27 L9.46 18.74 L9.03 18.56 L6.91 20.02 L3.98 17.09 L5.44 14.97 L5.26 14.54 L2.73 14.07 L2.73 9.93 L5.26 9.46 L5.44 9.03 L3.98 6.91 L6.91 3.98 L9.03 5.44 L9.46 5.26 L9.93 2.73 L14.07 2.73 L14.54 5.26 L14.97 5.44 L17.09 3.98 L20.02 6.91 L18.56 9.03z",
  plus: "M12 5v14 M5 12h14",
  trash: "M4 7h16 M10 11v6 M14 11v6 M6 7l1 13h10l1-13 M9 7V4h6v3",
  backspace: "M22 5H9l-7 7 7 7h13z M13 9.5l5 5 M18 9.5l-5 5",
  alert: "M12 3l10 18H2z M12 10v5 M12 18v.01",
  lock: "M6 11h12v10H6z M8 11V7a4 4 0 018 0v4",
  shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z M9 12l2 2 4-4",
  edit: "M4 20h4L19 9l-4-4L4 16z M14 6l4 4",
  reorder: "M7 4v16 M3 8l4-4 4 4 M17 20V4 M13 16l4 4 4-4",
  folder: "M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z",
  chevron: "M9 5l7 7-7 7",
  grip: "M9 6h.01 M15 6h.01 M9 12h.01 M15 12h.01 M9 18h.01 M15 18h.01",
  clock: "M21 12a9 9 0 11-18 0 9 9 0 0118 0z M12 7v5l3 3",
  check: "M5 12.5l4.5 4.5L19 7.5",
  target: "M21 12a9 9 0 11-18 0 9 9 0 0118 0z M16 12a4 4 0 11-8 0 4 4 0 018 0z M12 12h.01",
  // For the pages about Tally.
  chart: "M3 20h18 M7 16v-4 M12 16V6 M17 16v-7",
  tap: "M21 12a9 9 0 11-18 0 9 9 0 0118 0z M12 8v8 M8 12h8",
  cloud: "M7 18h10a4 4 0 00.5-7.97A6 6 0 006.2 9.1 4.5 4.5 0 007 18z M9.5 13.5l2 2 3.5-3.5",
  key: "M7.5 16a4.5 4.5 0 100-9 4.5 4.5 0 000 9z M12 11.5h9 M18 11.5v3 M21 11.5v2.5",
  eyeOff: "M3 3l18 18 M10.6 6.1A10 10 0 0112 6c5 0 9 4.5 10 6-.5.8-1.6 2.3-3.2 3.6 M6.6 6.6C4.4 8 2.9 10.2 2 12c1 1.5 5 6 10 6 1.6 0 3-.4 4.3-1.1 M9.9 9.9a3 3 0 004.2 4.2",
  download: "M12 4v11 M7 10l5 5 5-5 M5 20h14",
  phone: "M8 2h8a2 2 0 012 2v16a2 2 0 01-2 2H8a2 2 0 01-2-2V4a2 2 0 012-2z M11 18h2",
  server: "M4 4h16v6H4z M4 14h16v6H4z M8 7h.01 M8 17h.01",
  code: "M8 6l-6 6 6 6 M16 6l6 6-6 6",
  arrow: "M5 12h14 M13 6l6 6-6 6",
  external: "M14 4h6v6 M20 4l-9 9 M18 14v6H4V6h6",
  bolt: "M13 2L4 14h7l-1 8 9-12h-7z",
  sync: "M20 11a8 8 0 00-14.9-3.9 M4 4v4h4 M4 13a8 8 0 0014.9 3.9 M20 20v-4h-4",
  database: "M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6 M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
  rocket: "M5 15c-1.5 1.5-2 5-2 5s3.5-.5 5-2 M9 15l-3-3c1-4 4.5-9 13-9 0 8.5-5 12-9 13z M15 9h.01",
  test: "M9 3h6 M10 3v6L4.5 18.5A1.7 1.7 0 006 21h12a1.7 1.7 0 001.5-2.5L14 9V3 M7 15h10",
};

export function Icon({ name }: { name: keyof typeof ICONS | string }) {
  return (
    <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}
