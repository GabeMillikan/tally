// End-to-end encryption. All record contents are encrypted on the device with a random AES-256-GCM
// "data key". The data key is stored on the server only after being wrapped (encrypted) with a key
// derived from the user's password via PBKDF2. The password defaults to the empty string, which
// keeps setup frictionless but means anyone with database access could unwrap the key; setting a
// password is what makes the data unreadable to the server.
//
// Changing the password only re-wraps the data key, so records never need re-encrypting and other
// devices that already hold the data key keep working.

const PBKDF2_ITERATIONS = 600_000;
const PASSWORD_CONTEXT = "usage-logger/v1:";

/** The data key, wrapped with a password-derived key. Serialized as JSON and stored on the server. */
export interface WrappedKey {
  v: 1;
  /** Whether a non-empty password was used. Lets the UI skip asking for an empty one. */
  pw: boolean;
  salt: string;
  iter: number;
  iv: string;
  wrapped: string;
}

export function generateDataKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
}

async function deriveWrappingKey(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(PASSWORD_CONTEXT + password.normalize("NFC")),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["wrapKey", "unwrapKey"],
  );
}

/** Wraps an extractable data key with `password`. `keyId` is bound in as authenticated data. */
export async function wrapDataKey(dataKey: CryptoKey, keyId: string, password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const wrappingKey = await deriveWrappingKey(password, salt, PBKDF2_ITERATIONS);
  const wrapped = await crypto.subtle.wrapKey("raw", dataKey, wrappingKey, {
    name: "AES-GCM",
    iv,
    additionalData: new TextEncoder().encode(keyId),
  });
  const blob: WrappedKey = {
    v: 1,
    pw: password !== "",
    salt: toBase64(salt),
    iter: PBKDF2_ITERATIONS,
    iv: toBase64(iv),
    wrapped: toBase64(new Uint8Array(wrapped)),
  };
  return JSON.stringify(blob);
}

export function parseWrappedKey(blob: string): WrappedKey {
  return JSON.parse(blob) as WrappedKey;
}

/**
 * Unwraps the data key. Returns null if the password is wrong. Keys kept on the device are
 * non-extractable; an extractable copy is only needed briefly to re-wrap with a new password.
 */
export async function unwrapDataKey(
  blob: string,
  keyId: string,
  password: string,
  extractable = false,
): Promise<CryptoKey | null> {
  const parsed = parseWrappedKey(blob);
  const wrappingKey = await deriveWrappingKey(password, fromBase64(parsed.salt), parsed.iter);
  try {
    return await crypto.subtle.unwrapKey(
      "raw",
      fromBase64(parsed.wrapped) as BufferSource,
      wrappingKey,
      { name: "AES-GCM", iv: fromBase64(parsed.iv) as BufferSource, additionalData: new TextEncoder().encode(keyId) },
      { name: "AES-GCM", length: 256 },
      extractable,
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
