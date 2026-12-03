import { useState } from "preact/hooks";
import { NameForm, Reorder, TrackerCard } from "./home";
import { createTracker, deleteGroup, groups, renameGroup, trackersIn } from "./store";
import { Icon, TopBar, goBack, goBackTwice, navigate, showToast, useLastSeen } from "./ui";

/** A group's trackers. */
export function GroupScreen({ id }: { id: string }) {
  const group = groups.value.find((g) => g.id === id);
  const list = trackersIn(id);
  const [adding, setAdding] = useState(false);
  const [reordering, setReordering] = useState(false);

  if (!group) return <NotFound />;
  if (reordering) {
    return <Reorder items={list} hint={`Drag the handles to change the order in ${group.name}.`} onDone={() => setReordering(false)} />;
  }

  return (
    <div class="screen">
      <TopBar title={group.name} back={() => goBack()}>
        {list.length > 1 && (
          <button class="icon-btn" onClick={() => setReordering(true)} aria-label="Reorder trackers">
            <Icon name="reorder" />
          </button>
        )}
        <button class="icon-btn" onClick={() => navigate(`/g/${id}/edit`)} aria-label="Edit group">
          <Icon name="gear" />
        </button>
      </TopBar>
      <main class="content">
        {list.length === 0 && !adding && (
          <div class="empty">
            <h2>Nothing in {group.name} yet</h2>
            <p>Add a tracker here, or move one in from its settings.</p>
          </div>
        )}
        <div class="tracker-list">
          {list.map((tracker) => (
            <TrackerCard key={tracker.id} tracker={tracker} />
          ))}
        </div>
        {adding ? (
          <NameForm
            placeholder="e.g. Chest"
            submitLabel="Create tracker"
            onCancel={() => setAdding(false)}
            onSubmit={async (name) => {
              const trackerId = await createTracker(name, id);
              setAdding(false);
              navigate(`/t/${trackerId}`);
            }}
          />
        ) : (
          <button class="btn block" onClick={() => setAdding(true)}>
            <Icon name="plus" /> New tracker
          </button>
        )}
      </main>
    </div>
  );
}

export function GroupSettings({ id }: { id: string }) {
  const group = useLastSeen(groups.value.find((g) => g.id === id));
  const [name, setName] = useState(group?.name ?? "");
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (!group) return <NotFound />;
  const count = trackersIn(id).length;

  async function save(e: Event) {
    e.preventDefault();
    if (!name.trim()) return setError("Give the group a name.");
    await renameGroup(id, name.trim());
    showToast("Saved");
    goBack(`/g/${id}`);
  }

  async function remove() {
    if (!confirmDelete) return setConfirmDelete(true);
    await deleteGroup(id);
    showToast(count ? `Deleted ${group!.name}. Its trackers are on the home screen now.` : `Deleted ${group!.name}`);
    goBackTwice();
  }

  return (
    <div class="screen">
      <TopBar title="Edit group" back={() => goBack(`/g/${id}`)} />
      <form class="content" onSubmit={save}>
        <label class="field">
          Name
          <input class="input" value={name} onInput={(e) => setName(e.currentTarget.value)} maxLength={60} />
        </label>
        {error && <p class="error">{error}</p>}
        <button type="submit" class="btn primary block">
          Save
        </button>

        <div class="settings-group" style={{ marginTop: "24px" }}>
          <button type="button" class="btn danger block" onClick={remove}>
            {confirmDelete ? "Tap again to delete the group" : "Delete group"}
          </button>
          <p class="muted small">
            {count
              ? `Its ${count === 1 ? "tracker" : `${count} trackers`} and their entries are kept, and move to the home screen.`
              : "It has no trackers."}
          </p>
        </div>
      </form>
    </div>
  );
}

function NotFound() {
  return (
    <div class="screen">
      <TopBar title="Not found" back={() => goBack()} />
      <main class="content">
        <p class="muted">This group doesn't exist. It may have been deleted on another device.</p>
      </main>
    </div>
  );
}
