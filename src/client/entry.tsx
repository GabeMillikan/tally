import { useState } from "preact/hooks";
import { deleteEvent, eventsFor, restoreEvent, updateEvent } from "./store";
import { formatAmount, fromDateTimeInput, roundAmount, toDateTimeInput } from "./stats";
import { TopBar, formatTime, goBack, showToast } from "./ui";

/** Edits one entry's time and amount. */
export function EntryEditor({ trackerId, id }: { trackerId: string; id: string }) {
  const event = eventsFor(trackerId).find((e) => e.id === id);
  // The input only has minute precision; leaving it untouched keeps the original timestamp exactly.
  const [initialWhen] = useState(() => (event ? toDateTimeInput(new Date(event.ts)) : ""));
  const [when, setWhen] = useState(initialWhen);
  const [amount, setAmount] = useState(() => (event ? String(event.amount) : ""));
  const [error, setError] = useState<string | null>(null);
  const back = () => goBack(`/t/${trackerId}/history`);

  if (!event) {
    return (
      <div class="screen">
        <TopBar title="Not found" back={back} />
        <main class="content">
          <p class="muted">This entry doesn't exist. It may have been deleted on another device.</p>
        </main>
      </div>
    );
  }

  async function save(e: Event) {
    e.preventDefault();
    const value = Number(amount.trim());
    if (amount.trim() === "" || !Number.isFinite(value) || value <= 0) return setError("Enter an amount greater than 0.");
    const date = when === initialWhen ? new Date(event!.ts) : fromDateTimeInput(when);
    if (!date || Number.isNaN(date.getTime())) return setError("Enter a date and time.");
    if (date.getTime() > Date.now() + 60_000) return setError("The time can't be in the future.");

    const ts = date.getTime();
    const logged = roundAmount(value);
    if (ts !== event!.ts || logged !== event!.amount) {
      const previous = await updateEvent(id, { ts, amount: logged });
      if (previous) showToast("Entry saved", { action: { label: "Undo", run: () => void restoreEvent(id, previous) } });
    }
    back();
  }

  async function remove() {
    const removed = await deleteEvent(id);
    if (removed) showToast(`Deleted ${formatAmount(removed.amount)} at ${formatTime(removed.ts)}`, { action: { label: "Undo", run: () => void restoreEvent(id, removed) } });
    back();
  }

  return (
    <div class="screen">
      <TopBar title="Edit entry" back={back} />
      <form class="content" onSubmit={save}>
        <label class="field">
          Amount
          <input class="input" inputMode="decimal" value={amount} onInput={(e) => setAmount(e.currentTarget.value)} />
        </label>
        <label class="field">
          Time
          <input
            class="input"
            type="datetime-local"
            value={when}
            max={toDateTimeInput(new Date())}
            onInput={(e) => setWhen(e.currentTarget.value)}
          />
        </label>

        {error && <p class="error">{error}</p>}
        <button type="submit" class="btn primary block">
          Save
        </button>

        <div class="settings-group" style={{ marginTop: "24px" }}>
          <button type="button" class="btn danger block" onClick={remove}>
            Delete entry
          </button>
        </div>
      </form>
    </div>
  );
}
