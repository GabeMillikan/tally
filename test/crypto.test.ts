import { describe, expect, it } from "vitest";
import { decryptRecord, encryptRecord, generateDataKey, parseWrappedKey, unwrapDataKey, wrapDataKey } from "../src/client/crypto";

describe("crypto", () => {
  it("round-trips records and binds them to their ID", async () => {
    const key = await generateDataKey();
    const record = { type: "tracker", name: "Cigarettes" };
    const data = await encryptRecord(key, "id-1", record);
    expect(data).not.toContain("Cigarettes");
    expect(await decryptRecord(key, "id-1", data)).toEqual(record);
    await expect(decryptRecord(key, "id-2", data)).rejects.toThrow();
  });

  it("wraps with the empty password by default and rejects wrong passwords", async () => {
    const dataKey = await generateDataKey();
    const blob = await wrapDataKey(dataKey, "k1", "");
    expect(parseWrappedKey(blob).pw).toBe(false);
    const unwrapped = await unwrapDataKey(blob, "k1", "");
    expect(unwrapped).not.toBeNull();
    expect(unwrapped!.extractable).toBe(false);
    expect(await unwrapDataKey(blob, "k1", "guess")).toBeNull();
    expect(await unwrapDataKey(blob, "other-id", "")).toBeNull();

    // Data encrypted with the original key decrypts with the unwrapped one.
    const data = await encryptRecord(dataKey, "r", { a: 1 });
    expect(await decryptRecord(unwrapped!, "r", data)).toEqual({ a: 1 });
  });

  it("re-wraps the same data key under a new password", async () => {
    const original = await generateDataKey();
    const data = await encryptRecord(original, "r", { n: 42 });
    const blob1 = await wrapDataKey(original, "k1", "");
    const extractable = await unwrapDataKey(blob1, "k1", "", true);
    const blob2 = await wrapDataKey(extractable!, "k1", "correct horse");
    expect(parseWrappedKey(blob2).pw).toBe(true);
    expect(await unwrapDataKey(blob2, "k1", "")).toBeNull();
    const rewrapped = await unwrapDataKey(blob2, "k1", "correct horse");
    expect(await decryptRecord(rewrapped!, "r", data)).toEqual({ n: 42 });
  });
});
