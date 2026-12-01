-- Replaces Google sign-in with account keys. Existing data is erased: it belonged to Google
-- accounts, and its keys were wrapped differently.
DROP TABLE IF EXISTS records;
DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS users;

-- An account has no username or password. The client derives an auth key from its account key
-- and signs in with it; `auth_hash` is the SHA-256 of that auth key. The account key itself, and
-- the separate key that wraps the data key, never leave the device.
-- `key_blob` is the account's data key, wrapped (encrypted) client-side.
-- `seq` is a per-user monotonically increasing counter used as the sync cursor.
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  auth_hash TEXT NOT NULL UNIQUE,
  key_blob TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  seq INTEGER NOT NULL DEFAULT 0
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
