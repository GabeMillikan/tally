// Small shared UI pieces: routing, toasts, icons, formatting.

import { signal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import type { LimitStatus } from "./stats";
import { formatAmount } from "./stats";

// ---------- Routing (hash based, so the static asset server needs no route config) ----------

function parseHash(): string[] {
  return location.hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
}

export const route = signal(parseHash());
addEventListener("hashchange", () => (route.value = parseHash()));

export function navigate(path: string, replace = false): void {
  if (replace) history.replaceState(history.state, "", `#${path}`);
  else history.pushState({ inApp: true }, "", `#${path}`);
  route.value = parseHash();
}

/** Goes back if this history entry was pushed by the app, otherwise replaces it with `fallback`. */
export function goBack(fallback = "/"): void {
  if (history.state?.inApp) history.back();
  else navigate(fallback, true);
}

// ---------- Clock ----------

export const now = signal(Date.now());
setInterval(() => (now.value = Date.now()), 30_000);
document.addEventListener("visibilitychange", () => (now.value = Date.now()));

// ---------- Toast ----------

interface Toast {
  id: number;
  message: string;
  tone: "default" | "danger";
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

export function ToastView() {
  const t = toast.value;
  if (!t) return null;
  return (
    <div class={`toast ${t.tone}`} role="status" aria-live="polite">
      <span class="msg" onClick={() => (toast.value = null)}>
        {t.tone === "danger" && <Icon name="alert" />}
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

export function TopBar(props: { title: string; back?: () => void; children?: ComponentChildren }) {
  return (
    <header class="bar">
      {props.back && (
        <button class="icon-btn" onClick={props.back} aria-label="Back">
          <Icon name="back" />
        </button>
      )}
      <h1>{props.title}</h1>
      {props.children}
    </header>
  );
}

const PERIOD_LABEL = { day: "Today", week: "This week" } as const;
const PERIOD_NOUN = { day: "daily", week: "weekly" } as const;

export function periodNoun(period: LimitStatus["period"]): string {
  return PERIOD_NOUN[period];
}

export function LimitMeter({ status, compact }: { status: LimitStatus; compact?: boolean }) {
  const { total, limit, state, period } = status;
  const fraction = limit > 0 ? Math.min(total / limit, 1) : total > 0 ? 1 : 0;
  return (
    <div class={`meter ${state}`}>
      <div class="labels">
        <span>
          {PERIOD_LABEL[period]} <strong>{formatAmount(total)}</strong> / {formatAmount(limit)}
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
        aria-label={`${PERIOD_LABEL[period]}: ${formatAmount(total)} of ${formatAmount(limit)}`}
      >
        <div class="fill" style={{ width: `${fraction * 100}%` }} />
      </div>
    </div>
  );
}

// ---------- Formatting ----------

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
  gear: "M12 15.5a3.5 3.5 0 100-7 3.5 3.5 0 000 7z M19.4 13.5l1.6 1.2-2 3.4-1.9-.7a7.6 7.6 0 01-2 1.2L14.8 21h-4l-.3-2.1a7.6 7.6 0 01-2-1.2l-1.9.7-2-3.4 1.6-1.2a7.7 7.7 0 010-3l-1.6-1.2 2-3.4 1.9.7a7.6 7.6 0 012-1.2L10.8 3h4l.3 2.1a7.6 7.6 0 012 1.2l1.9-.7 2 3.4-1.6 1.2a7.7 7.7 0 010 3z",
  plus: "M12 5v14 M5 12h14",
  trash: "M4 7h16 M10 11v6 M14 11v6 M6 7l1 13h10l1-13 M9 7V4h6v3",
  backspace: "M21 5H8l-6 7 6 7h13z M12 9l6 6 M18 9l-6 6",
  alert: "M12 3l10 18H2z M12 10v5 M12 18v.01",
  lock: "M6 11h12v10H6z M8 11V7a4 4 0 018 0v4",
  shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z M9 12l2 2 4-4",
  edit: "M4 20h4L19 9l-4-4L4 16z M14 6l4 4",
};

export function Icon({ name }: { name: keyof typeof ICONS | string }) {
  return (
    <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}
