import { expect, test } from "bun:test";
import { invert } from "lara-yta";
import { answersOf, conversation, markOf, markOp, modelWords, parseAgentState, parseTurnReply, shapePath, shownChanges, stepBackTurns, turnCostWords } from "./agent-data.ts";

test("the History shows one line per event: a turn taken back is said by its undo line only", () => {
  const rows = [
    { by: "you" as const, text: "you wrote 2 strokes" },
    { by: "agent" as const, text: "agent tidied the triangle", turn: "t1", state: "undone" as const },
    { by: "you" as const, text: "you undid: agent tidied the triangle" },
    { by: "agent" as const, text: "agent did again: tidied the triangle", turn: "t2", state: "applied" as const },
  ];
  const shown = shownChanges(rows);
  expect(shown.map((s) => s.row.text)).toEqual(["you wrote 2 strokes", "you undid: agent tidied the triangle", "agent did again: tidied the triangle"]);
  // The index stays the row's place in the full list, for Go back to here.
  expect(shown.map((s) => s.index)).toEqual([0, 2, 3]);
  expect(stepBackTurns(rows, shown[2]!.index)).toEqual(["t2"]);
  expect(shownChanges([])).toEqual([]);
});

test("the agent's question gives its choices to tap, else Yes and No", () => {
  expect(answersOf("Should I tidy the drawing or line up the sections?")).toEqual(["Tidy the drawing", "Line up the sections"]);
  expect(answersOf("Which do you want: text, LaTeX or a graph?")).toEqual(["Text", "LaTeX", "A graph"]);
  expect(answersOf("Shall I convert it?")).toEqual(["Yes", "No"]);
  expect(answersOf("Is this about forces, energy, momentum, waves or heat?")).toEqual(["Yes", "No"]);
});

test("what a turn cost, in plain words", () => {
  expect(turnCostWords({ by: "rule" }, "reported")).toBe("Done by rule, with no model: no cost.");
  expect(turnCostWords({ by: "you" }, "reported")).toBe("Done on the page: no cost.");
  expect(turnCostWords({ by: "agent", cost: { usd: 0.0123, inputTokens: 1200, outputTokens: 300 } }, "list-price-subscription")).toBe("This turn cost about $0.01 at list price, on your subscription (1,500 tokens).");
  expect(turnCostWords({ by: "agent", cost: { inputTokens: 10, outputTokens: 5 } }, "reported")).toBe("Its cost was not reported (15 tokens).");
  expect(turnCostWords({ by: "agent" }, "reported")).toBe("Its cost was not reported.");
  expect(turnCostWords({ by: "agent", cost: { usd: 0.001 } }, "reported")).toBe("This turn cost under a cent.");
});

test("which model answers", () => {
  expect(modelWords({ on: true, who: "Claude Sonnet, through Claude Code" }, null)).toBe("Answers: Claude Sonnet, through Claude Code.");
  expect(modelWords({ on: false, reason: "No model." }, null)).toBe("No model.");
  expect(modelWords({ on: false }, "qwen3")).toBe("Answers: Qwen 3, on this device (the Mac is off).");
  // Off: the reason's first sentence only, its "by rule" said once elsewhere in the sheet; an id reads as a name.
  expect(modelWords({ on: false, reason: "No model is set up for the agent on your Mac. Tidy, Line these up and Make this a section still work, by rule." }, null)).toBe("No model is set up for the agent on your Mac.");
  expect(modelWords({ on: true, who: "qwen/qwen3.8-27b, through OpenRouter" }, null)).toBe("Answers: Qwen 3.8 27B, through OpenRouter.");
});

test("the state and a turn's answer read from JSON; what does not read is left out", () => {
  const s = parseAgentState({
    on: true,
    sends: "Sends …",
    costKind: "list-price-subscription",
    turns: [{ turn: "t1", state: "undone", by: "agent", request: "tidy", say: ["Done."], problems: [{ path: "a", reason: "b" }], redoable: true, cost: { usd: 0.1 } }, { nope: 1 }],
    changes: [{ by: "agent", text: "agent tidied the triangle", turn: "t1", state: "undone" }, { text: 4 }],
    neat: [{ id: "n1", rect: { x: 0, y: 0, w: 10, h: 10 }, cover: { strokeIds: ["s"] }, shapes: [{ k: "line", a: [0, 0], b: [5, 5] }, { k: "star" }], labels: [{ at: [1, 1], text: "$F$", size: 12 }], show: "ink", by: "rule" }, { id: "bad" }],
  })!;
  expect(s.turns).toHaveLength(1);
  expect(s.turns[0]).toMatchObject({ turn: "t1", state: "undone", redoable: true, cost: { usd: 0.1 } });
  expect(s.changes).toHaveLength(1);
  expect(s.neat[0]!.shapes).toHaveLength(1);
  expect(s.neat[0]!.show).toBe("ink");
  expect(parseAgentState({ on: "yes" })).toBeNull();
  expect(parseTurnReply({ ok: false, on: false, reason: "No model." })!.off).toBe("No model.");
  expect(parseTurnReply({ ok: true, turn: "t2", say: ["x"], convert: [{ region: "r1", want: "latex" }, { region: 3 }], model: "m", costKind: "reported" })!.convert).toEqual([{ region: "r1", want: "latex" }]);
});

test("stepping back takes back that turn and every later one still applied, newest first", () => {
  const rows = [
    { by: "you" as const, text: "you wrote 2 strokes" },
    { by: "agent" as const, text: "agent tidied", turn: "t1", state: "applied" as const },
    { by: "you" as const, text: "you moved section 1", turn: "t2", state: "undone" as const },
    { by: "agent" as const, text: "agent moved", turn: "t3", state: "applied" as const },
  ];
  expect(stepBackTurns(rows, 1)).toEqual(["t3", "t1"]);
  expect(stepBackTurns(rows, 3)).toEqual(["t3"]);
  expect(conversation([{ turn: "a", state: "applied", by: "you", say: [], problems: [], redoable: false }, { turn: "b", state: "applied", by: "agent", request: "hi", say: [], problems: [], redoable: false }]).map((t) => t.turn)).toEqual(["b"]);
});

test("a turn taken back and done again is one row in the conversation, with its one call's cost and its state now", () => {
  const tidy = { turn: "t1", state: "undone" as const, by: "agent" as const, model: "fake-agent", cost: { usd: 0.0123, inputTokens: 1800, outputTokens: 120 }, request: "Tidy this", say: ["Done."], problems: [], redoable: false };
  // Done again: a fresh turn, the same request, no call and so no cost.
  const again = { turn: "t2", state: "applied" as const, by: "agent" as const, model: "fake-agent", request: "Tidy this", say: ["Done."], problems: [], redoable: false, redoOf: "t1" };
  const ask = { turn: "t3", state: "applied" as const, by: "agent" as const, request: "Make it nicer", say: [], problems: [], redoable: false, cost: { usd: 0.01 } };
  const rows = conversation([tidy, again, ask]);
  expect(rows.map((t) => [t.turn, t.state, t.request])).toEqual([["t2", "applied", "Tidy this"], ["t3", "applied", "Make it nicer"]]);
  expect(turnCostWords(rows[0]!, "reported")).toBe("This turn cost about $0.01 (1,920 tokens).");
  // Taken back again: still one row, now taken back, and it can be done again.
  const backAgain = conversation([tidy, { ...again, state: "undone", redoable: true }]);
  expect(backAgain.map((t) => [t.turn, t.state, t.redoable])).toEqual([["t2", "undone", true]]);
  // Done a third time: the chain is followed to its first turn.
  expect(conversation([tidy, { ...again, state: "undone" }, { ...again, turn: "t4", redoOf: "t2" }]).map((t) => [t.turn, t.state])).toEqual([["t4", "applied"]]);
  // Only taken back: one row, as it is.
  expect(conversation([tidy]).map((t) => [t.turn, t.state])).toEqual([["t1", "undone"]]);
  // The first turn is no longer listed: the turn done again stands alone, and says it made no call.
  const alone = conversation([again]);
  expect(alone.map((t) => t.turn)).toEqual(["t2"]);
  expect(turnCostWords(alone[0]!, "reported")).toBe("Done again, with no new call: no cost.");
  // A call made and no cost reported is still said so.
  expect(turnCostWords({ by: "agent" }, "reported")).toBe("Its cost was not reported.");
  // redoOf is read from the state.
  expect(parseAgentState({ on: true, turns: [{ turn: "t2", state: "applied", by: "agent", redoOf: "t1" }] })!.turns[0]!.redoOf).toBe("t1");
});

test("a turn's mark is known on the way back and forth through the undo history", () => {
  const op = markOp("t9");
  expect(markOf(op)).toBe("t9");
  expect(markOf(invert(op))).toBe("t9");
  expect(markOf({ kind: "move", ids: ["s1"], dx: 1, dy: 0 })).toBeNull();
  expect(markOf({ kind: "add", strokes: [] })).toBeNull();
});

test("neat shapes as SVG paths", () => {
  expect(shapePath({ k: "line", a: [0, 0], b: [10, 5] })).toBe("M0 0 L10 5");
  expect(shapePath({ k: "polyline", points: [[0, 0], [10, 0], [5, 8]], closed: true })).toBe("M0 0 L10 0 L5 8 Z");
  expect(shapePath({ k: "rect", x: 1, y: 2, w: 3, h: 4 })).toBe("M1 2 h3 v4 h-3 Z");
  expect(shapePath({ k: "arrow", a: [0, 0], b: [100, 0], heads: "end" })).toMatch(/^M0 0 L100 0 M[\d.]+ -?[\d.]+ L100 0 L/);
  expect(shapePath({ k: "ellipse", cx: 0, cy: 0, rx: 10, ry: 5, rotation: 0 })).toContain("A10 5 0 1 1");
  expect(shapePath({ k: "arc", cx: 0, cy: 0, r: 10, start: 0, sweep: Math.PI / 2 })).toBe("M10 0 A10 10 0 0 1 0 10");
});
