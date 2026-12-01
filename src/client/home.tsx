import { useState } from "preact/hooks";
import { createTracker, eventsFor, pendingChanges, signIn, syncNow, syncState, trackers } from "./store";
import { formatAmount, limitStatuses, startOf, sumSince } from "./stats";
import { Icon, LimitMeter, TopBar, navigate, now, timeAgo } from "./ui";

export function Home() {
  const list = trackers.value;
  const [adding, setAdding] = useState(false);

  return (
    <div class="screen">
      <TopBar title="Tally">
        <SyncIndicator />
        <button class="icon-btn" onClick={() => navigate("/settings")} aria-label="Settings">
          <Icon name="gear" />
        </button>
      </TopBar>
      <main class="content">
        <SyncBanner />
        {list.length === 0 && !adding && (
          <div class="empty">
            <h2>What do you want to keep track of?</h2>
            <p>Make a tracker for each thing, like cigarettes or drinks. Then log each time you use it.</p>
          </div>
        )}
        <div class="tracker-list">
          {list.map((tracker) => {
            const events = eventsFor(tracker.id);
            const today = sumSince(events, startOf("day", now.value).getTime());
            const statuses = limitStatuses(events, tracker.limits, now.value);
            const last = events[events.length - 1];
            return (
              <button key={tracker.id} class="tracker-card" onClick={() => navigate(`/t/${tracker.id}`)}>
                <div class="top">
                  <span class="name">{tracker.name}</span>
                  <span class="today" aria-label={`${formatAmount(today)} today`}>
                    {formatAmount(today)}
                  </span>
                </div>
                {statuses.map((s) => (
                  <LimitMeter key={s.period} status={s} compact />
                ))}
                <span class="sub">{last ? `Last ${timeAgo(last.ts, now.value)}` : "Nothing logged yet"}</span>
              </button>
            );
          })}
        </div>
        {adding ? <NewTracker onDone={() => setAdding(false)} /> : (
          <button class="btn block" onClick={() => setAdding(true)}>
            <Icon name="plus" /> New tracker
          </button>
        )}
      </main>
    </div>
  );
}

function NewTracker({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState("");
  return (
    <form
      class="card stack"
      onSubmit={async (e) => {
        e.preventDefault();
        const trimmed = name.trim();
        if (!trimmed) return;
        const id = await createTracker(trimmed);
        onDone();
        navigate(`/t/${id}`);
      }}
    >
      <label class="field">
        Name
        <input
          class="input"
          value={name}
          onInput={(e) => setName(e.currentTarget.value)}
          placeholder="e.g. Cigarettes"
          maxLength={60}
          autoFocus
          enterKeyHint="done"
        />
      </label>
      <div class="row">
        <button type="button" class="btn" onClick={onDone}>
          Cancel
        </button>
        <button type="submit" class="btn primary" style={{ flex: 1 }} disabled={!name.trim()}>
          Create tracker
        </button>
      </div>
    </form>
  );
}

function SyncIndicator() {
  const state = syncState.value;
  const pending = pendingChanges.value;
  const label =
    state === "syncing" ? "Syncing" : state === "offline" ? "Offline" : state === "error" || state === "signedOut" ? "Not synced" : pending ? "Saving" : "Synced";
  const cls = state === "syncing" ? "syncing" : state === "idle" ? "" : "problem";
  return (
    <button class={`sync-dot ${cls}`} style={{ border: 0, background: "none", minHeight: 44 }} onClick={() => void syncNow()} aria-label={`${label}. Tap to sync now.`}>
      {label}
    </button>
  );
}

function SyncBanner() {
  const state = syncState.value;
  if (state === "signedOut") {
    return (
      <div class="banner">
        <span class="grow">You've been signed out. Your entries are safe on this device. Sign in to back them up.</span>
        <button class="btn primary" onClick={signIn}>
          Sign in
        </button>
      </div>
    );
  }
  if (state === "offline" && pendingChanges.value > 0) {
    return <div class="banner">You're offline. New entries are saved on this device and will sync when you reconnect.</div>;
  }
  return null;
}
