import { describe, expect, test } from "bun:test";
import { changeOf, readChange } from "./kinds.ts";
import type { Entry, Json } from "./entry.ts";
import type { LoggedEntry } from "./conflicts.ts";
import { changesForModel, coveredInk, describeActions, directionWords, distanceWords, drawingName, foldChanges, foldNeat, foldTurns } from "./agent.ts";
import { ContractError } from "./entry.ts";

const layer = (id: string, more: Record<string, Json> = {}): Record<string, Json> => ({
  id,
  rect: { x: 0, y: 0, w: 100, h: 100 },
  cover: { strokeIds: ["s1"] },
  shapes: [{ k: "polyline", points: [[0, 0], [100, 0], [50, 90]], closed: true }],
  labels: [{ at: [10, 10], text: "$F$", size: 16 }],
  show: "neat",
  by: "agent",
  model: "claude",
  ...more,
});

let seq = 0;
const logged = (kind: string, payload: Record<string, Json>, time = ++seq): LoggedEntry => ({ at: seq, entry: { id: "e" + seq, device: "mac-page", seq, time, kind, payload: { v: 1, ...payload } as Json } as Entry });

describe("the agent's kinds", () => {
  test("meta.group is taken, and checked", () => {
    const c = readChange("stroke.hide", { v: 1, page: "p1", ids: ["a"], meta: { seen: "c1", group: "turn-t1" } });
    expect(c.meta).toEqual({ seen: "c1", group: "turn-t1" });
    expect(() => readChange("stroke.hide", { v: 1, page: "p1", ids: ["a"], meta: { group: "Turn 1" } })).toThrow(ContractError);
    expect(() => readChange("stroke.hide", { v: 1, page: "p1", ids: ["a"], meta: { other: 1 } })).toThrow("unknown key other");
  });

  test("canvas.neat.set reads a layer within ordna's limits", () => {
    const c = readChange("canvas.neat.set", { v: 1, page: "p1", neat: layer("n1") });
    expect(c.kind === "canvas.neat.set" && c.neat.shapes.length).toBe(1);
    const cases: [string, Record<string, Json>][] = [
      ["show", { show: "half" }],
      ["by", { by: "person" }],
      ["model with rule", { by: "rule" }],
      ["a shape kind", { shapes: [{ k: "star" }] }],
      ["an angle", { shapes: [{ k: "arc", cx: 0, cy: 0, r: 5, start: 0, sweep: 9 }] }],
      ["a label size", { labels: [{ at: [0, 0], text: "x", size: 1 }] }],
      ["too many shapes", { shapes: Array.from({ length: 401 }, () => ({ k: "line", a: [0, 0], b: [1, 1] })) }],
    ];
    for (const [what, more] of cases) expect(() => readChange("canvas.neat.set", { v: 1, page: "p1", neat: layer("n1", more) }), what).toThrow(ContractError);
  });

  test("agent.turn reads its record; an undone record carries no plan", () => {
    const ok = readChange("agent.turn", { v: 1, page: "p1", turn: "t1", state: "applied", model: "m", cost: { usd: 0.01, inputTokens: 10, outputTokens: 5 }, say: ["Done."], undo: { turn: "t1", page: "p1", steps: [], intents: [] }, actions: [{ do: "say", text: "Done." }], meta: { group: "turn-t1" } });
    expect(ok.kind === "agent.turn" && ok.say).toEqual(["Done."]);
    expect(() => readChange("agent.turn", { v: 1, page: "p1", turn: "t1", state: "undone", undo: { turn: "t1", page: "p1", steps: [], intents: [] } })).toThrow("no plan");
    expect(() => readChange("agent.turn", { v: 1, page: "p1", turn: "T1", state: "applied" })).toThrow("turn must be");
    expect(() => readChange("agent.turn", { v: 1, page: "p1", turn: "t1", state: "applied", undo: { turn: "t2", page: "p1", steps: [], intents: [] } })).toThrow("own id");
  });

  test("a result written by the agent keeps its model", () => {
    const c = readChange("canvas.region.state", { v: 1, page: "p1", region: "r1", state: "converted", result: { kind: "text", text: "hi" }, by: "agent", model: "m" });
    expect(c.kind === "canvas.region.state" && c.by).toBe("agent");
    expect(() => readChange("canvas.region.state", { v: 1, page: "p1", region: "r1", state: "converted", result: { kind: "text", text: "hi" }, by: "person", model: "m" })).toThrow(ContractError);
  });

  test("changeOf names the new kinds' targets", () => {
    const e = logged("canvas.neat.remove", { page: "p1", neat: "n1" }).entry;
    expect(changeOf(e)?.kind).toBe("canvas.neat.remove");
  });
});

describe("the folds", () => {
  test("foldNeat: set makes or replaces, remove ends the id for good", () => {
    const entries = [
      logged("canvas.neat.set", { page: "p1", neat: layer("n1") }),
      logged("canvas.neat.set", { page: "p1", neat: layer("n2") }),
      logged("canvas.neat.set", { page: "p1", neat: layer("n1", { show: "ink" }) }),
      logged("canvas.neat.remove", { page: "p1", neat: "n2" }),
      logged("canvas.neat.set", { page: "p1", neat: layer("n2") }),
      logged("canvas.neat.set", { page: "p2", neat: layer("n3") }),
    ];
    const neat = foldNeat(entries, "p1");
    expect(neat.map((n) => [n.id, n.show])).toEqual([["n1", "ink"]]);
    expect([...coveredInk(neat)]).toEqual([]);
    expect([...coveredInk([{ ...neat[0]!, show: "neat" }])]).toEqual(["s1"]);
  });

  test("foldTurns keeps the first applied record and the last state", () => {
    const rec = { page: "p1", turn: "t1", state: "applied", model: "m", request: "tidy", undo: { turn: "t1", page: "p1", steps: [], intents: [] }, actions: [{ do: "say", text: "ok" }] };
    const entries = [logged("agent.turn", rec), logged("agent.turn", { page: "p1", turn: "t1", state: "undone" }), logged("agent.turn", { page: "p1", turn: "t9", state: "undone" })];
    const turns = foldTurns(entries, "p1");
    expect(turns.map((t) => [t.turn, t.state, t.by, t.request])).toEqual([["t1", "undone", "agent", "tidy"]]);
  });
});

describe("the change history", () => {
  const stroke = (id: string): Record<string, Json> => ({ v: 1, id, tool: "pen", color: "#222", baseWidth: 2, seed: 1, device: "pencil", xy: [0, 0, 10, 10], t: [0, 8], p: [0.5, 0.5] });
  const region = (id: string, x: number, more: Record<string, Json> = {}): Record<string, Json> => ({ page: "p1", region: { id, rect: { x, y: 0, w: 50, h: 40 }, strokeIds: ["a"], ...more } });

  test("says what changed, by whom, newest last", () => {
    const entries = [
      logged("stroke.add", { page: "p1", stroke: stroke("a") }),
      logged("stroke.add", { page: "p1", stroke: stroke("b") }),
      logged("canvas.region.set", region("r1", 0)),
      logged("canvas.region.set", region("r2", 300)),
      logged("canvas.region.set", region("r1", 120)),
      logged("canvas.region.state", { page: "p1", region: "r2", state: "converting", want: "latex", image: { blob: "a".repeat(64), width: 10, height: 10 } }),
      logged("stroke.hide", { page: "p1", ids: ["b"] }),
      logged("stroke.add", { page: "p1", stroke: stroke("c") }),
      logged("stroke.hide", { page: "p1", ids: ["c"] }),
      logged("agent.turn", { page: "p1", turn: "t1", state: "applied", model: "claude", request: "tidy", undo: { turn: "t1", page: "p1", steps: [], intents: [] }, actions: [{ do: "tidy", target: "section:r1", shapes: [{ k: "polyline", points: [[0, 0], [10, 0], [5, 9]], closed: true }], labels: [] }] }),
      logged("canvas.region.set", { ...region("r1", 999), meta: { group: "turn-t1" } }),
      logged("agent.turn", { page: "p1", turn: "t1", state: "undone", meta: { group: "turn-t1-undo" } }),
    ];
    const lines = foldChanges(entries, "p1");
    expect(lines.map((l) => l.text)).toEqual([
      "you wrote 2 strokes",
      "you marked section 1",
      "you marked section 2",
      "you moved section 1 to the right",
      "you converted section 2 to LaTeX",
      "you moved a stroke",
      "you erased a stroke",
      "agent tidied the triangle in section 1",
      "you undid: agent tidied the triangle in section 1",
    ]);
    expect(lines[7]!.state).toBe("undone");
    expect(lines[7]!.turn).toBe("t1");
    const told = changesForModel(lines, 200);
    expect(told.at(-1)).toBe("- you undid: agent tidied the triangle in section 1 [section:r1]");
    expect(told.join("\n").length).toBeLessThanOrEqual(200);
    expect(changesForModel(lines, 10)).toEqual([]);
    // The agent is told how far: it acts by numbers ("put it back").
    expect(lines[3]!.exact).toBe("you moved section 1 right 120");
    expect(changesForModel(lines, 2000)).toContain("- you moved section 1 right 120 [section:r1]");
  });

  test("a move is said in words a person says; the agent's lines keep the distance, taken back too", () => {
    const entries = [
      logged("stroke.add", { page: "p1", stroke: stroke("a") }),
      logged("canvas.region.set", region("r1", 0)),
      logged("agent.turn", { page: "p1", turn: "t1", state: "applied", model: "claude", request: "move it", undo: { turn: "t1", page: "p1", steps: [], intents: [] }, actions: [{ do: "move", items: ["section:r1"], dx: -160, dy: 40 }] }),
      logged("agent.turn", { page: "p1", turn: "t1", state: "undone", meta: { group: "turn-t1-undo" } }),
    ];
    const lines = foldChanges(entries, "p1");
    expect(lines.slice(-2).map((l) => l.text)).toEqual(["agent moved section 1 down and to the left", "you undid: agent moved section 1 down and to the left"]);
    for (const l of lines) expect(l.text).not.toMatch(/\d{2,}/);
    expect(changesForModel(lines, 2000).slice(-2)).toEqual(["- agent moved section 1 left 160 and down 40 (undone) [section:r1]", "- you undid: agent moved section 1 left 160 and down 40 [section:r1]"]);
  });

  test("words", () => {
    expect(directionWords(120, 0)).toBe("to the right");
    expect(directionWords(-120, 0)).toBe("to the left");
    expect(directionWords(0, -40)).toBe("up");
    expect(directionWords(0.3, 60)).toBe("down");
    expect(directionWords(-4.4, -30)).toBe("up and to the left");
    expect(directionWords(0.2, -0.4)).toBe("");
    // Words a person says: never a count of pixels.
    expect(directionWords(160, 0)).not.toMatch(/\d/);
    expect(drawingName([{ k: "ellipse", cx: 0, cy: 0, rx: 10, ry: 10.5, rotation: 0 }])).toBe("circle");
    expect(drawingName([{ k: "polyline", points: [[0, 0], [1, 0], [1, 1], [0, 1]], closed: true }])).toBe("four-sided shape");
    expect(drawingName([{ k: "line", a: [0, 0], b: [1, 1] }, { k: "line", a: [0, 0], b: [1, 1] }])).toBe("drawing of 2 shapes");
    const names = { section: (id: string) => (id === "r2" ? "section 2" : "a section") };
    expect(describeActions([{ do: "move", items: ["section:r2"], dx: 0, dy: -40 }, { do: "convert", target: "section:r2", as: "latex" }, { do: "say", text: "x" }], names)).toBe("moved section 2 up and converted section 2 to LaTeX");
    expect(describeActions([{ do: "move", items: ["section:r2"], dx: 0, dy: -40 }], names, true)).toBe("moved section 2 up 40");
    expect(distanceWords(-4.4, -30)).toBe("left 4 and up 30");
  });
});
