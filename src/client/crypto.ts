// End-to-end encryption. All record contents are encrypted on the device with a random AES-256-GCM
// "data key", generated at sign-up.
//
// An account is identified by its *account key*, kept in the user's password manager. It's the
// only credential, and it never leaves the device. Sign-up suggests a key of 120 random bits, but
// a password manager may swap in its own strong password (Safari does this on its own), so any
// secret of at least MIN_SECRET_LENGTH characters is accepted. Two independent keys are derived
// from it with HKDF:
// - the *auth key*, sent to the server to sign in. The server stores only its SHA-256 hash;
// - the *wrapping key*, which encrypts the data key before it's stored on the server.
// Knowing the auth key doesn't reveal the wrapping key, so the server can recognize you but can't
// decrypt anything. Losing the account key means losing the data.

// Crockford base32: no I, L, O or U, so it's hard to misread.
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const KEY_CHARS = 24; // 24 × 5 bits = 120 bits.
const PBKDF2_ITERATIONS = 600_000;

/** Shortest secret accepted at sign-up, other than a key from generateAccountKey(). Chrome suggests 15-character passwords. */
export const MIN_SECRET_LENGTH = 15;

export interface AccountKeys {
  /** base64; sent to the server to sign in. */
  authKey: string;
  /** Never leaves the device. */
  wrappingKey: CryptoKey;
}

/** The data key, wrapped with the wrapping key. Serialized as JSON for the server. */
interface WrappedKey {
  v: 3;
  iv: string;
  wrapped: string;
}

/** A new random account key, formatted for display, like "7KQ2-M9XD-…". */
export function generateAccountKey(): string {
  // 256 is a multiple of 32, so masking each byte to 5 bits keeps every character equally likely.
  const chars = [...crypto.getRandomValues(new Uint8Array(KEY_CHARS))].map((b) => ALPHABET[b & 31]);
  return chars.join("").match(/.{4}/g)!.join("-");
}

/**
 * Canonical form of an account key as typed or pasted (any case, with or without dashes or
 * spaces), or null if it isn't one.
 */
export function normalizeAccountKey(input: string): string | null {
  const key = input.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return key.length === KEY_CHARS && [...key].every((c) => ALPHABET.includes(c)) ? key : null;
}

/** Whether a secret is acceptable as a new account key. */
export function isStrongEnough(secret: string): boolean {
  return normalizeAccountKey(secret) !== null || secret.trim().length >= MIN_SECRET_LENGTH;
}

/** Derives the auth and wrapping keys from an account key, as typed, pasted or filled in. */
export async function deriveAccountKeys(secret: string): Promise<AccountKeys> {
  const encoder = new TextEncoder();
  // A key from generateAccountKey() is already 120 random bits, so it needs no slow hashing (and
  // is accepted however it's typed). Anything else is stretched, in case it's weaker than it looks.
  const canonical = normalizeAccountKey(secret);
  const material = canonical ? encoder.encode(canonical) : await stretch(secret.trim().normalize("NFC"));
  const master = await crypto.subtle.importKey("raw", material as BufferSource, "HKDF", false, ["deriveBits", "deriveKey"]);
  const hkdf = (info: string) => ({ name: "HKDF", hash: "SHA-256", salt: encoder.encode("tally/v3"), info: encoder.encode(info) });
  const authKey = await crypto.subtle.deriveBits(hkdf("auth"), master, 256);
  const wrappingKey = await crypto.subtle.deriveKey(hkdf("wrap"), master, { name: "AES-GCM", length: 256 }, false, ["wrapKey", "unwrapKey"]);
  return { authKey: toBase64(new Uint8Array(authKey)), wrappingKey };
}

async function stretch(secret: string): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const material = await crypto.subtle.importKey("raw", encoder.encode(secret), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: encoder.encode("tally/v3 stretch"), iterations: PBKDF2_ITERATIONS },
    material,
    256,
  );
  return new Uint8Array(bits);
}

export function generateDataKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
}

/** Wraps an extractable data key. */
export async function wrapDataKey(dataKey: CryptoKey, wrappingKey: CryptoKey): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const wrapped = await crypto.subtle.wrapKey("raw", dataKey, wrappingKey, { name: "AES-GCM", iv });
  const blob: WrappedKey = { v: 3, iv: toBase64(iv), wrapped: toBase64(new Uint8Array(wrapped)) };
  return JSON.stringify(blob);
}

/** Unwraps the data key as a non-extractable key. Returns null if the wrapping key is wrong. */
export async function unwrapDataKey(blob: string, wrappingKey: CryptoKey): Promise<CryptoKey | null> {
  try {
    const parsed = JSON.parse(blob) as WrappedKey;
    return await crypto.subtle.unwrapKey(
      "raw",
      fromBase64(parsed.wrapped) as BufferSource,
      wrappingKey,
      { name: "AES-GCM", iv: fromBase64(parsed.iv) as BufferSource },
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
  } catch {
    return null;
  }
}

/** Encrypts a record. The record ID is authenticated so the server can't swap ciphertexts around. */
export async function encryptRecord(key: CryptoKey, id: string, value: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify(value));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(id) },
    key,
    plaintext,
  );
  const out = new Uint8Array(iv.length + ciphertext.byteLength);
  out.set(iv);
  out.set(new Uint8Array(ciphertext), iv.length);
  return toBase64(out);
}

export async function decryptRecord(key: CryptoKey, id: string, data: string): Promise<unknown> {
  const bytes = fromBase64(data);
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: bytes.subarray(0, 12) as BufferSource, additionalData: new TextEncoder().encode(id) },
    key,
    bytes.subarray(12) as BufferSource,
  );
  return JSON.parse(new TextDecoder().decode(plaintext));
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
