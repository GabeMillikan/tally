import { describe, expect, it } from "vitest";
import { AUTH_KEY_PATTERN } from "../src/shared/api";
import {
  decryptRecord,
  deriveAccountKeys,
  encryptRecord,
  generateAccountKey,
  generateDataKey,
  isStrongEnough,
  normalizeAccountKey,
  unwrapDataKey,
  wrapDataKey,
} from "../src/client/crypto";

describe("crypto", () => {
  it("round-trips records and binds them to their ID", async () => {
    const key = await generateDataKey();
    const record = { type: "tracker", name: "Cigarettes" };
    const data = await encryptRecord(key, "id-1", record);
    expect(data).not.toContain("Cigarettes");
    expect(await decryptRecord(key, "id-1", data)).toEqual(record);
    await expect(decryptRecord(key, "id-2", data)).rejects.toThrow();
  });

  it("generates distinct, well-formed account keys", () => {
    const keys = new Set(Array.from({ length: 100 }, generateAccountKey));
    expect(keys.size).toBe(100);
    for (const key of keys) {
      expect(key).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){5}$/);
      expect(normalizeAccountKey(key)).toBe(key.replace(/-/g, ""));
    }
  });

  it("normalizes account keys as typed", () => {
    const key = "7KQ2-M9XD-AB0C-DEFG-HJ1K-MNPQ";
    const canonical = "7KQ2M9XDAB0CDEFGHJ1KMNPQ";
    expect(normalizeAccountKey(key)).toBe(canonical);
    expect(normalizeAccountKey(" 7kq2 m9xd abOc defg hjLk mnpq ")).toBe(canonical);
    expect(normalizeAccountKey("7KQ2-M9XD")).toBeNull();
    expect(normalizeAccountKey("7KQ2-M9XD-AB0C-DEFG-HJ1K-MNPU")).toBeNull();
    expect(normalizeAccountKey("")).toBeNull();
  });

  it("accepts generated keys and other secrets of at least 15 characters", () => {
    expect(isStrongEnough(generateAccountKey())).toBe(true);
    expect(isStrongEnough("7kq2 m9xd ab0c defg hj1k mnpq")).toBe(true);
    expect(isStrongEnough("abcDef-ghiJk3-mnopQr")).toBe(true); // Safari's suggested-password format.
    expect(isStrongEnough("x".repeat(15))).toBe(true); // Chrome's suggested-password length.
    expect(isStrongEnough("x".repeat(14))).toBe(false);
    expect(isStrongEnough(`  ${"x".repeat(14)}  `)).toBe(false);
  });

  it("derives keys from secrets in other formats, ignoring surrounding spaces", async () => {
    const a = await deriveAccountKeys("abcDef-ghiJk3-mnopQr");
    const b = await deriveAccountKeys(" abcDef-ghiJk3-mnopQr ");
    const otherCase = await deriveAccountKeys("ABCDEF-GHIJK3-MNOPQR");
    expect(b.authKey).toBe(a.authKey);
    expect(otherCase.authKey).not.toBe(a.authKey);
    const blob = await wrapDataKey(await generateDataKey(), a.wrappingKey);
    expect(await unwrapDataKey(blob, b.wrappingKey)).not.toBeNull();
    expect(await unwrapDataKey(blob, otherCase.wrappingKey)).toBeNull();
  });

  it("derives the same keys from the same account key, and different ones otherwise", async () => {
    const a = await deriveAccountKeys("7KQ2M9XDAB0CDEFGHJ1KMNPQ");
    const b = await deriveAccountKeys("7KQ2M9XDAB0CDEFGHJ1KMNPQ");
    const other = await deriveAccountKeys("7KQ2M9XDAB0CDEFGHJ1KMNPR");
    expect(a.authKey).toMatch(AUTH_KEY_PATTERN);
    expect(b.authKey).toBe(a.authKey);
    expect(other.authKey).not.toBe(a.authKey);
    expect(a.wrappingKey.extractable).toBe(false);

    const dataKey = await generateDataKey();
    const record = await encryptRecord(dataKey, "r", { n: 42 });
    const blob = await wrapDataKey(dataKey, a.wrappingKey);
    const unwrapped = await unwrapDataKey(blob, b.wrappingKey);
    expect(unwrapped!.extractable).toBe(false);
    expect(await decryptRecord(unwrapped!, "r", record)).toEqual({ n: 42 });
    expect(await unwrapDataKey(blob, other.wrappingKey)).toBeNull();
    expect(await unwrapDataKey("not json", a.wrappingKey)).toBeNull();
  });
});
