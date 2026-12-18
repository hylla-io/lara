import { expect, test } from "bun:test";
import { constantTimeEqual, fromBase64url, sha256Hex, toBase64url, toHex, utf8 } from "./bytes.ts";

test("base64url round trips every length and matches the platform's encoder", () => {
  for (let n = 0; n < 40; n++) {
    const bytes = new Uint8Array(n).map((_, i) => (i * 37 + n * 11) & 255);
    const text = toBase64url(bytes);
    expect(text).toBe(Buffer.from(bytes).toString("base64url"));
    expect(fromBase64url(text)).toEqual(bytes);
  }
});

test("base64url refuses padding, other letters and a second spelling", () => {
  for (const bad of ["a", "ab=", "a+b/", "ab c", "AB"]) expect({ bad, got: fromBase64url(bad) }).toEqual({ bad, got: null });
  expect(fromBase64url("AA")).toEqual(new Uint8Array([0]));
});

test("hex, sha256 and constant-time compare", async () => {
  expect(toHex(new Uint8Array([0, 15, 255]))).toBe("000fff");
  expect(await sha256Hex(utf8(""))).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  expect(constantTimeEqual(utf8("abc"), utf8("abc"))).toBe(true);
  expect(constantTimeEqual(utf8("abc"), utf8("abd"))).toBe(false);
  expect(constantTimeEqual(utf8("abc"), utf8("abcd"))).toBe(false);
});
