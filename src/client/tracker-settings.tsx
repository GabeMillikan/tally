import { useState } from "preact/hooks";
import type { Limit, Period, Tracker } from "./model";
import { deleteTracker, eventsFor, trackers, updateTracker } from "./store";
import { effectiveLimit, formatAmount, nextTaperStep, startOf, taperEndDate, toDateInput } from "./stats";
import { TopBar, formatDate, goBack, navigate, now, showToast } from "./ui";

/** Form state for one limit; numbers are kept as strings while editing. */
interface LimitForm {
  enabled: boolean;
  since?: string;
  value: string;
  tapering: boolean;
  step: string;
  everyDays: string;
  floor: string;
  startDate: string;
}

function toForm(limit: Limit | undefined, period: Period): LimitForm {
  return {
    enabled: !!limit,
    since: limit?.since,
    value: limit ? String(limit.value) : period === "day" ? "10" : "50",
    tapering: !!limit?.taper,
    step: String(limit?.taper?.step ?? 1),
    everyDays: String(limit?.taper?.everyDays ?? (period === "day" ? 3 : 7)),
    floor: String(limit?.taper?.floor ?? 0),
    startDate: limit?.taper?.startDate ?? toDateInput(new Date()),
  };
}

/** Returns the limit, null if disabled, or an error message. */
function fromForm(form: LimitForm): Limit | null | string {
  if (!form.enabled) return null;
  const value = Number(form.value);
  if (form.value.trim() === "" || !(value >= 0)) return "Enter a limit of 0 or more.";
  const since = form.since ?? toDateInput(new Date());
  if (!form.tapering) return { value, since };
  const step = Number(form.step);
  const everyDays = Number(form.everyDays);
  const floor = Number(form.floor);
  if (!(step > 0)) return "The amount to reduce by must be more than 0.";
  if (!Number.isInteger(everyDays) || everyDays < 1) return "Reduce every 1 or more whole days.";
  if (form.floor.trim() === "" || !(floor >= 0) || floor > value) return "The lowest limit must be between 0 and the starting limit.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.startDate)) return "Choose a start date.";
  return { value, since, taper: { step, everyDays, floor, startDate: form.startDate } };
}

export function TrackerSettings({ id }: { id: string }) {
  const tracker = trackers.value.find((t) => t.id === id);
  const [name, setName] = useState(tracker?.name ?? "");
  const [forms, setForms] = useState<Record<Period, LimitForm>>({
    day: toForm(tracker?.limits.day, "day"),
    week: toForm(tracker?.limits.week, "week"),
  });
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (!tracker) {
    return (
      <div class="screen">
        <TopBar title="Not found" back={() => goBack()} />
      </div>
    );
  }

  async function save(e: Event) {
    e.preventDefault();
    if (!name.trim()) return setError("Give the tracker a name.");
    const limits: Tracker["limits"] = {};
    for (const period of ["day", "week"] as const) {
      const result = fromForm(forms[period]);
      if (typeof result === "string") return setError(`${period === "day" ? "Daily" : "Weekly"} limit: ${result}`);
      if (result) limits[period] = result;
    }
    await updateTracker(id, { name: name.trim(), limits });
    showToast("Saved");
    goBack(`/t/${id}`);
  }

  async function remove() {
    if (!confirmDelete) return setConfirmDelete(true);
    await deleteTracker(id);
    showToast(`Deleted ${tracker!.name}`);
    navigate("/", true);
  }

  const count = eventsFor(id).length;

  return (
    <div class="screen">
      <TopBar title="Edit tracker" back={() => goBack(`/t/${id}`)} />
      <form class="content" onSubmit={save}>
        <label class="field">
          Name
          <input class="input" value={name} onInput={(e) => setName(e.currentTarget.value)} maxLength={60} />
        </label>

        {(["day", "week"] as const).map((period) => (
          <LimitEditor key={period} period={period} form={forms[period]} onChange={(f) => setForms({ ...forms, [period]: f })} />
        ))}

        {error && <p class="error">{error}</p>}
        <button type="submit" class="btn primary block">
          Save
        </button>

        <div class="settings-group" style={{ marginTop: "24px" }}>
          <button type="button" class="btn danger block" onClick={remove}>
            {confirmDelete ? `Tap again to delete ${count} ${count === 1 ? "entry" : "entries"} permanently` : "Delete tracker"}
          </button>
        </div>
      </form>
    </div>
  );
}

function LimitEditor({ period, form, onChange }: { period: Period; form: LimitForm; onChange: (form: LimitForm) => void }) {
  const set = (patch: Partial<LimitForm>) => onChange({ ...form, ...patch });
  const title = period === "day" ? "Daily limit" : "Weekly limit";
  const parsed = fromForm(form);
  const each = period === "day" ? "day" : "week";

  return (
    <section class="card limit-editor">
      <label class="toggle-row">
        <strong>{title}</strong>
        <input type="checkbox" class="switch" checked={form.enabled} onChange={(e) => set({ enabled: e.currentTarget.checked })} />
      </label>
      {form.enabled && (
        <>
          <label class="field">
            {form.tapering ? "Starting limit" : `Most per ${each}`}
            <input class="input" inputMode="decimal" value={form.value} onInput={(e) => set({ value: e.currentTarget.value })} />
          </label>
          <label class="toggle-row">
            <span>
              Lower it over time
              <br />
              <span class="muted small">Gradually cut back toward a goal</span>
            </span>
            <input type="checkbox" class="switch" checked={form.tapering} onChange={(e) => set({ tapering: e.currentTarget.checked })} />
          </label>
          {form.tapering && (
            <div class="grid">
              <label class="field">
                Reduce by
                <input class="input" inputMode="decimal" value={form.step} onInput={(e) => set({ step: e.currentTarget.value })} />
              </label>
              <label class="field">
                Every (days)
                <input class="input" inputMode="numeric" value={form.everyDays} onInput={(e) => set({ everyDays: e.currentTarget.value })} />
              </label>
              <label class="field">
                Down to
                <input class="input" inputMode="decimal" value={form.floor} onInput={(e) => set({ floor: e.currentTarget.value })} />
              </label>
              <label class="field">
                Starting
                <input class="input" type="date" value={form.startDate} onInput={(e) => set({ startDate: e.currentTarget.value })} />
              </label>
            </div>
          )}
          {parsed && typeof parsed === "object" && parsed.taper && <TaperSummary limit={parsed} period={period} />}
        </>
      )}
    </section>
  );
}

function TaperSummary({ limit, period }: { limit: Limit; period: Period }) {
  const current = effectiveLimit(limit, startOf(period, now.value));
  const next = nextTaperStep(limit, now.value);
  const end = taperEndDate(limit);
  const fmt = (d: Date) => formatDate(d, { weekday: "short", month: "short", day: "numeric" });
  const nextValue = next ? effectiveLimit(limit, next) : null;
  return (
    <p class="hint">
      {period === "day" ? "Today's" : "This week's"} limit: <strong>{formatAmount(current)}</strong>.
      {next && nextValue !== null && period === "day" && ` Drops to ${formatAmount(nextValue)} on ${fmt(next)}.`}
      {end && ` Reaches ${formatAmount(limit.taper!.floor)} on ${fmt(end)}.`}
    </p>
  );
}
