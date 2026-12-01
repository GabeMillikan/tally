-- Replace the hello-world counter with the usage logger schema.
DROP TABLE IF EXISTS counter;

-- One row per Google account. Only the opaque Google subject ID is stored (no email/name).
-- `seq` is a per-user monotonically increasing counter used as the sync cursor.
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  google_sub TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  seq INTEGER NOT NULL DEFAULT 0,
  -- Random ID of the current data key (changes only if the account's data is reset), and the
  -- data key itself, wrapped (encrypted) client-side with a password-derived key.
  key_id TEXT,
  key_blob TEXT
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

-- Every tracker and event is an opaque encrypted blob. The server cannot tell them apart.
-- `data` is NULL for deleted records (tombstones).
CREATE TABLE records (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  version INTEGER NOT NULL,
  data TEXT,
  PRIMARY KEY (user_id, id)
);
CREATE INDEX records_sync ON records(user_id, version);
