import { describe, expect, test } from "bun:test";
import { MARKED_DOUBT_FLOOR, NOTE_LOWERED, NOTE_RAISED, settleDoubt } from "./doubt.ts";
import type { Block, DoubtMark } from "./reading.ts";

const mark: DoubtMark = { in: "latex", at: [0, 1], read: "x", alternatives: ["y"] };
const block = (extra: Partial<Block>): Block => ({ kind: "math", latex: "x", doubt: 0, doubts: [], ...extra });

describe("settleDoubt", () => {
  const cases: Array<[string, Partial<Block>, number, string | undefined]> = [
    ["sure and unmarked stays", {}, 0, undefined],
    ["doubt with a mark stays", { doubt: 0.4, doubts: [mark] }, 0.4, undefined],
    ["doubt with a reason stays", { doubt: 0.7, why: "smudged" }, 0.7, undefined],
    ["doubt with neither is lowered", { doubt: 0.6 }, 0, NOTE_LOWERED],
    ["a blank reason is no reason", { doubt: 0.6, why: "  " }, 0, NOTE_LOWERED],
    ["marks with no doubt are raised", { doubts: [mark] }, MARKED_DOUBT_FLOOR, NOTE_RAISED],
    ["marks with doubt under the floor are raised", { doubt: 0.05, doubts: [mark] }, MARKED_DOUBT_FLOOR, NOTE_RAISED],
    ["marks with doubt at the floor stay", { doubt: MARKED_DOUBT_FLOOR, doubts: [mark] }, MARKED_DOUBT_FLOOR, undefined],
    ["marks and a reason under the floor are raised", { doubt: 0, doubts: [mark], why: "faint" }, MARKED_DOUBT_FLOOR, NOTE_RAISED],
    ["a reason with no doubt stays at 0", { why: "faint" }, 0, undefined],
    ["full doubt with a reason stays", { doubt: 1, why: "unreadable" }, 1, undefined],
    ["full doubt with neither is lowered", { doubt: 1 }, 0, NOTE_LOWERED],
  ];
  for (const [name, extra, doubt, note] of cases) {
    test(name, () => {
      const b = settleDoubt(block(extra));
      expect(b.doubt).toBe(doubt);
      expect(b.notes).toEqual(note === undefined ? undefined : [note]);
    });
  }
  test("keeps earlier notes", () => {
    expect(settleDoubt(block({ doubt: 0.5, notes: ["a"] })).notes).toEqual(["a", NOTE_LOWERED]);
  });
});
