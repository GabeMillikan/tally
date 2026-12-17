import { useState } from "preact/hooks";
import { withChange, type Cost, type Inventory, type Rolling, type Version, type WindowUnit } from "./model";
import { deleteTracker, eventsFor, groups, moveTracker, trackers, updateTracker } from "./store";
import { dayStart, formatAmount, formatMoney, fromDateTimeInput, inventoryLeft, parseNumber, toDateTimeInput, windowMs } from "./stats";
import { Icon, TopBar, goBack, goBackTwice, showToast, useLastSeen, windowLabel } from "./ui";

type Kind = "limit" | "goal";

/** Form state for a limit or goal; numbers are kept as strings while editing. */
interface RollingForm {
  /** Tells the editors apart while some are added and removed. */
  key: number;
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
  return { key: nextKey++, value: String(rolling.value), window: String(rolling.window), unit: rolling.unit };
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
  return { value, window, unit: form.unit };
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
  const [history, setHistory] = useState(() => toHistoryForm(tracker?.history ?? []));
  // What's on hand now, as shown when the screen opened: saving it unchanged keeps the count as it was entered.
  const [shownLeft] = useState(() => (tracker?.inventory ? String(inventoryLeft(eventsFor(id), tracker.inventory, Date.now())) : null));
  const [inventoryText, setInventoryText] = useState<string | null>(shownLeft);
  const [costForm, setCostForm] = useState<CostForm | null>(() => (tracker?.cost ? { price: String(tracker.cost.price), per: String(tracker.cost.per) } : null));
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
    const versions = fromHistoryForm(history, Date.now());
    if (typeof versions === "string") return setError(versions);
    let inventory: Inventory | undefined;
    if (inventoryText !== null) {
      const count = parseNumber(inventoryText);
      if (!Number.isFinite(count)) return setError("Enter how much you have on hand now.");
      inventory = tracker!.inventory && inventoryText === shownLeft ? tracker!.inventory : { count, at: Date.now() };
    }
    const cost = costForm === null ? undefined : fromCostForm(costForm);
    if (typeof cost === "string") return setError(cost);
    await updateTracker(id, { name: name.trim(), limits, goals, history: withChange(tracker!, versions, limits, goals, Date.now()), inventory, cost });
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
        <InventoryEditor text={inventoryText} onChange={setInventoryText} />
        <CostEditor form={costForm} onChange={setCostForm} />
        <HistoryEditor history={history} onChange={setHistory} current={{ limits: limitForms, goals: goalForms }} />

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

/**
 * How much is on hand, if it's kept track of (null if not): each entry logged takes from it, so it
 * can be checked against what's really left to catch one that was forgotten.
 */
function InventoryEditor({ text, onChange }: { text: string | null; onChange: (text: string | null) => void }) {
  if (text === null) {
    return (
      <button type="button" class="btn block" onClick={() => onChange("")}>
        <Icon name="plus" /> Keep track of inventory
      </button>
    );
  }
  return (
    <section class="card limit-editor">
      <div class="toggle-row">
        <strong>Inventory</strong>
        <button type="button" class="icon-btn" onClick={() => onChange(null)} aria-label="Stop keeping track of inventory">
          <Icon name="trash" />
        </button>
      </div>
      <label class="field">
        On hand now
        <input class="input" inputMode="decimal" value={text} onInput={(e) => onChange(e.currentTarget.value)} />
      </label>
      <p class="hint">Each entry you log from now on takes from this. Compare it with what you really have to spot one you forgot to log, and correct it here any time.</p>
    </section>
  );
}

/** Form state for what a tracker costs: a price, and how many it's for. */
interface CostForm {
  price: string;
  per: string;
}

/** The cost, or an error message. */
function fromCostForm(form: CostForm): Cost | string {
  const price = parseNumber(form.price.replace("$", ""));
  const per = parseNumber(form.per);
  if (!Number.isFinite(price) || price <= 0) return "Enter a price of more than 0.";
  if (!Number.isFinite(per) || per <= 0) return "Enter how many the price is for, more than 0.";
  return { price, per };
}

/**
 * What the tracker costs, if that's shown (null if not): a price and how many it buys, so a pack's
 * price doesn't have to be divided by hand. Every amount then shows what it comes to in dollars.
 */
function CostEditor({ form, onChange }: { form: CostForm | null; onChange: (form: CostForm | null) => void }) {
  if (form === null) {
    return (
      <button type="button" class="btn block" onClick={() => onChange({ price: "", per: "1" })}>
        <Icon name="plus" /> Add what it costs
      </button>
    );
  }
  const cost = fromCostForm(form);
  return (
    <section class="card limit-editor">
      <div class="toggle-row">
        <strong>Cost</strong>
        <button type="button" class="icon-btn" onClick={() => onChange(null)} aria-label="Stop showing what it costs">
          <Icon name="trash" />
        </button>
      </div>
      <div class="row cost-fields">
        <label class="field">
          Price ($)
          <input class="input" inputMode="decimal" placeholder="e.g. 12.00" value={form.price} onInput={(e) => onChange({ ...form, price: e.currentTarget.value })} />
        </label>
        <label class="field">
          For how many
          <input
            class="input"
            inputMode="decimal"
            value={form.per}
            onFocus={(e) => e.currentTarget.select()}
            onInput={(e) => onChange({ ...form, per: e.currentTarget.value })}
          />
        </label>
      </div>
      <p class="hint">
        {typeof cost === "object" ? (
          <>
            <strong>{formatMoney(cost.price / cost.per)}</strong> each. Amounts show what they come to in dollars as you log, and in Trends and History,
            including what's already logged.
          </>
        ) : (
          <>What you pay, and how many that gets you: 12 for 20, say, for a pack of 20 at $12. Leave it at 1 for the price of one.</>
        )}
      </p>
    </section>
  );
}

/** "day", "24 hours". */
function spanLabel(rolling: Rolling): string {
  return rolling.window === 1 ? rolling.unit : `${rolling.window} ${rolling.unit}s`;
}

// ---------- Earlier limits and goals ----------

/** When a version began, as typed, and the exact time it started as (so saving without editing it keeps it to the ms). */
interface FromForm {
  text: string;
  ms: number;
}

interface VersionForm {
  key: number;
  /** When it began. None for the first, which applied from the start. */
  from: FromForm | null;
  limits: RollingForm[];
  goals: RollingForm[];
}

/** The earlier versions, oldest first, and when the current limits and goals began (none with no history). */
interface HistoryForm {
  versions: VersionForm[];
  currentFrom: FromForm | null;
}

function toFrom(ms: number): FromForm {
  return { text: toDateTimeInput(new Date(ms)), ms };
}

function toHistoryForm(history: Version[]): HistoryForm {
  return {
    versions: history.map((version, i) => ({
      key: nextKey++,
      from: i === 0 ? null : toFrom(history[i - 1].until),
      limits: (version.limits ?? []).map(toForm),
      goals: (version.goals ?? []).map(toForm),
    })),
    currentFrom: history.length ? toFrom(history[history.length - 1].until) : null,
  };
}

/** When a version began, in ms, or null if what's typed isn't a date and time. */
function fromMs(from: FromForm): number | null {
  if (from.text === toDateTimeInput(new Date(from.ms))) return from.ms;
  return fromDateTimeInput(from.text)?.getTime() ?? null;
}

/** The history as saved, or an error message. */
function fromHistoryForm(form: HistoryForm, now: number): Version[] | string {
  const history: Version[] = [];
  const froms = [...form.versions.slice(1).map((v) => v.from), form.currentFrom];
  for (const [i, version] of form.versions.entries()) {
    const label = `Earlier limits and goals, ${i === 0 ? "from the start" : `from ${form.versions[i].from!.text.replace("T", " ")}`}`;
    const until = fromMs(froms[i]!);
    if (until === null) return `${label}: enter when the next ones began.`;
    if (until > now) return `${label}: the next ones can't begin later than now.`;
    if (history.length && until <= history[history.length - 1].until) return `${label}: each change needs to be after the one before.`;
    const limits = fromForms(version.limits, "limit");
    if (typeof limits === "string") return `${label}: ${limits}`;
    const goals = fromForms(version.goals, "goal");
    if (typeof goals === "string") return `${label}: ${goals}`;
    const clash = conflict(limits, goals);
    if (clash) return `${label}: ${clash}`;
    const result: Version = { until };
    if (limits.length) result.limits = limits;
    if (goals.length) result.goals = goals;
    history.push(result);
  }
  return history;
}

function copyForms(forms: RollingForm[]): RollingForm[] {
  return forms.map((form) => ({ ...form, key: nextKey++ }));
}

/** When the day a week before `ms` began (at the day's start hour), for a new earlier change. */
function weekBefore(ms: number): FromForm {
  return toFrom(dayStart(ms - 7 * 86_400_000));
}

/**
 * The limits and goals a tracker had before, with when each changed, so Trends compare each past
 * period with what was set then. Saving new limits and goals adds the ones they replace here.
 */
function HistoryEditor(props: { history: HistoryForm; onChange: (history: HistoryForm) => void; current: { limits: RollingForm[]; goals: RollingForm[] } }) {
  const { history, onChange } = props;
  const { versions, currentFrom } = history;
  const setVersion = (key: number, patch: Partial<VersionForm>) =>
    onChange({ ...history, versions: versions.map((v) => (v.key === key ? { ...v, ...patch } : v)) });

  function addEarlier() {
    const first = versions[0] ?? props.current;
    const next = (versions[1]?.from ?? currentFrom) ?? null;
    const boundary = weekBefore((next && fromMs(next)) ?? Date.now());
    const added: VersionForm = { key: nextKey++, from: null, limits: copyForms(first.limits), goals: copyForms(first.goals) };
    if (!versions.length) return onChange({ versions: [added], currentFrom: boundary });
    onChange({ ...history, versions: [added, { ...versions[0], from: boundary }, ...versions.slice(1)] });
  }

  function remove(i: number) {
    const rest = versions.filter((_, j) => j !== i);
    if (!rest.length) return onChange({ versions: [], currentFrom: null });
    if (i === 0) rest[0] = { ...rest[0], from: null }; // The next one now applies from the start.
    onChange({ ...history, versions: rest });
  }

  return (
    <details class="card history-editor">
      <summary>
        <strong>Earlier limits and goals</strong>
        <span class="muted small">{versions.length ? `${versions.length} ${versions.length === 1 ? "change" : "changes"}` : "None yet"}</span>
      </summary>
      <p class="muted small">
        Trends compare each past hour, day and week with the limits and goals set then. Saving new ones keeps the ones they replace here. Add or
        correct earlier ones, such as from before this was kept.
      </p>
      <button type="button" class="btn block" onClick={addEarlier}>
        <Icon name="plus" /> Add an earlier change
      </button>
      {versions.map((version, i) => (
        <section key={version.key} class="history-version" aria-label={i === 0 ? "From the start" : `From ${version.from!.text.replace("T", " ")}`}>
          <div class="toggle-row">
            {i === 0 || !version.from ? (
              <strong>From the start</strong>
            ) : (
              <label class="field history-from">
                From
                <input
                  class="input"
                  type="datetime-local"
                  value={version.from.text}
                  onInput={(e) => setVersion(version.key, { from: { ...version.from!, text: e.currentTarget.value } })}
                />
              </label>
            )}
            <button type="button" class="icon-btn" onClick={() => remove(i)} aria-label="Remove this change">
              <Icon name="trash" />
            </button>
          </div>
          {!version.limits.length && !version.goals.length && <p class="muted small">No limits or goals.</p>}
          <RollingList kind="limit" forms={version.limits} onChange={(limits) => setVersion(version.key, { limits })} />
          <RollingList kind="goal" forms={version.goals} onChange={(goals) => setVersion(version.key, { goals })} />
        </section>
      ))}
      {currentFrom && (
        <section class="history-version" aria-label="Current">
          <label class="field history-from">
            From
            <input
              class="input"
              type="datetime-local"
              value={currentFrom.text}
              onInput={(e) => onChange({ ...history, currentFrom: { ...currentFrom, text: e.currentTarget.value } })}
            />
          </label>
          <p class="muted small">The limits and goals above.</p>
        </section>
      )}
    </details>
  );
}
