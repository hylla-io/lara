import { expect, test } from "bun:test";
import { foldCaps } from "./caps.ts";

test("a letter whose other case is longer keeps the reader's case: the text's length never changes", () => {
  const letters = [..."STRAẞE"].map((char, i) => ({ char, height: i === 0 ? 100 : 70 }));
  const out = foldCaps(letters, { ratio: 0.7, capHeight: 100 });
  expect(out.length).toBe(6);
  expect(out).toBe("Straße");
});
