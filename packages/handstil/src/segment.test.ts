import { describe, expect, test } from "bun:test";
import { BUILTIN_HAND } from "./builtin.ts";
import type { Stroke } from "./linje.ts";
import { fitSpacing, pieceStrokes, segmentWriting } from "./segment.ts";
import { write } from "./write.ts";

const SIZE = 100;
const BASE = 200;
const guides = { baseline: BASE, xHeight: BUILTIN_HAND.metrics.xHeight * SIZE };

function written(text: string, settings: Record<string, unknown> = {}, size = SIZE) {
  return write(text, BUILTIN_HAND, { seed: 7, x: 20, y: BASE, size, settings: { jitterScale: 0.5, ...settings } });
}

/** The character each stroke was drawn for, by the ink box its middle falls in. */
function owners(w: ReturnType<typeof written>): number[] {
  return w.strokes.map((s) => {
    const xs = s.samples.map((q) => q.x);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const box = w.boxes.find((b) => b.ink && cx >= b.ink.minX - 1 && cx <= b.ink.maxX + 1);
    return box ? box.index : -1;
  });
}

describe("segmentWriting", () => {
  test("a word in separate letters: one sure piece per letter, each holding its own strokes", () => {
    const w = written("jump");
    const seg = segmentWriting({ text: "jump", strokes: w.strokes, guides });
    expect(seg.letters.map((l) => l.char).join("")).toBe("jump");
    expect(seg.unsure).toEqual([]);
    expect(seg.letters.every((l) => l.sure)).toBe(true);
    const own = owners(w);
    for (const l of seg.letters) for (const i of l.strokes) expect(own[i]).toBe(l.at);
  });

  test("dots and bars stay with their letter: mini and tilt", () => {
    for (const text of ["mini", "tilt"]) {
      const w = written(text);
      const seg = segmentWriting({ text, strokes: w.strokes, guides });
      expect(seg.letters.map((l) => l.char).join("")).toBe(text);
      expect(seg.unsure).toEqual([]);
      expect(seg.letters.flatMap((l) => l.strokes).sort((a, b) => a - b)).toEqual(w.strokes.map((_, i) => i));
    }
  });

  test("a line of words: word breaks fall on the prompt's spaces, and spacing is measured", () => {
    const text = "the lazy dog";
    const w = written(text, { wordGap: 0.5 });
    const seg = segmentWriting({ text, strokes: w.strokes, guides });
    expect(seg.letters.map((l) => l.char).join("")).toBe("thelazydog");
    expect(seg.letters.map((l) => l.word)).toEqual([0, 0, 0, 1, 1, 1, 1, 2, 2, 2]);
    expect(seg.unsure).toEqual([]);
    expect(seg.spacing.letterGaps.length).toBeGreaterThanOrEqual(5);
    expect(seg.spacing.wordGaps.length).toBe(2);
    expect(Math.min(...seg.spacing.wordGaps)).toBeGreaterThan(Math.max(...seg.spacing.letterGaps));
  });

  test("two letters run together into one stroke are unsure, in plain words", () => {
    const w = written("barn");
    const own = owners(w);
    const r = w.strokes.filter((_, i) => own[i] === 2);
    const n = w.strokes.filter((_, i) => own[i] === 3);
    const joined: Stroke = { meta: r[0]!.meta, samples: [...r.flatMap((s) => s.samples), ...n.flatMap((s) => s.samples)] };
    const strokes = [...w.strokes.filter((_, i) => (own[i] ?? -1) < 2), joined];
    const seg = segmentWriting({ text: "barn", strokes, guides });
    expect(seg.letters.map((l) => l.char).join("")).toBe("ba");
    expect(seg.unsure).toEqual([{ chars: ["r", "n"], words: "I could not tell your r from your n." }]);
  });

  test("a letter that does not sit where it should is asked for again", () => {
    const w = written("go");
    const own = owners(w);
    // The g lifted off its descender: written above the baseline.
    const strokes = w.strokes.map((s, i) => (own[i] === 0 ? { ...s, samples: s.samples.map((q) => ({ ...q, y: q.y - 40 })) } : s));
    const seg = segmentWriting({ text: "go", strokes, guides });
    expect(seg.unsure.map((u) => u.chars)).toEqual([["g"]]);
    expect(seg.letters.find((l) => l.char === "g")?.sure).toBe(false);
    expect(seg.letters.find((l) => l.char === "o")?.sure).toBe(true);
  });

  test("all caps: capitals written to the x-height are this writer's small letters", () => {
    const small = BUILTIN_HAND.metrics.xHeight / BUILTIN_HAND.metrics.capHeight;
    const w = written("JUMP", {}, SIZE * small);
    const seg = segmentWriting({ text: "jump", strokes: w.strokes, guides, mode: "caps" });
    expect(seg.unsure).toEqual([]);
    expect(seg.letters.map((l) => l.char).join("")).toBe("jump");
    // The same writing read as ordinary small letters puts j and p in the wrong place.
    expect(segmentWriting({ text: "jump", strokes: w.strokes, guides }).unsure.length).toBeGreaterThan(0);
  });

  test("nothing written: every letter is asked for", () => {
    const seg = segmentWriting({ text: "ab", strokes: [], guides });
    expect(seg.letters).toEqual([]);
    expect(seg.unsure[0]?.chars).toEqual(["a", "b"]);
  });

  test("pieceStrokes gives the letter's strokes", () => {
    const w = written("it");
    const seg = segmentWriting({ text: "it", strokes: w.strokes, guides });
    expect(pieceStrokes(w.strokes, seg.letters[0]!).length).toBe(seg.letters[0]!.strokes.length);
  });
});

describe("fitSpacing", () => {
  test("the gaps a hand was written with come back from its lines", () => {
    const lines = ["the quick brown fox", "jumps over the lazy dog", "pack my box with five"];
    const samples = lines.map((text) => segmentWriting({ text, strokes: written(text, { letterGap: 0.1, wordGap: 0.45, jitterScale: 0 }).strokes, guides }).spacing);
    const fit = fitSpacing(samples);
    expect(fit.letterGap).toBeGreaterThan(0.02);
    expect(fit.letterGap).toBeLessThan(0.25);
    expect(fit.wordGap).toBeGreaterThan(0.25);
    expect(fit.wordGap).toBeLessThan(0.7);
    expect(fit.counts.wordGaps).toBeGreaterThanOrEqual(9);
    expect(fit.slant).toBeGreaterThan(0);
  });

  test("too few measures leave a value alone", () => {
    expect(fitSpacing([{ letterGaps: [0.1, 0.2], wordGaps: [], bottoms: [], heights: [], slant: undefined }])).toEqual({
      counts: { letterGaps: 2, wordGaps: 0, bottoms: 0, heights: 0, slants: 0 },
    });
  });
});
