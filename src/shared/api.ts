// Types shared by the Worker and the client. The server only ever sees opaque strings:
// `data` is base64(iv || AES-GCM ciphertext) and `blob` is a JSON-encoded wrapped key.

export const MAX_CHANGES_PER_SYNC = 500;
export const MAX_RECORD_SIZE = 16_384;
export const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** The account's data key, wrapped with a password-derived key. */
export interface ServerKey {
  /** Random ID of the data key. Only changes when the account's data is reset. */
  id: string;
  /** Opaque JSON string (see client/crypto.ts WrappedKey). */
  blob: string;
}

export interface KeyResponse {
  key: ServerKey | null;
}

export interface PutKeyRequest {
  key: ServerKey;
  /** The key ID the client expects to replace; null to create the first key. */
  expectedId: string | null;
}

export interface RecordChange {
  id: string;
  /** Encrypted record, or null if the record was deleted. */
  data: string | null;
}

export interface SyncRequest {
  /** The key ID the client encrypted with. A mismatch means the account was reset. */
  keyId: string;
  cursor: number;
  changes: RecordChange[];
}

export interface SyncResponse {
  cursor: number;
  changes: RecordChange[];
  /** More changes are available; call sync again with the new cursor. */
  more: boolean;
}
