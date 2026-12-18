import { describe, expect, test } from "bun:test";
import { hash53, SeenGrams } from "./seen.ts";

const nine = "one two three four five six seven eight nine";

describe("SeenGrams", () => {
  test("finds a run of more than maxQuotedWords words from any text added, case and punctuation blind", () => {
    const s = new SeenGrams(8);
    s.add(`Before. ${nine} after.`);
    s.add("Other words entirely here.");
    expect(s.copies(`We write: ONE two three four five six seven eight, nine!`)).toBe(true);
    expect(s.copies("one two three four five six seven eight")).toBe(false);
    expect(s.copies("one two three four five six seven eight ten")).toBe(false);
  });

  test("holds at most its bound, dropping the oldest first", () => {
    const s = new SeenGrams(2, 4);
    s.add("a b c d e f g");
    expect(s.held).toBe(4);
    expect(s.copies("a b c")).toBe(false);
    expect(s.copies("e f g")).toBe(true);
    s.add("a b c");
    expect(s.held).toBe(4);
    expect(s.copies("a b c")).toBe(true);
    expect(() => new SeenGrams(8, 0)).toThrow("bound");
  });

  test("the hash is a safe integer and differs for near texts", () => {
    const h = hash53("a b c");
    expect(Number.isSafeInteger(h)).toBe(true);
    expect(h).not.toBe(hash53("a b d"));
  });
});
