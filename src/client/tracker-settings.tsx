import { useState } from "preact/hooks";
import type { Limit, WindowUnit } from "./model";
import { deleteTracker, eventsFor, groups, moveTracker, trackers, updateTracker } from "./store";
import { formatAmount, parseNumber, toDateInput } from "./stats";
import { TopBar, goBack, goBackTwice, showToast, useLastSeen } from "./ui";

/** Form state for the limit; numbers are kept as strings while editing. */
interface LimitForm {
  enabled: boolean;
  since?: string;
  value: string;
  window: string;
  unit: WindowUnit;
}

function toForm(limit: Limit | undefined): LimitForm {
  return {
    enabled: !!limit,
    since: limit?.since,
    value: limit ? String(limit.value) : "10",
    window: limit ? String(limit.window) : "1",
    unit: limit?.unit ?? "day",
  };
}

/** Returns the limit, null if disabled, or an error message. */
function fromForm(form: LimitForm): Limit | null | string {
  if (!form.enabled) return null;
  const value = parseNumber(form.value);
  const window = Number(form.window);
  if (!Number.isFinite(value) || value < 0) return "Enter a maximum of 0 or more.";
  if (!Number.isInteger(window) || window < 1) return `Enter a whole number of ${form.unit}s, 1 or more.`;
  return { value, window, unit: form.unit, since: form.since ?? toDateInput(new Date()) };
}

export function TrackerSettings({ id }: { id: string }) {
  const tracker = useLastSeen(trackers.value.find((t) => t.id === id));
  const [name, setName] = useState(tracker?.name ?? "");
  const groupList = groups.value;
  // "" is no group. A group that no longer exists counts as none, as on the home screen.
  const [groupId, setGroupId] = useState(() => (groupList.some((g) => g.id === tracker?.groupId) ? tracker!.groupId! : ""));
  const [form, setForm] = useState(() => toForm(tracker?.limit));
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
    const limit = fromForm(form);
    if (typeof limit === "string") return setError(limit);
    await updateTracker(id, { name: name.trim(), limit: limit ?? undefined });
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

        <LimitEditor form={form} onChange={setForm} />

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

function LimitEditor({ form, onChange }: { form: LimitForm; onChange: (form: LimitForm) => void }) {
  const set = (patch: Partial<LimitForm>) => onChange({ ...form, ...patch });
  const parsed = fromForm(form);

  return (
    <section class="card limit-editor">
      <label class="toggle-row">
        <strong>Limit</strong>
        <input type="checkbox" class="switch" checked={form.enabled} onChange={(e) => set({ enabled: e.currentTarget.checked })} />
      </label>
      {form.enabled && (
        <>
          <label class="field">
            Maximum
            <input class="input" inputMode="decimal" value={form.value} onInput={(e) => set({ value: e.currentTarget.value })} />
          </label>
          <div class="field">
            <label for="limit-window">Within the last</label>
            <div class="row">
              <input
                id="limit-window"
                class="input"
                inputMode="numeric"
                value={form.window}
                onInput={(e) => set({ window: e.currentTarget.value })}
              />
              <select class="input" aria-label="Unit" value={form.unit} onChange={(e) => set({ unit: e.currentTarget.value as WindowUnit })}>
                <option value="hour">hours</option>
                <option value="day">days</option>
              </select>
            </div>
          </div>
          {parsed && typeof parsed === "object" && (
            <p class="hint">
              Up to <strong>{formatAmount(parsed.value)}</strong> in any {parsed.window === 1 ? parsed.unit : `${parsed.window} ${parsed.unit}s`}, counted
              back from right now rather than from midnight.
            </p>
          )}
        </>
      )}
    </section>
  );
}
