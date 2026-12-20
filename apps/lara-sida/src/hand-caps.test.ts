import { describe, expect, test } from "bun:test";
import { BUILTIN_HAND, smallRatio, withScript, write } from "handstil";
import { ALL_CAPS_KEY, foldCaps, foldCapsFromInk, readAllCaps, writeAllCaps } from "./hand-caps.ts";

const store = (): { data: Map<string, string>; getItem(k: string): string | null; setItem(k: string, v: string): void } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
};

describe("the all-caps preference", () => {
  test("is kept as hand.allCaps, off by default", () => {
    const s = store();
    expect(readAllCaps(s)).toBe(false);
    writeAllCaps(s, true);
    expect(s.data.get(ALL_CAPS_KEY)).toBe("true");
    expect(readAllCaps(s)).toBe(true);
    writeAllCaps(s, false);
    expect(readAllCaps(s)).toBe(false);
    expect(readAllCaps(null)).toBe(false);
    expect(readAllCaps({ getItem: () => { throw new Error("no storage"); } })).toBe(false);
  });
});

describe("reading: large capitals are capitals, small ones small letters", () => {
  test("by size against the line's capital height", () => {
    const letters = [..."HELLO"].map((char, i) => ({ char, height: i === 0 ? 70 : 50 }));
    expect(foldCaps(letters, { ratio: 0.7, capHeight: 70 })).toBe("Hello");
  });

  test("by the two sizes the letters fall into, without guide lines", () => {
    const letters = [..."IS IT OK"].map((char) => ({ char, height: char === " " ? undefined : "IO".includes(char) ? 100 : 72 }));
    expect(foldCaps(letters, { ratio: 0.72 })).toBe("Is It Ok");
  });

  test("one size only, or no sizes: the reader's case stays", () => {
    expect(foldCaps([..."ABC"].map((char) => ({ char, height: 60 })))).toBe("ABC");
    expect(foldCaps([..."AbC"].map((char) => ({ char, height: undefined })))).toBe("AbC");
  });

  test("digits and signs are never changed", () => {
    expect(foldCaps([..."A1+b"].map((char) => ({ char, height: 10 })), { capHeight: 10 })).toBe("A1+B");
  });
});

describe("both ways: written in the caps hand, then read back", () => {
  test("Hello World, drawn with large and small capitals, reads as Hello World", () => {
    const caps = withScript(BUILTIN_HAND, { allCaps: true, own: [] });
    const w = write("Hello World", caps, { seed: 4, x: 10, y: 200, size: 100, settings: { jitterScale: 0.3 } });
    // The reader sees capitals of two sizes and says HELLO WORLD.
    expect(foldCapsFromInk("HELLO WORLD", w.strokes, { hand: caps })).toBe("Hello World");
  });

  test("a capital is drawn larger than a small letter of the same shape", () => {
    const caps = withScript(BUILTIN_HAND, { allCaps: true, own: [] });
    const h = (t: string): number => {
      const ys = write(t, caps, { seed: 1, size: 100, settings: { jitterScale: 0 } }).strokes.flatMap((s) => s.samples.map((q) => q.y));
      return Math.max(...ys) - Math.min(...ys);
    };
    expect(h("o") / h("O")).toBeCloseTo(smallRatio(caps), 1);
  });
});
