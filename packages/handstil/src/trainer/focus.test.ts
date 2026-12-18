import { describe, expect, test } from "bun:test";
import { focusTarget } from "./focus.ts";

const keys = (...k: string[]) => new Set(k);

describe("focus after a render", () => {
  test.each([
    ["focus still on its control: leave it", { was: "accept", kept: true, available: keys("accept") }, null],
    ["nothing of ours was focused: leave it", { was: null, kept: false, available: keys("pad") }, null],
    ["removed sample 2 of 3: the next sample's remove button, now at the same place", { was: "remove-1", kept: false, available: keys("remove-0", "remove-1", "pad") }, "remove-1"],
    ["removed the last sample: the writing box", { was: "remove-2", kept: false, available: keys("remove-0", "remove-1", "pad") }, "pad"],
    ["accept turned off after accepting: the writing box for the next letter", { was: "accept", kept: false, available: keys("redo", "pad") }, "pad"],
    ["blend turned off: add sample", { was: "blend", kept: false, available: keys("add", "pad") }, "add"],
    ["undo turned off: redo", { was: "undo", kept: false, available: keys("redo", "pad") }, "redo"],
    ["the held-sample question closed: the writing box", { was: "keep", kept: false, available: keys("add", "pad") }, "pad"],
    ["a rebuilt control comes back: focus it again", { was: "vary-all", kept: false, available: keys("vary-all", "pad") }, "vary-all"],
  ] as const)("%s", (_name, input, want) => {
    expect(focusTarget(input)).toBe(want);
  });
});
