import { describe, expect, test } from "bun:test";
import { isOrderKey, keyAfterAll, keyBetween } from "./order.ts";
import { random } from "./test-log.ts";

describe("order keys", () => {
  test.each([
    [null, null, "V"],
    ["V", null, "W"],
    [null, "V", "G"],
    ["V", "W", "VV"],
    ["1", "2", "1V"],
    [null, "1", "0V"],
    ["z", null, "zV"],
  ] as const)("between %p and %p is %p", (a, b, want) => {
    expect(keyBetween(a, b)).toBe(want);
  });

  test.each([
    ["", false],
    ["V", true],
    ["V0", false],
    ["0", false],
    ["0V", true],
    ["a-b", false],
    ["Ä", false],
    ["x".repeat(64), true],
    ["x".repeat(65), false],
  ] as const)("isOrderKey(%p) is %p", (k, want) => {
    expect(isOrderKey(k)).toBe(want);
  });

  test("refuses a pair out of order and a key that is not one", () => {
    expect(() => keyBetween("W", "V")).toThrow(RangeError);
    expect(() => keyBetween("V", "V")).toThrow(RangeError);
    expect(() => keyBetween("V0", null)).toThrow(RangeError);
  });

  test("a key made between two always sorts strictly between them and is a key", () => {
    const rnd = random(7);
    const keys: string[] = [keyBetween(null, null)];
    for (let i = 0; i < 2000; i++) {
      const at = Math.floor(rnd() * (keys.length + 1));
      const a = at === 0 ? null : keys[at - 1]!;
      const b = at === keys.length ? null : keys[at]!;
      const k = keyBetween(a, b);
      expect(isOrderKey(k)).toBe(true);
      if (a !== null) expect(a < k).toBe(true);
      if (b !== null) expect(k < b).toBe(true);
      keys.splice(at, 0, k);
    }
    expect([...keys].sort()).toEqual(keys);
  });

  test("appending keeps keys short: 200 projects (the limit) in at most 8 characters", () => {
    const keys: string[] = ["V"];
    for (let i = 0; i < 199; i++) keys.push(keyAfterAll(keys));
    expect(Math.max(...keys.map((k) => k.length))).toBeLessThanOrEqual(8);
    expect(keys.every(isOrderKey)).toBe(true);
    expect([...keys].sort()).toEqual(keys);
  });
});
