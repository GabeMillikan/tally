// Types shared by the Worker and the client. The server only ever sees opaque strings: `data` is
// base64(iv || AES-GCM ciphertext), `keyBlob` is the wrapped data key, and `authKey` is derived
// from the account key and proves you have it without revealing it (see client/crypto.ts).

export const MAX_CHANGES_PER_SYNC = 500;
export const MAX_RECORD_SIZE = 16_384;
export const MAX_KEY_BLOB_SIZE = 1024;
export const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
/** base64 of 32 bytes. */
export const AUTH_KEY_PATTERN = /^[A-Za-z0-9+/]{43}=$/;

export interface SignUpRequest {
  authKey: string;
  keyBlob: string;
}

export interface SignInRequest {
  authKey: string;
}

/** Returned by sign-up and sign-in, along with a session cookie. */
export interface AuthResponse {
  userId: string;
  keyBlob: string;
}

export interface RecordChange {
  id: string;
  /** Encrypted record, or null if the record was deleted. */
  data: string | null;
}

export interface SyncRequest {
  cursor: number;
  changes: RecordChange[];
}

export interface SyncResponse {
  cursor: number;
  changes: RecordChange[];
  /** More changes are available; call sync again with the new cursor. */
  more: boolean;
}
