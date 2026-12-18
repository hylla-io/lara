import { describe, expect, test } from "bun:test";
import { createTrainer, step, type TrainerAction, type TrainerState } from "./state.ts";
import { joinProgress, loadTrainer, saveTrainer, splitProgress } from "./store.ts";
import { ell } from "./test-samples.ts";

const run = (s: TrainerState, ...actions: TrainerAction[]): TrainerState => actions.reduce(step, s);
const progressed = () =>
  run(createTrainer({ queue: ["l", "i"] }), ...[1, 2, 3].map((n): TrainerAction => ({ type: "add", sample: ell(n) })), { type: "accept" }, { type: "newSeed" });

describe("splitting progress from its hand", () => {
  test("the progress part holds no hand, and the hand part is the hand", () => {
    const s = progressed();
    const parts = splitProgress(saveTrainer(s));
    expect("hand" in JSON.parse(parts.progress)).toBe(false);
    expect(JSON.parse(parts.hand)).toEqual(JSON.parse(JSON.stringify(s.hand)));
    expect(parts.progress.length + parts.hand.length).toBeLessThan(saveTrainer(s).length + 16);
  });

  test("joining the parts gives the same text back", () => {
    const text = saveTrainer(progressed());
    expect(joinProgress(splitProgress(text))).toBe(text);
  });

  test("the joined progress loads to the same state", () => {
    const s = progressed();
    const back = loadTrainer(joinProgress(splitProgress(saveTrainer(s))));
    expect(back).toEqual(loadTrainer(saveTrainer(s)));
    expect(back.hand).toEqual(s.hand);
  });

  test("a progress part alone is refused with a hint, and a part with its own hand is refused", () => {
    const parts = splitProgress(saveTrainer(progressed()));
    expect(() => loadTrainer(parts.progress)).toThrow(/joinProgress/);
    expect(() => joinProgress({ hand: parts.hand, progress: saveTrainer(progressed()) })).toThrow(/hand/);
    expect(() => splitProgress("{")).toThrow(/valid JSON/);
    expect(() => joinProgress({ hand: "[]", progress: parts.progress })).toThrow(/hand: must be an object/);
  });
});
