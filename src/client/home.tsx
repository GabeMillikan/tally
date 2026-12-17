import { useRef, useState } from "preact/hooks";
import type { Group, Tracker } from "./model";
import { createGroup, createTracker, eventsFor, homeItems, pendingChanges, reorder, syncNow, syncState, trackersIn, type WithId } from "./store";
import { dayStart, formatAmount, goalStatus, lastLogged, limitStatus, nextGoalDue, roomFor, totalSoFar } from "./stats";
import { GoalMeter, Icon, LimitMeter, Money, TopBar, formatWait, navigate, now, timeAgo, useWakeAt, windowLabel } from "./ui";

export function Home() {
  const list = homeItems.value;
  const [adding, setAdding] = useState<"tracker" | "group" | null>(null);
  const [reordering, setReordering] = useState(false);

  if (reordering) {
    return <Reorder items={list} hint="Drag the handles to change the order on the home screen." onDone={() => setReordering(false)} />;
  }

  return (
    <div class="screen">
      <TopBar title="Tally" brand>
        <SyncIndicator />
        {list.length > 1 && (
          <button class="icon-btn" onClick={() => setReordering(true)} aria-label="Reorder trackers and groups">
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
            <p>Make a tracker for each thing, like cigarettes or drinks. Then log each time you use it. Groups keep related trackers together.</p>
          </div>
        )}
        <div class="tracker-list">
          {list.map((item) => (item.type === "group" ? <GroupCard key={item.id} group={item} /> : <TrackerCard key={item.id} tracker={item} />))}
        </div>
        {adding === "tracker" ? (
          <NameForm
            placeholder="e.g. Cigarettes"
            submitLabel="Create tracker"
            onCancel={() => setAdding(null)}
            onSubmit={async (name) => {
              const id = await createTracker(name);
              setAdding(null);
              navigate(`/t/${id}`);
            }}
          />
        ) : adding === "group" ? (
          <NameForm
            placeholder="e.g. Gym"
            submitLabel="Create group"
            onCancel={() => setAdding(null)}
            onSubmit={async (name) => {
              const id = await createGroup(name);
              setAdding(null);
              navigate(`/g/${id}`);
            }}
          />
        ) : (
          <div class="row">
            <button class="btn" style={{ flex: 1 }} onClick={() => setAdding("tracker")}>
              <Icon name="plus" /> New tracker
            </button>
            <button class="btn" style={{ flex: 1 }} onClick={() => setAdding("group")}>
              <Icon name="folder" /> New group
            </button>
          </div>
        )}
      </main>
    </div>
  );
}

export function TrackerCard({ tracker }: { tracker: WithId<Tracker> }) {
  const events = eventsFor(tracker.id);
  const today = totalSoFar(events, dayStart(now.value), now.value);
  const limits = tracker.limits ?? [];
  const goals = tracker.goals ?? [];
  // With no room left under every limit, how long until there is and how much then. Otherwise,
  // while goals are met, how long until the first isn't and how much it'll need.
  const next = roomFor(events, limits, now.value) ?? nextGoalDue(events, goals, now.value) ?? undefined;
  useWakeAt(next?.at);
  const last = lastLogged(events, now.value);
  return (
    <button class="tracker-card" onClick={() => navigate(`/t/${tracker.id}`)}>
      <div class="top">
        <span class="name">{tracker.name}</span>
        <Money tracker={tracker} amount={today} />
        <span class="today" aria-label={`${formatAmount(today)} today`}>
          {formatAmount(today)}
        </span>
      </div>
      {/* With another meter below it, "N left" says which is the limit and how much room each has. */}
      {limits.map((limit, i) => (
        <LimitMeter key={`l${i}`} status={limitStatus(events, limit, now.value)!} label={windowLabel(limit)} compact={limits.length + goals.length === 1} />
      ))}
      {goals.map((goal, i) => (
        <GoalMeter key={`g${i}`} status={goalStatus(events, goal, now.value)!} label={windowLabel(goal)} />
      ))}
      <span class="sub">
        {last !== null ? `Last ${timeAgo(last, now.value)}` : "Nothing logged yet"}
        {next && ` · ${next.label} in ${formatWait(next.at - now.value)}`}
      </span>
    </button>
  );
}

/**
 * A group on the home screen: how many trackers it has, which was logged last, and any that are over
 * a limit or below a goal.
 */
function GroupCard({ group }: { group: WithId<Group> }) {
  const list = trackersIn(group.id);
  let last: { name: string; ts: number } | null = null;
  const over: string[] = [];
  const short: string[] = [];
  let due: number | undefined; // When the next met goal falls short, so the card updates then.
  for (const tracker of list) {
    const events = eventsFor(tracker.id);
    const latest = lastLogged(events, now.value);
    if (latest !== null && (!last || latest > last.ts)) last = { name: tracker.name, ts: latest };
    if ((tracker.limits ?? []).some((limit) => limitStatus(events, limit, now.value)?.state === "over")) over.push(tracker.name);
    if ((tracker.goals ?? []).some((goal) => goalStatus(events, goal, now.value)?.state === "short")) short.push(tracker.name);
    const at = nextGoalDue(events, tracker.goals ?? [], now.value)?.at;
    if (at && (due === undefined || at < due)) due = at;
  }
  useWakeAt(due);
  const count = `${list.length} tracker${list.length === 1 ? "" : "s"}`;
  return (
    <button class="tracker-card group-card" onClick={() => navigate(`/g/${group.id}`)}>
      <div class="top">
        <Icon name="folder" />
        <span class="name">{group.name}</span>
        <Icon name="chevron" />
      </div>
      {over.length > 0 && (
        <span class="sub over">
          <Icon name="alert" /> Over the limit: {over.join(", ")}
        </span>
      )}
      {short.length > 0 && (
        <span class="sub short">
          <Icon name="target" /> Below goal: {short.join(", ")}
        </span>
      )}
      <span class="sub">{last ? `${count} · ${last.name} ${timeAgo(last.ts, now.value)}` : count}</span>
    </button>
  );
}

/** Drag cards by their handle (or focus a handle and use the arrow keys) to change the order. */
export function Reorder({ items: list, hint, onDone }: { items: (WithId<Tracker> | WithId<Group>)[]; hint: string; onDone: () => void }) {
  const [order, setOrder] = useState(() => list.map((t) => t.id));
  const [dragging, setDragging] = useState<string | null>(null);
  const rows = useRef(new Map<string, HTMLElement>());
  // Live drag state, kept out of render so pointer moves don't wait on re-renders.
  const drag = useRef<{ id: string; pointerId: number; grabOffset: number; offset: number } | null>(null);
  const orderRef = useRef(order);
  orderRef.current = order;

  const byId = new Map(list.map((t) => [t.id, t]));
  // Items created or deleted (e.g. by a sync) while reordering.
  const ids = [...order.filter((id) => byId.has(id)), ...list.filter((t) => !order.includes(t.id)).map((t) => t.id)];

  function finish() {
    void reorder(ids);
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
        <p class="hint">{hint}</p>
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
              {byId.get(id)!.type === "group" && <Icon name="folder" />}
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

/** Asks for a name, for a new tracker or group. */
export function NameForm(props: { placeholder: string; submitLabel: string; onSubmit: (name: string) => Promise<void>; onCancel: () => void }) {
  const [name, setName] = useState("");
  return (
    <form
      class="card stack"
      onSubmit={async (e) => {
        e.preventDefault();
        const trimmed = name.trim();
        if (trimmed) await props.onSubmit(trimmed);
      }}
    >
      <label class="field">
        Name
        <input
          class="input"
          value={name}
          onInput={(e) => setName(e.currentTarget.value)}
          placeholder={props.placeholder}
          maxLength={60}
          autoFocus
          enterKeyHint="done"
        />
      </label>
      <div class="row">
        <button type="button" class="btn" onClick={props.onCancel}>
          Cancel
        </button>
        <button type="submit" class="btn primary" style={{ flex: 1 }} disabled={!name.trim()}>
          {props.submitLabel}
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
        <span class="grow">You've been signed out. Your entries are still on this device. Sign in to back them up.</span>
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
