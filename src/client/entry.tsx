import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import { isSpan, type Tracker, type UsageEvent } from "./model";
import { deleteEvent, eventsFor, logEvent, restoreEvent, trackers, updateEvent, type WithId } from "./store";
import { amountInWindow, formatAmount, fromDateTimeInput, limitStatus, parseNumber, roundAmount, toDateTimeInput, type LimitStatus } from "./stats";
import { Icon, TopBar, announceEntry, entryHaptic, formatDuration, formatEntryTime, formatTime, goBack, now, showToast, useLastSeen } from "./ui";

type Mode = "time" | "period";

/** What the form starts with: an amount, and when (at `end`, or from `start` to `end`). */
interface Initial {
  amount: number;
  mode: Mode;
  start: number;
  end: number;
}

/** What the form saves: an amount at `ts`, or with a `start`, spread over the period up to `ts`. */
interface Values {
  amount: number;
  ts: number;
  start?: number;
}

/** A time field: what the input shows, and the exact time it stands for. */
interface Moment {
  text: string;
  ms: number;
}

const HOUR_MS = 3_600_000;
/** Quick picks for a period's length, in hours, ending at its "To" time. */
const LENGTHS = [1, 2, 3, 4, 5, 6, 8, 12, 24];
/** How far in the future a new time may be, for a clock that's a little behind another device's. */
const FUTURE_SLACK_MS = 60_000;

/** Logs an amount at an earlier time, or spread over a period (e.g. 3 over the last 5 hours). */
export function NewEntry({ trackerId, amount }: { trackerId: string; amount?: string }) {
  const tracker = trackers.value.find((t) => t.id === trackerId);
  const [initial] = useState<Initial>(() => {
    const end = Math.floor(Date.now() / 60_000) * 60_000; // To the minute, as the inputs show it.
    const typed = parseNumber(amount ?? "");
    return { amount: typed > 0 ? roundAmount(typed) : 1, mode: "period", start: end - HOUR_MS, end };
  });
  const back = () => goBack(`/t/${trackerId}`);
  if (!tracker) return <NotFound back={back} what="tracker" />;
  const events = eventsFor(trackerId);

  async function save(values: Values) {
    const nowMs = Date.now();
    now.value = nowMs; // So the meter and charts count it right away.
    const crossed = crossesLimit(tracker!, eventsFor(trackerId), values, nowMs);
    entryHaptic(crossed);
    const id = await logEvent(trackerId, values.amount, values.ts, values.start);
    const when = values.start === undefined ? `at ${formatTime(values.ts)}` : `over ${formatDuration(values.ts - values.start)}`;
    announceEntry(`Logged ${formatAmount(values.amount)} ${when}`, crossed, tracker!.limit, () => void deleteEvent(id));
    back();
  }

  return (
    <div class="screen">
      <TopBar title="Custom log" back={back} />
      <EntryForm tracker={tracker} initial={initial} since={events[events.length - 1]?.ts} submitLabel={(a) => `Log ${a}`} onSave={save} />
    </div>
  );
}

/** Edits one entry: its amount, and when (at a moment, or spread over a period). */
export function EntryEditor({ trackerId, id }: { trackerId: string; id: string }) {
  const event = useLastSeen(eventsFor(trackerId).find((e) => e.id === id));
  const tracker = useLastSeen(trackers.value.find((t) => t.id === trackerId));
  // Fields left untouched aren't saved: the time inputs only have minute precision, and the entry
  // may have been changed on another device since this screen opened.
  const [initial] = useState<Initial | null>(() =>
    event
      ? isSpan(event)
        ? { amount: event.amount, mode: "period", start: event.start, end: event.ts }
        : { amount: event.amount, mode: "time", start: event.ts - HOUR_MS, end: event.ts }
      : null,
  );
  const back = () => goBack(`/t/${trackerId}/history`);
  if (!event || !tracker || !initial) return <NotFound back={back} what="entry" />;

  async function save(values: Values) {
    const before = initial!;
    const patch: { ts?: number; amount?: number; start?: number | null } = {};
    if (values.amount !== before.amount) patch.amount = values.amount;
    if (values.ts !== before.end) patch.ts = values.ts;
    if (values.start !== (before.mode === "period" ? before.start : undefined)) patch.start = values.start ?? null;
    if (Object.keys(patch).length) {
      const nowMs = Date.now();
      now.value = nowMs;
      const crossed = crossesLimit(tracker!, eventsFor(trackerId), values, nowMs, id);
      entryHaptic(crossed);
      const previous = await updateEvent(id, patch);
      if (previous) announceEntry("Entry saved", crossed, tracker!.limit, () => void restoreEvent(id, previous));
    }
    back();
  }

  async function remove() {
    const removed = await deleteEvent(id);
    if (removed) {
      const when = isSpan(removed) ? `, ${formatEntryTime(removed)}` : ` at ${formatTime(removed.ts)}`;
      showToast(`Deleted ${formatAmount(removed.amount)}${when}`, { action: { label: "Undo", run: () => void restoreEvent(id, removed) } });
    }
    back();
  }

  return (
    <div class="screen">
      <TopBar title="Edit entry" back={back} />
      <EntryForm tracker={tracker} initial={initial} editing={id} submitLabel={() => "Save"} onSave={save}>
        <div class="settings-group" style={{ marginTop: "24px" }}>
          <button type="button" class="btn danger block" onClick={remove}>
            Delete entry
          </button>
        </div>
      </EntryForm>
    </div>
  );
}

function EntryForm(props: {
  tracker: WithId<Tracker>;
  initial: Initial;
  /** The entry being edited, which the new values replace when checking the limit. */
  editing?: string;
  /** When the latest entry ended, for a period "Since last". */
  since?: number;
  submitLabel: (amount: string) => string;
  onSave: (values: Values) => Promise<void>;
  children?: ComponentChildren;
}) {
  const { tracker, initial, since } = props;
  const [initialAmount] = useState(() => String(initial.amount));
  const [initialStart] = useState(() => moment(initial.start));
  const [initialEnd] = useState(() => moment(initial.end));
  const [amountText, setAmountText] = useState(initialAmount);
  const [mode, setMode] = useState(initial.mode);
  const [start, setStart] = useState(initialStart);
  const [end, setEnd] = useState(initialEnd);
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(false);

  // As typed, unless it's back to how it started: then exactly what it started as.
  const typed = (text: string, original: Moment): Moment => (text === original.text ? original : { text, ms: fromDateTimeInput(text)?.getTime() ?? NaN });
  const amount = amountText === initialAmount ? initial.amount : roundAmount(parseNumber(amountText));
  const amountOk = Number.isFinite(amount) && amount > 0;
  const period = mode === "period";
  const length = end.ms - start.ms; // NaN if either is blank.

  function check(): Values | string {
    if (!amountOk) return "Enter an amount greater than 0.";
    if (Number.isNaN(end.ms) || (period && Number.isNaN(start.ms))) return period ? "Enter when the period started and ended." : "Enter a date and time.";
    if (end !== initialEnd && end.ms > Date.now() + FUTURE_SLACK_MS) return period ? "The period can't end in the future." : "The time can't be in the future.";
    if (period && !(length > 0)) return "The period has to start before it ends.";
    return period ? { amount, ts: end.ms, start: start.ms } : { amount, ts: end.ms };
  }

  const values = check();
  const nowMs = now.value;
  const wouldCross = typeof values === "object" && crossesLimit(tracker, eventsFor(tracker.id), values, nowMs, props.editing) !== null;

  async function submit(e: Event) {
    e.preventDefault();
    if (saving.current) return; // A double tap would log it twice.
    const result = check();
    if (typeof result === "string") return setError(result);
    saving.current = true;
    try {
      await props.onSave(result);
    } finally {
      saving.current = false;
    }
  }

  const maxTime = toDateTimeInput(new Date(nowMs));
  const sinceLast = since !== undefined && since < end.ms ? since : undefined;

  return (
    <form class="content" onSubmit={submit}>
      <label class="field">
        Amount
        <input
          class="input"
          inputMode="decimal"
          value={amountText}
          onFocus={(e) => e.currentTarget.select()}
          onInput={(e) => setAmountText(e.currentTarget.value)}
        />
      </label>

      <div class="segmented" role="group" aria-label="When">
        <button type="button" aria-pressed={!period} onClick={() => setMode("time")}>
          At a time
        </button>
        <button type="button" aria-pressed={period} onClick={() => setMode("period")}>
          Over a period
        </button>
      </div>

      {period ? (
        <>
          <div class="chips" role="group" aria-label="Length of the period, ending at its To time">
            {sinceLast !== undefined && (
              <button
                type="button"
                aria-pressed={start.ms === sinceLast}
                aria-label={`Since last entry, at ${formatTime(sinceLast)}`}
                onClick={(e) => {
                  setStart(moment(sinceLast));
                  e.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" });
                }}
              >
                Since last
              </button>
            )}
            {LENGTHS.map((hours) => (
              <button
                key={hours}
                type="button"
                disabled={Number.isNaN(end.ms)}
                aria-pressed={start.ms !== sinceLast && Math.round(length / 60_000) === hours * 60}
                onClick={(e) => {
                  setStart(moment(end.ms - hours * HOUR_MS));
                  e.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" });
                }}
              >
                {hours}h
              </button>
            ))}
          </div>
          <label class="field">
            From
            <input class="input" type="datetime-local" value={start.text} max={maxTime} onInput={(e) => setStart(typed(e.currentTarget.value, initialStart))} />
          </label>
          <label class="field">
            To
            <input class="input" type="datetime-local" value={end.text} max={maxTime} onInput={(e) => setEnd(typed(e.currentTarget.value, initialEnd))} />
          </label>
          {length > 0 && <p class="muted small">{spreadLabel(amountOk ? amount : null, length)}</p>}
        </>
      ) : (
        <label class="field">
          Time
          <input class="input" type="datetime-local" value={end.text} max={maxTime} onInput={(e) => setEnd(typed(e.currentTarget.value, initialEnd))} />
        </label>
      )}

      {wouldCross && (
        <div class="preview" role="status">
          <Icon name="alert" />
          This would put you over your limit
        </div>
      )}
      {error && <p class="error">{error}</p>}
      <button type="submit" class={`btn primary block ${wouldCross ? "over" : ""}`}>
        {props.submitLabel(amountOk ? formatAmount(amount) : "").trim()}
      </button>
      {props.children}
    </form>
  );
}

function moment(ms: number): Moment {
  return { text: toDateTimeInput(new Date(ms)), ms };
}

/** "Spread evenly over 5h: about 0.600 an hour." */
function spreadLabel(amount: number | null, length: number): string {
  const over = `Spread evenly over ${formatDuration(length)}`;
  if (amount === null) return `${over}.`;
  const perDay = length >= 48 * HOUR_MS;
  const rate = (amount / length) * (perDay ? 24 * HOUR_MS : HOUR_MS);
  return formatAmount(rate) === formatAmount(0) ? `${over}.` : `${over}: about ${formatAmount(rate)} ${perDay ? "a day" : "an hour"}.`;
}

/**
 * The limit's status, if saving `values` (in place of the entry `replacing`, when editing) is what
 * puts the tracker over its limit. Null if it doesn't, or it already was.
 */
function crossesLimit(tracker: Tracker, events: WithId<UsageEvent>[], values: Values, nowMs: number, replacing?: string): LimitStatus | null {
  if (!tracker.limit) return null;
  const others = replacing ? events.filter((e) => e.id !== replacing) : events;
  const entry: UsageEvent = { type: "event", trackerId: "", ...values };
  const before = limitStatus(events, tracker.limit, nowMs);
  const after = limitStatus(others, tracker.limit, nowMs, amountInWindow(entry, tracker.limit, nowMs));
  return after?.state === "over" && before?.state !== "over" ? after : null;
}

function NotFound({ back, what }: { back: () => void; what: "tracker" | "entry" }) {
  return (
    <div class="screen">
      <TopBar title="Not found" back={back} />
      <main class="content">
        <p class="muted">This {what} doesn't exist. It may have been deleted on another device.</p>
      </main>
    </div>
  );
}
