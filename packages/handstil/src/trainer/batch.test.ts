import { describe, expect, test } from "bun:test";
import { DEFAULT_METRICS } from "../form.ts";
import { fromTraced, type TracedLetter } from "../traced.ts";
import { createTrainer, currentKey, entryOf, MAX_BATCH, step, type TrainerAction, type TrainerState } from "./state.ts";
import { loadTrainer, saveTrainer } from "./store.ts";
import { ell, scrawl } from "./test-samples.ts";

const run = (s: TrainerState, ...actions: TrainerAction[]): TrainerState => actions.reduce(step, s);
const start = () => createTrainer({ queue: ["i", "l", "alpha"] });
const photo = (seed: number) => ({ ...ell(seed), source: "photo" as const });

describe("adding a sample to a named letter", () => {
  test("goes to that letter and leaves the current one where it was", () => {
    const s = run(start(), { type: "addTo", key: "l", sample: photo(1) }, { type: "addTo", key: "l", sample: photo(2) });
    expect(currentKey(s)).toBe("i");
    expect(entryOf(s, "l").samples).toHaveLength(2);
    expect(entryOf(s, "i").samples).toHaveLength(0);
    expect(s.notice).toBe('Sample 2 of 3 of "l" added.');
  });

  test("finds a letter by the character it writes", () => {
    const s = step(start(), { type: "addTo", key: "α", sample: photo(1) });
    expect(entryOf(s, "alpha").samples).toHaveLength(1);
  });

  test("fits the named letter once it has enough", () => {
    const s = run(start(), ...[1, 2, 3].map((n): TrainerAction => ({ type: "addTo", key: "l", sample: photo(n) })));
    expect(entryOf(s, "l").status).toBe("fitted");
  });

  test("a letter not in the list is refused and nothing changes", () => {
    const s0 = start();
    const s = step(s0, { type: "addTo", key: "q", sample: photo(1) });
    expect(s.entries).toBe(s0.entries);
    expect(s.notice).toBe('Not added: "q" is not in the list.');
  });

  test("a slip for another letter is held under that letter's name, and keep adds it there", () => {
    const two = run(start(), { type: "addTo", key: "l", sample: ell(1) }, { type: "addTo", key: "l", sample: ell(2) });
    const held = step(two, { type: "addTo", key: "l", sample: scrawl() });
    expect(held.pending?.key).toBe("l");
    expect(held.notice).toStartWith('For "l": ');
    const kept = step(held, { type: "keepSlip" });
    expect(entryOf(kept, "l").samples).toHaveLength(3);
    expect(entryOf(kept, "i").samples).toHaveLength(0);
    expect(currentKey(kept)).toBe("i");
  });

  test("a full letter is refused with its name", () => {
    const s0 = createTrainer({ queue: ["i", "l"], rules: { maxSamples: 1 } });
    const s = run(s0, { type: "addTo", key: "l", sample: ell(1) }, { type: "addTo", key: "l", sample: ell(2) });
    expect(entryOf(s, "l").samples).toHaveLength(1);
    expect(s.notice).toBe('Not added: "l" has 1 samples, the most.');
  });
});

describe("adding many samples at once", () => {
  test("adds to every named letter and says so in one notice", () => {
    const s = step(start(), {
      type: "addMany",
      samples: [
        { key: "l", sample: photo(1) },
        { key: "i", sample: photo(2) },
        { key: "l", sample: photo(3) },
      ],
    });
    expect(entryOf(s, "l").samples).toHaveLength(2);
    expect(entryOf(s, "i").samples).toHaveLength(1);
    expect(s.notice).toBe('Added 3 samples to 2 letters: "l", "i".');
    expect(s.pending).toBeUndefined();
  });

  test("leaves out slips and unknown letters, naming them, unless told to keep slips", () => {
    const items = [
      { key: "l", sample: ell(1) },
      { key: "l", sample: ell(2) },
      { key: "l", sample: scrawl() },
      { key: "q", sample: ell(4) },
    ];
    const s = step(start(), { type: "addMany", samples: items });
    expect(entryOf(s, "l").samples).toHaveLength(2);
    expect(s.notice).toBe('Added 2 samples to "l". Left out 2: a sample of "l" far from the others; "q" is not in the list.');
    const kept = step(start(), { type: "addMany", samples: items, keepSlips: true });
    expect(entryOf(kept, "l").samples).toHaveLength(3);
  });

  test("an empty or oversized batch changes nothing", () => {
    const s0 = start();
    expect(step(s0, { type: "addMany", samples: [] }).notice).toBe("No samples to add.");
    const big = Array.from({ length: MAX_BATCH + 1 }, () => ({ key: "l", sample: ell(1) }));
    const s = step(s0, { type: "addMany", samples: big });
    expect(s.entries).toBe(s0.entries);
    expect(s.notice).toBe(`Not added: at most ${MAX_BATCH} samples at once.`);
  });

  test("takes fromTraced's samples as they come, marked as from a photo", () => {
    const pts = (shift: number) => Array.from({ length: 15 }, (_, i) => ({ x: 0.1 + shift + 0.004 * (1 - i / 14), y: 0.2 + (0.2 * i) / 14 }));
    const letter = (shift: number): TracedLetter => ({ char: "l", box: { x: 0.09 + shift, y: 0.2, width: 0.03, height: 0.2 }, strokes: [pts(shift)] });
    const traced = fromTraced([letter(0), letter(0.1), letter(0.2)], { imageSize: { width: 1000, height: 500 }, metrics: DEFAULT_METRICS });
    const s = step(start(), { type: "addMany", samples: traced.samples.map((t) => ({ key: t.char, sample: t.sample })) });
    expect(entryOf(s, "l").status).toBe("fitted");
    expect(entryOf(s, "l").samples.every((x) => x.source === "photo")).toBe(true);
  });
});

describe("a sample's source", () => {
  test("is kept through a save and a load", () => {
    const s = run(start(), { type: "addTo", key: "l", sample: photo(1) }, { type: "add", sample: ell(2) });
    const back = loadTrainer(saveTrainer(s));
    expect(entryOf(back, "l").samples[0]!.source).toBe("photo");
    expect(entryOf(back, "i").samples[0]!.source).toBeUndefined();
    expect(back.entries).toEqual(s.entries);
  });

  test("anything but pen or photo is refused on load, at that field", () => {
    const json = JSON.parse(saveTrainer(step(start(), { type: "add", sample: ell(1) })));
    json.entries.i.samples[0].source = "camera";
    expect(() => loadTrainer(JSON.stringify(json))).toThrow(/entries\.i\.samples\[0\]\.source/);
  });
});
