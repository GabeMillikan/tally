import { useState } from "preact/hooks";
import type { Rolling, WindowUnit } from "./model";
import { deleteTracker, eventsFor, groups, moveTracker, trackers, updateTracker } from "./store";
import { formatAmount, parseNumber, toDateInput, windowMs } from "./stats";
import { TopBar, goBack, goBackTwice, showToast, useLastSeen } from "./ui";

type Kind = "limit" | "goal";

/** Form state for a limit or goal; numbers are kept as strings while editing. */
interface RollingForm {
  enabled: boolean;
  since?: string;
  value: string;
  window: string;
  unit: WindowUnit;
}

/** What a new one starts as: a limit of 10 a day, or a goal of 1 a day. */
const DEFAULTS: Record<Kind, { value: string; window: string; unit: WindowUnit }> = {
  limit: { value: "10", window: "1", unit: "day" },
  goal: { value: "1", window: "1", unit: "day" },
};

function toForm(rolling: Rolling | undefined, kind: Kind): RollingForm {
  if (!rolling) return { enabled: false, ...DEFAULTS[kind] };
  return { enabled: true, since: rolling.since, value: String(rolling.value), window: String(rolling.window), unit: rolling.unit };
}

/** Returns the limit or goal, null if it's turned off, or an error message. */
function fromForm(form: RollingForm, kind: Kind): Rolling | null | string {
  if (!form.enabled) return null;
  const value = parseNumber(form.value);
  const window = Number(form.window);
  if (kind === "limit" && (!Number.isFinite(value) || value < 0)) return "Enter a maximum of 0 or more.";
  if (kind === "goal" && (!Number.isFinite(value) || value <= 0)) return "Enter a goal of more than 0.";
  if (!Number.isInteger(window) || window < 1) return `Enter a whole number of ${form.unit}s for the ${kind}, 1 or more.`;
  return { value, window, unit: form.unit, since: form.since ?? toDateInput(new Date()) };
}

/**
 * Why a goal can't be met without going over the limit, or null if it can. That's when the goal asks
 * for more than the limit allows, within a window no longer than the limit's (so inside it).
 */
function conflict(limit: Rolling | null, goal: Rolling | null): string | null {
  if (!limit || !goal || windowMs(goal) > windowMs(limit) || goal.value <= limit.value) return null;
  return `A goal of ${formatAmount(goal.value)} can't be met without going over the limit of ${formatAmount(limit.value)}.`;
}

export function TrackerSettings({ id }: { id: string }) {
  const tracker = useLastSeen(trackers.value.find((t) => t.id === id));
  const [name, setName] = useState(tracker?.name ?? "");
  const groupList = groups.value;
  // "" is no group. A group that no longer exists counts as none, as on the home screen.
  const [groupId, setGroupId] = useState(() => (groupList.some((g) => g.id === tracker?.groupId) ? tracker!.groupId! : ""));
  const [limitForm, setLimitForm] = useState(() => toForm(tracker?.limit, "limit"));
  const [goalForm, setGoalForm] = useState(() => toForm(tracker?.goal, "goal"));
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
    const limit = fromForm(limitForm, "limit");
    if (typeof limit === "string") return setError(limit);
    const goal = fromForm(goalForm, "goal");
    if (typeof goal === "string") return setError(goal);
    const clash = conflict(limit, goal);
    if (clash) return setError(clash);
    await updateTracker(id, { name: name.trim(), limit: limit ?? undefined, goal: goal ?? undefined });
    await moveTracker(id, groupId || undefined);
    showToast("Saved");
    goBack(`/t/${id}`);
  }

  async function remove() {
    if (!confirmDelete) return setConfirmDelete(true);
    await deleteTracker(id);
    showToast(`Deleted ${tracker!.name}`);
    goBackTwice();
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

        {groupList.length > 0 && (
          <label class="field">
            Group
            <select class="input" value={groupId} onChange={(e) => setGroupId(e.currentTarget.value)}>
              <option value="">None (on the home screen)</option>
              {groupList.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </label>
        )}

        <RollingEditor kind="limit" form={limitForm} onChange={setLimitForm} />
        <RollingEditor kind="goal" form={goalForm} onChange={setGoalForm} />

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

/** The limit's or goal's switch, and its amount and window when it's on. */
function RollingEditor({ kind, form, onChange }: { kind: Kind; form: RollingForm; onChange: (form: RollingForm) => void }) {
  const set = (patch: Partial<RollingForm>) => onChange({ ...form, ...patch });
  const parsed = fromForm(form, kind);
  const windowId = `${kind}-window`;

  return (
    <section class="card limit-editor">
      <label class="toggle-row">
        <strong>{kind === "limit" ? "Limit" : "Goal"}</strong>
        <input type="checkbox" class="switch" checked={form.enabled} onChange={(e) => set({ enabled: e.currentTarget.checked })} />
      </label>
      {form.enabled && (
        <>
          <label class="field">
            {kind === "limit" ? "Maximum" : "At least"}
            <input class="input" inputMode="decimal" value={form.value} onInput={(e) => set({ value: e.currentTarget.value })} />
          </label>
          <div class="field">
            <label for={windowId}>Within the last</label>
            <div class="row">
              <input id={windowId} class="input" inputMode="numeric" value={form.window} onInput={(e) => set({ window: e.currentTarget.value })} />
              <select class="input" aria-label="Unit" value={form.unit} onChange={(e) => set({ unit: e.currentTarget.value as WindowUnit })}>
                <option value="hour">hours</option>
                <option value="day">days</option>
              </select>
            </div>
          </div>
          {parsed && typeof parsed === "object" && (
            <p class="hint">
              {kind === "limit" ? (
                <>
                  Up to <strong>{formatAmount(parsed.value)}</strong> in any {spanLabel(parsed)}, counted back from right now rather than from midnight.
                </>
              ) : (
                <>
                  At least <strong>{formatAmount(parsed.value)}</strong> in the last {spanLabel(parsed)}, counted back from right now rather than from
                  midnight. You'll see when it's due again.
                </>
              )}
            </p>
          )}
        </>
      )}
    </section>
  );
}

/** "day", "24 hours". */
function spanLabel(rolling: Rolling): string {
  return rolling.window === 1 ? rolling.unit : `${rolling.window} ${rolling.unit}s`;
}
