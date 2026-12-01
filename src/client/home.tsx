import { useRef, useState } from "preact/hooks";
import type { Tracker } from "./model";
import { createTracker, eventsFor, pendingChanges, reorderTrackers, syncNow, syncState, trackers, type WithId } from "./store";
import { formatAmount, limitStatus, startOf, sumSince } from "./stats";
import { Icon, LimitMeter, TopBar, navigate, now, timeAgo, windowLabel } from "./ui";

export function Home() {
  const list = trackers.value;
  const [adding, setAdding] = useState(false);
  const [reordering, setReordering] = useState(false);

  if (reordering) return <Reorder list={list} onDone={() => setReordering(false)} />;

  return (
    <div class="screen">
      <TopBar title="Tally">
        <SyncIndicator />
        {list.length > 1 && (
          <button class="icon-btn" onClick={() => setReordering(true)} aria-label="Reorder trackers">
            <Icon name="reorder" />
          </button>
        )}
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
            const status = limitStatus(events, tracker.limit, now.value);
            const last = events[events.length - 1];
            return (
              <button key={tracker.id} class="tracker-card" onClick={() => navigate(`/t/${tracker.id}`)}>
                <div class="top">
                  <span class="name">{tracker.name}</span>
                  <span class="today" aria-label={`${formatAmount(today)} today`}>
                    {formatAmount(today)}
                  </span>
                </div>
                {status && <LimitMeter status={status} label={windowLabel(tracker.limit!)} compact />}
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

/** Drag cards by their handle (or focus a handle and use the arrow keys) to change the order. */
function Reorder({ list, onDone }: { list: WithId<Tracker>[]; onDone: () => void }) {
  const [order, setOrder] = useState(() => list.map((t) => t.id));
  const [dragging, setDragging] = useState<string | null>(null);
  const rows = useRef(new Map<string, HTMLElement>());
  // Live drag state, kept out of render so pointer moves don't wait on re-renders.
  const drag = useRef<{ id: string; pointerId: number; grabOffset: number; offset: number } | null>(null);
  const orderRef = useRef(order);
  orderRef.current = order;

  const byId = new Map(list.map((t) => [t.id, t]));
  // Trackers created or deleted (e.g. by a sync) while reordering.
  const ids = [...order.filter((id) => byId.has(id)), ...list.filter((t) => !order.includes(t.id)).map((t) => t.id)];

  function finish() {
    void reorderTrackers(ids);
    onDone();
  }

  function move(id: string, by: number) {
    const from = ids.indexOf(id);
    const to = from + by;
    if (to < 0 || to >= ids.length) return;
    const next = [...ids];
    next.splice(from, 1);
    next.splice(to, 0, id);
    setOrder(next);
  }

  function onPointerDown(e: PointerEvent, id: string) {
    const el = rows.current.get(id);
    if (!el || drag.current) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { id, pointerId: e.pointerId, grabOffset: e.clientY - el.getBoundingClientRect().top, offset: 0 };
    setOrder(ids);
    setDragging(id);
  }

  function onPointerMove(e: PointerEvent) {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    const el = rows.current.get(d.id)!;
    const current = orderRef.current;
    const index = current.indexOf(d.id);
    const rect = el.getBoundingClientRect();
    const layoutTop = rect.top - d.offset;
    const top = e.clientY - d.grabOffset;
    const center = top + rect.height / 2;
    // Swap with a neighbour once the dragged card's center passes the neighbour's center.
    const prev = index > 0 ? rows.current.get(current[index - 1]) : undefined;
    const next = index < current.length - 1 ? rows.current.get(current[index + 1]) : undefined;
    let shift = 0;
    if (prev) {
      const r = prev.getBoundingClientRect();
      if (center < r.top + r.height / 2) shift = -1;
    }
    if (!shift && next) {
      const r = next.getBoundingClientRect();
      if (center > r.top + r.height / 2) shift = 1;
    }
    if (shift) {
      // The card's layout slot moves by the neighbour's height plus the gap.
      const neighbour = (shift < 0 ? prev : next)!.getBoundingClientRect();
      const slotTop = shift < 0 ? neighbour.top : neighbour.bottom - rect.height;
      const updated = [...current];
      updated.splice(index, 1);
      updated.splice(index + shift, 0, d.id);
      orderRef.current = updated;
      setOrder(updated);
      d.offset = top - slotTop;
    } else {
      d.offset = top - layoutTop;
    }
    el.style.transform = `translateY(${d.offset}px)`;
  }

  function onPointerUp(e: PointerEvent) {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    const el = rows.current.get(d.id);
    if (el) el.style.transform = "";
    drag.current = null;
    setDragging(null);
  }

  return (
    <div class="screen">
      <TopBar title="Reorder">
        <button class="btn primary" onClick={finish}>
          Done
        </button>
      </TopBar>
      <main class="content">
        <p class="hint">Drag the handles to change the order on the home screen.</p>
        <div class="tracker-list">
          {ids.map((id, i) => (
            <div
              key={id}
              class={`tracker-card reorder-row${dragging === id ? " dragging" : ""}`}
              ref={(el) => {
                if (el) rows.current.set(id, el);
                else rows.current.delete(id);
              }}
            >
              <span class="name">{byId.get(id)!.name}</span>
              <button
                class="icon-btn drag-handle"
                aria-label={`Move ${byId.get(id)!.name}. Position ${i + 1} of ${ids.length}. Use the arrow keys to move.`}
                onPointerDown={(e) => onPointerDown(e, id)}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
                onKeyDown={(e) => {
                  if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                    e.preventDefault();
                    move(id, e.key === "ArrowUp" ? -1 : 1);
                  }
                }}
              >
                <Icon name="grip" />
              </button>
            </div>
          ))}
        </div>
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
    <button class={`sync-dot ${cls}`} onClick={() => void syncNow()} aria-label={`${label}. Tap to sync now.`}>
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
        <button class="btn primary" onClick={() => navigate("/signin")}>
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
