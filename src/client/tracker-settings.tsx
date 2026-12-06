import { useState } from "preact/hooks";
import type { Rolling, WindowUnit } from "./model";
import { deleteTracker, eventsFor, groups, moveTracker, trackers, updateTracker } from "./store";
import { formatAmount, parseNumber, toDateInput, windowMs } from "./stats";
import { Icon, TopBar, goBack, goBackTwice, showToast, useLastSeen, windowLabel } from "./ui";

type Kind = "limit" | "goal";

/** Form state for a limit or goal; numbers are kept as strings while editing. */
interface RollingForm {
  /** Tells the editors apart while some are added and removed. */
  key: number;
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

let nextKey = 0;

function toForm(rolling: Rolling): RollingForm {
  return { key: nextKey++, since: rolling.since, value: String(rolling.value), window: String(rolling.window), unit: rolling.unit };
}

function newForm(kind: Kind): RollingForm {
  return { key: nextKey++, ...DEFAULTS[kind] };
}

/** Returns the limit or goal, or an error message. */
function fromForm(form: RollingForm, kind: Kind): Rolling | string {
  const value = parseNumber(form.value);
  const window = Number(form.window);
  if (kind === "limit" && (!Number.isFinite(value) || value < 0)) return "Enter a maximum of 0 or more.";
  if (kind === "goal" && (!Number.isFinite(value) || value <= 0)) return "Enter a goal of more than 0.";
  if (!Number.isInteger(window) || window < 1) return `Enter a whole number of ${form.unit}s for the ${kind}, 1 or more.`;
  return { value, window, unit: form.unit, since: form.since ?? toDateInput(new Date()) };
}

/** Every one of the forms as a limit or goal, or the first error message. */
function fromForms(forms: RollingForm[], kind: Kind): Rolling[] | string {
  const list: Rolling[] = [];
  for (const form of forms) {
    const rolling = fromForm(form, kind);
    if (typeof rolling === "string") return forms.length > 1 ? `${capitalize(kind)} ${list.length + 1}: ${rolling}` : rolling;
    list.push(rolling);
  }
  return list;
}

/**
 * Why a goal can't be met without going over a limit, or null if every one can. That's when a goal
 * asks for more than a limit allows, within a window no longer than the limit's (so inside it).
 */
function conflict(limits: Rolling[], goals: Rolling[]): string | null {
  for (const goal of goals) {
    for (const limit of limits) {
      if (windowMs(goal) > windowMs(limit) || goal.value <= limit.value) continue;
      return `A goal of ${formatAmount(goal.value)} in the ${windowLabel(goal).toLowerCase()} can't be met without going over the limit of ${formatAmount(limit.value)} in the ${windowLabel(limit).toLowerCase()}.`;
    }
  }
  return null;
}

function capitalize(text: string): string {
  return text[0].toUpperCase() + text.slice(1);
}

export function TrackerSettings({ id }: { id: string }) {
  const tracker = useLastSeen(trackers.value.find((t) => t.id === id));
  const [name, setName] = useState(tracker?.name ?? "");
  const groupList = groups.value;
  // "" is no group. A group that no longer exists counts as none, as on the home screen.
  const [groupId, setGroupId] = useState(() => (groupList.some((g) => g.id === tracker?.groupId) ? tracker!.groupId! : ""));
  const [limitForms, setLimitForms] = useState(() => (tracker?.limits ?? []).map(toForm));
  const [goalForms, setGoalForms] = useState(() => (tracker?.goals ?? []).map(toForm));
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
    const limits = fromForms(limitForms, "limit");
    if (typeof limits === "string") return setError(limits);
    const goals = fromForms(goalForms, "goal");
    if (typeof goals === "string") return setError(goals);
    const clash = conflict(limits, goals);
    if (clash) return setError(clash);
    await updateTracker(id, { name: name.trim(), limits, goals });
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

        <RollingList kind="limit" forms={limitForms} onChange={setLimitForms} />
        <RollingList kind="goal" forms={goalForms} onChange={setGoalForms} />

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

/** A tracker's limits or goals: an editor for each, and a button to add another. All of them apply at once. */
function RollingList({ kind, forms, onChange }: { kind: Kind; forms: RollingForm[]; onChange: (forms: RollingForm[]) => void }) {
  const name = kind;
  return (
    <section class="rolling-list" aria-label={kind === "limit" ? "Limits" : "Goals"}>
      {forms.map((form, i) => (
        <RollingEditor
          key={form.key}
          kind={kind}
          title={forms.length > 1 ? `${capitalize(name)} ${i + 1}` : capitalize(name)}
          form={form}
          onChange={(next) => onChange(forms.map((f) => (f.key === form.key ? next : f)))}
          onRemove={() => onChange(forms.filter((f) => f.key !== form.key))}
        />
      ))}
      <button type="button" class="btn block" onClick={() => onChange([...forms, newForm(kind)])}>
        <Icon name="plus" /> {forms.length ? `Add another ${name}` : `Add a ${name}`}
      </button>
      {forms.length > 1 && (
        <p class="muted small">{kind === "limit" ? "Every limit applies at once: stay under all of them." : "Every goal applies at once: meet all of them."}</p>
      )}
    </section>
  );
}

/** One limit's or goal's amount and window, and a button to remove it. */
function RollingEditor(props: { kind: Kind; title: string; form: RollingForm; onChange: (form: RollingForm) => void; onRemove: () => void }) {
  const { kind, form } = props;
  const set = (patch: Partial<RollingForm>) => props.onChange({ ...form, ...patch });
  const parsed = fromForm(form, kind);
  const windowId = `${kind}-window-${form.key}`;

  return (
    <section class="card limit-editor">
      <div class="toggle-row">
        <strong>{props.title}</strong>
        <button type="button" class="icon-btn" onClick={props.onRemove} aria-label={`Remove ${props.title.toLowerCase()}`}>
          <Icon name="trash" />
        </button>
      </div>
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
      {typeof parsed === "object" && (
        <p class="hint">
          {kind === "limit" ? (
            <>
              Up to <strong>{formatAmount(parsed.value)}</strong> in any {spanLabel(parsed)}, counted back from right now rather than from midnight.
            </>
          ) : (
            <>
              At least <strong>{formatAmount(parsed.value)}</strong> in the last {spanLabel(parsed)}, counted back from right now rather than from midnight.
              You'll see when it's due again.
            </>
          )}
        </p>
      )}
    </section>
  );
}

/** "day", "24 hours". */
function spanLabel(rolling: Rolling): string {
  return rolling.window === 1 ? rolling.unit : `${rolling.window} ${rolling.unit}s`;
}
