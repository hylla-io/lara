import { describe, expect, test } from "bun:test";
import { apply, inverse, movedStroke } from "./apply.ts";
import { inkGroups } from "./cluster.ts";
import { KIND_AGENT_TURN, KIND_NEAT_SET, type OutEntry, projectView } from "./entries.ts";
import { boxOfXy } from "./geometry.ts";
import { letterPoints, linePoints, page, region, stroke } from "./test-fixture.ts";
import type { Action, Turn } from "./vocabulary.ts";
import type { PageView } from "./view.ts";

/** A page with loose ink, an ink section, a converted section, a text box and a portal. */
function scene(): PageView {
  return page({
    title: "Forces",
    visible: { x: 0, y: 0, w: 1000, h: 800 },
    strokes: [
      stroke("a0", letterPoints(0, 0, 20, 1)),
      stroke("a1", letterPoints(24, 0, 20, 2)),
      stroke("s1", linePoints([200, 10], [260, 10], 8)),
      stroke("s2", linePoints([200, 30], [260, 30], 8)),
      stroke("c1", letterPoints(400, 0, 20, 3)),
    ],
    regions: [
      region("r1", { x: 190, y: 0, w: 80, h: 40 }, ["s1", "s2"], { lasso: [[190, 0], [270, 0], [270, 40]] }),
      region("r2", { x: 390, y: 0, w: 60, h: 40 }, ["c1"], { state: "converted", result: { kind: "text", text: "F = ma", note: "kept" }, by: "reader", model: "reader-1" }),
      region("t1", { x: 0, y: 300, w: 200, h: 60 }, [], { state: "converted", result: { kind: "text", text: "Remember units" }, by: "person" }),
    ],
    portals: [{ id: "p1", from: { x: 230, y: 20, region: "r1" }, to: { page: "p2", x: 0, y: 0 }, by: "person" }],
    heads: { r2: ["e-r2-1"] },
    pages: [{ id: "p1", strokes: 5 }, { id: "p2", strokes: 0 }],
  });
}
const G = () => "group:" + inkGroups(scene())[0]!.id;
const turn = (actions: Action[], more: Partial<Turn> = {}): Turn => ({ id: "t1", page: "p1", actions, model: "test-model", ...more });

/** What the person sees, in a form two pages can be compared by. */
function seen(v: PageView) {
  return {
    strokes: [...v.strokes].map((s) => s.id + ":" + s.xy.join(",")).sort(),
    regions: [...v.regions].map((r) => JSON.stringify(r, Object.keys(r).sort())).sort(),
    portals: [...v.portals].map((p) => JSON.stringify(p)).sort(),
    neat: [...(v.neat ?? [])].map((n) => JSON.stringify(n)).sort(),
    pages: [...(v.pages ?? [])].map((p) => p.id).sort(),
  };
}
const payloads = (entries: readonly OutEntry[], kind: string) => entries.filter((e) => e.kind === kind).map((e) => e.payload as Record<string, unknown>);

interface Row {
  readonly name: string;
  readonly actions: () => Action[];
  readonly check: (after: PageView, entries: readonly OutEntry[]) => void;
  readonly intents?: number;
}

const ROWS: Row[] = [
  {
    name: "move a group: copies at the new place, originals hidden, nothing deleted",
    actions: () => [{ do: "move", items: [G()], dx: 100, dy: 50 }],
    check: (after, entries) => {
      expect(payloads(entries, "stroke.add").length).toBe(2);
      expect(payloads(entries, "stroke.hide")).toEqual([expect.objectContaining({ ids: ["a0", "a1"] })]);
      expect(after.strokes.map((s) => s.id)).not.toContain("a0");
      expect(after.hiddenStrokes!.map((s) => s.id)).toEqual(["a0", "a1"]);
      const moved = after.strokes.find((s) => s.id === "t1-k0")!;
      expect(boxOfXy(moved.xy)!.x).toBeCloseTo(boxOfXy(scene().strokes[0]!.xy)!.x + 100, 5);
    },
  },
  {
    name: "move a section: its frame, lasso, ink and the portal from it move together",
    actions: () => [{ do: "move", items: ["section:r1"], dx: 10, dy: 0 }],
    check: (after) => {
      const r1 = after.regions.find((r) => r.id === "r1")!;
      expect(r1.rect).toEqual({ x: 200, y: 0, w: 80, h: 40 });
      expect(r1.lasso![0]).toEqual([200, 0]);
      expect(r1.strokeIds).toEqual(["t1-k0", "t1-k1"]);
      expect(after.portals[0]!.from).toEqual({ x: 240, y: 20, region: "r1" });
    },
  },
  {
    name: "move a converted section with a loose stroke in one turn: the section, its hidden ink and the stroke move by the same delta",
    actions: () => [{ do: "move", items: ["section:r2", "stroke:a0"], dx: 30, dy: 40 }],
    check: (after, entries) => {
      const r2 = after.regions.find((r) => r.id === "r2")!;
      expect(r2.rect).toEqual({ x: 420, y: 40, w: 60, h: 40 });
      expect(r2.result).toEqual({ kind: "text", text: "F = ma", note: "kept" });
      // Its ink moved with it under a new id, still the section's own.
      expect(r2.strokeIds).toEqual([expect.stringMatching(/^t1-k/)]);
      const c1 = after.strokes.find((s) => s.id === r2.strokeIds[0])!;
      expect(boxOfXy(c1.xy)!.x).toBeCloseTo(boxOfXy(scene().strokes[4]!.xy)!.x + 30, 5);
      expect(boxOfXy(c1.xy)!.y).toBeCloseTo(boxOfXy(scene().strokes[4]!.xy)!.y + 40, 5);
      expect(payloads(entries, "stroke.hide")).toEqual([expect.objectContaining({ ids: expect.arrayContaining(["a0", "c1"]) })]);
      // The other stroke of a0's word stays where it was.
      expect(after.strokes.map((s) => s.id)).toContain("a1");
    },
  },
  {
    name: "resize a section: a new frame, the lasso scaled, the ink as it was",
    actions: () => [{ do: "resize", section: "section:r1", rect: { x: 190, y: 0, w: 160, h: 80 } }],
    check: (after) => {
      const r1 = after.regions.find((r) => r.id === "r1")!;
      expect(r1.rect.w).toBe(160);
      expect(r1.lasso![1]).toEqual([350, 0]);
      expect(r1.strokeIds).toEqual(["s1", "s2"]);
    },
  },
  {
    name: "align left: each item moves to the leftmost edge",
    actions: () => [{ do: "align", items: ["section:r1", "section:r2", "text:t1"], how: "left" }],
    check: (after) => {
      for (const id of ["r1", "r2", "t1"]) expect(after.regions.find((r) => r.id === id)!.rect.x).toBe(0);
    },
  },
  {
    name: "distribute horizontally: equal gaps, the ends stay",
    actions: () => [{ do: "distribute", items: ["section:r2", "text:t1", "section:r1"], how: "horizontal" }],
    check: (after) => {
      const r = (id: string) => after.regions.find((x) => x.id === id)!.rect;
      expect(r("t1").x).toBe(0);
      expect(r("r2").x).toBe(390);
      const gap1 = r("r1").x - (r("t1").x + r("t1").w);
      const gap2 = r("r2").x - (r("r1").x + r("r1").w);
      expect(gap1).toBeCloseTo(gap2, 5);
    },
  },
  {
    name: "tidy a section: a neat layer over the ink, which stays shown in the log",
    actions: () => [{ do: "tidy", target: "section:r1", shapes: [{ k: "line", a: [200, 10], b: [260, 10] }, { k: "line", a: [200, 30], b: [260, 30] }], labels: [{ at: [200, 40], text: "$F$", size: 12 }] }],
    check: (after, entries) => {
      expect(payloads(entries, "stroke.hide")).toEqual([]);
      expect(after.neat!.length).toBe(1);
      expect(after.neat![0]).toMatchObject({ id: "t1-n0", cover: { strokeIds: ["s1", "s2"], region: "r1" }, show: "neat", by: "agent", model: "test-model" });
      expect(after.strokes.map((s) => s.id)).toContain("s1");
    },
  },
  {
    name: "editText: a new converted result with the heads as its base",
    actions: () => [{ do: "editText", section: "section:r2", as: "latex", value: "F = m a" }],
    check: (after, entries) => {
      expect(payloads(entries, "canvas.region.state")[0]).toMatchObject({ region: "r2", state: "converted", result: { kind: "latex", latex: "F = m a", note: "kept" }, by: "reader", model: "test-model", base: ["e-r2-1"] });
      expect(after.regions.find((r) => r.id === "r2")!.result).toEqual({ kind: "latex", latex: "F = m a", note: "kept" });
    },
  },
  {
    name: "convert loose ink: a section is made around it and the host is asked to convert",
    actions: () => [{ do: "convert", target: G(), as: "latex" }],
    intents: 1,
    check: (after) => {
      const made = after.regions.find((r) => r.id === "t1-s0")!;
      expect([...made.strokeIds].sort()).toEqual(["a0", "a1"]);
      expect(made.state).toBe("ink");
    },
  },
  {
    name: "makeSection from a rectangle takes the loose strokes whose middle is inside",
    actions: () => [{ do: "makeSection", from: { x: -5, y: -5, w: 60, h: 40 }, title: "Start" }],
    check: (after) => {
      expect(after.regions.find((r) => r.id === "t1-s0")).toMatchObject({ strokeIds: ["a0", "a1"], title: "Start", rect: { x: -5, y: -5, w: 60, h: 40 } });
    },
  },
  {
    name: "newPage: page.create with a made id",
    actions: () => [{ do: "newPage", name: "Next" }],
    check: (_after, entries) => {
      expect(payloads(entries, "page.create")).toEqual([expect.objectContaining({ page: "t1-p0", title: "Next" })]);
    },
  },
  { name: "fileInProject: only an intent", actions: () => [{ do: "fileInProject", page: "p1", project: "physics" }], intents: 1, check: () => {} },
  {
    name: "addText: a region with no ink and a text result",
    actions: () => [{ do: "addText", rect: { x: 0, y: 500, w: 200, h: 40 }, text: "Units: $N$" }],
    check: (after) => {
      expect(after.regions.find((r) => r.id === "t1-t0")).toMatchObject({ strokeIds: [], state: "converted", result: { kind: "text", text: "Units: $N$" } });
    },
  },
  {
    name: "addPortal: by the agent",
    actions: () => [{ do: "addPortal", from: { x: 10, y: 10, region: "r1" }, to: { page: "p2", x: 0, y: 0 }, label: "next" }],
    check: (after) => {
      expect(after.portals.find((p) => p.id === "t1-l0")).toEqual({ id: "t1-l0", from: { x: 10, y: 10, region: "r1" }, to: { page: "p2", x: 0, y: 0 }, label: "next", by: "agent" });
    },
  },
  { name: "say and ask write no change but the record", actions: () => [{ do: "say", text: "Done." }, { do: "ask", question: "Keep it?" }], check: () => {} },
];

describe("apply and undo, action by action", () => {
  for (const row of ROWS) {
    test(row.name, () => {
      const before = scene();
      const res = apply(turn(row.actions()), before);
      expect(res.problems).toEqual([]);
      expect(res.intents.length).toBe(row.intents ?? 0);
      // One undo group: every entry carries it, and the record is last.
      for (const e of res.entries) expect((e.payload.meta as { group: string }).group).toBe("turn-t1");
      expect(res.entries.at(-1)!.kind).toBe(KIND_AGENT_TURN);
      const after = projectView(before, res.entries);
      row.check(after, res.entries);
      // Undo gives back the page as it was.
      const back = inverse(res.undo, after);
      expect(back.problems).toEqual([]);
      for (const e of back.entries) expect((e.payload.meta as { group: string }).group).toBe("turn-t1-undo");
      const undone = projectView(after, back.entries);
      const { pages: _p1, ...want } = seen(before);
      const { pages: _p2, ...got } = seen(undone);
      expect(got).toEqual(want);
      expect(undone.turns).toEqual([{ id: "t1", state: "undone" }]);
    });
  }

  test("newPage's undo removes the page while it is empty, and not once it has ink", () => {
    const before = scene();
    const res = apply(turn([{ do: "newPage" }]), before);
    const after = projectView(before, res.entries);
    expect(after.pages!.map((p) => p.id)).toContain("t1-p0");
    expect(inverse(res.undo, after).entries.map((e) => e.kind)).toEqual(["page.remove", KIND_AGENT_TURN]);
    const used: PageView = { ...after, pages: after.pages!.map((p) => (p.id === "t1-p0" ? { ...p, strokes: 3 } : p)) };
    const back = inverse(res.undo, used);
    expect(back.entries.map((e) => e.kind)).toEqual([KIND_AGENT_TURN]);
    expect(back.problems).toEqual([{ path: "page:t1-p0", reason: "was changed after the turn; it stays as it is" }]);
  });

  test("a turn of many actions is one record, and its undo takes all of it back", () => {
    const before = scene();
    const res = apply(
      turn([
        { do: "move", items: ["section:r1", G()], dx: 0, dy: 100 },
        { do: "tidy", target: "section:r1", shapes: [{ k: "line", a: [200, 110], b: [260, 110] }], labels: [] },
        { do: "move", items: ["section:r1"], dx: 50, dy: 0 },
        { do: "addText", rect: { x: 0, y: 600, w: 100, h: 30 }, text: "Hi" },
        { do: "say", text: "Moved and tidied." },
      ]),
      before,
    );
    expect(res.problems).toEqual([]);
    expect(payloads(res.entries, KIND_AGENT_TURN).length).toBe(1);
    const after = projectView(before, res.entries);
    // The second move took the ink of the first move's copies, and the neat layer along.
    expect(after.regions.find((r) => r.id === "r1")!.rect).toEqual({ x: 240, y: 100, w: 80, h: 40 });
    expect(after.neat![0]!.shapes[0]).toEqual({ k: "line", a: [250, 110], b: [310, 110] });
    expect(after.neat![0]!.cover.strokeIds).toEqual(["t1-k5", "t1-k6"]);
    const undone = projectView(after, inverse(res.undo, after).entries);
    const { pages: _a, ...want } = seen(before);
    const { pages: _b, ...got } = seen(undone);
    expect(got).toEqual(want);
    expect(res.reply).toEqual({ say: ["Moved and tidied."] });
  });

  test("the record holds the model, the cost, the request, what was said and the undo plan", () => {
    const res = apply(turn([{ do: "say", text: "Hello $x$" }], { request: "tidy up", cost: { usd: 0.002, inputTokens: 900, outputTokens: 40 } }), scene());
    expect(res.entries.at(-1)).toEqual({
      kind: KIND_AGENT_TURN,
      payload: { v: 1, page: "p1", turn: "t1", state: "applied", model: "test-model", cost: { usd: 0.002, inputTokens: 900, outputTokens: 40 }, request: "tidy up", say: ["Hello $x$"], undo: { turn: "t1", page: "p1", steps: [], intents: [] }, meta: { group: "turn-t1" } },
    });
  });
});

describe("idempotent, conflict-safe", () => {
  test("the same turn twice on the same page writes the same entries", () => {
    const actions: Action[] = [{ do: "move", items: [G(), "section:r1"], dx: 5, dy: 5 }, { do: "addText", rect: { x: 0, y: 0, w: 10, h: 10 }, text: "x" }];
    expect(apply(turn(actions), scene()).entries).toEqual(apply(turn(actions), scene()).entries);
  });

  test("a turn already on the page writes nothing", () => {
    const before = scene();
    const res = apply(turn([{ do: "addText", rect: { x: 0, y: 0, w: 10, h: 10 }, text: "x" }]), before);
    const after = projectView(before, res.entries);
    const again = apply(turn([{ do: "addText", rect: { x: 0, y: 0, w: 10, h: 10 }, text: "x" }]), after);
    expect(again.entries).toEqual([]);
    expect(again.already).toBe(true);
    // And the entries folded twice change nothing more.
    expect(seen(projectView(after, res.entries))).toEqual(seen(after));
  });

  test("an undo already done writes nothing", () => {
    const before = scene();
    const res = apply(turn([{ do: "addText", rect: { x: 0, y: 0, w: 10, h: 10 }, text: "x" }]), before);
    const after = projectView(before, res.entries);
    const undone = projectView(after, inverse(res.undo, after).entries);
    expect(inverse(res.undo, undone)).toMatchObject({ entries: [], already: true });
  });

  test("ids gone since the page was described are skipped and named; the rest is done", () => {
    const res = apply(
      turn([
        { do: "move", items: ["section:gone", "group:gnope", "section:r1"], dx: 5, dy: 0 },
        { do: "editText", section: "section:r1", as: "text", value: "x" },
        { do: "tidy", target: "group:gnope", shapes: [{ k: "line", a: [0, 0], b: [1, 1] }], labels: [] },
        { do: "addPortal", from: { x: 0, y: 0, region: "gone" }, to: { page: "p2", x: 0, y: 0 } },
      ]),
      scene(),
    );
    expect(res.problems).toEqual([
      { path: "actions[0].items[0]", reason: "section:gone is not on the page now; skipped" },
      { path: "actions[0].items[1]", reason: "group:gnope is not on the page now (the ink changed since the page was described); skipped" },
      { path: "actions[1]", reason: "section:r1 has no text or LaTeX to edit yet; convert it first. Skipped" },
      { path: "actions[2].target", reason: "group:gnope is not on the page now (the ink changed since the page was described); skipped" },
      { path: "actions[3].from.region", reason: "section:gone is not on the page now; skipped" },
    ]);
    expect(payloads(res.entries, "canvas.region.set").map((p) => (p.region as { id: string }).id)).toEqual(["r1"]);
    expect(payloads(res.entries, KIND_AGENT_TURN)[0]!.problems).toEqual(res.problems);
  });

  test("undo leaves alone what the person changed since, and says so", () => {
    const before = scene();
    const res = apply(turn([{ do: "move", items: ["section:r1"], dx: 10, dy: 0 }, { do: "addText", rect: { x: 0, y: 600, w: 50, h: 20 }, text: "x" }]), before);
    const after = projectView(before, res.entries);
    // The person moves r1 again by hand.
    const r1 = after.regions.find((r) => r.id === "r1")!;
    const changed = projectView(after, [{ kind: "canvas.region.set", payload: { v: 1, page: "p1", region: { id: "r1", rect: { ...r1.rect, x: 999 }, strokeIds: r1.strokeIds } } }]);
    const back = inverse(res.undo, changed);
    expect(back.problems).toEqual([{ path: "region:r1", reason: "was changed after the turn; it stays as it is" }]);
    const undone = projectView(changed, back.entries);
    expect(undone.regions.find((r) => r.id === "r1")!.rect.x).toBe(999);
    expect(undone.regions.find((r) => r.id === "t1-t0")).toBeUndefined();
  });

  test("a turn that does not read writes nothing and says why", () => {
    const bad = apply(turn([{ do: "move", items: [], dx: 1, dy: 1 } as unknown as Action]), scene());
    expect(bad.entries).toEqual([]);
    expect(bad.problems[0]!.path).toBe("actions[0].items");
    expect(apply(turn([{ do: "say", text: "x" }], { id: "Bad Id" }), scene()).problems[0]!.path).toBe("turn.id");
    expect(apply(turn([{ do: "say", text: "x" }], { page: "other" }), scene()).problems[0]!.path).toBe("turn.page");
  });

  test("a tidy whose shapes are far from its ink is refused", () => {
    const res = apply(turn([{ do: "tidy", target: "section:r1", shapes: [{ k: "line", a: [900, 700], b: [950, 700] }], labels: [] }]), scene());
    expect(res.problems[0]!.reason).toContain("not where the ink");
    expect(payloads(res.entries, KIND_NEAT_SET)).toEqual([]);
  });

  test("a second tidy of the same section replaces its neat layer, and undo brings the first back", () => {
    const before = scene();
    const first = apply(turn([{ do: "tidy", target: "section:r1", shapes: [{ k: "line", a: [200, 10], b: [260, 10] }], labels: [] }]), before);
    const mid = projectView(before, first.entries);
    const second = apply(turn([{ do: "tidy", target: "section:r1", shapes: [{ k: "rect", x: 200, y: 5, w: 60, h: 30 }], labels: [] }], { id: "t2" }), mid);
    const after = projectView(mid, second.entries);
    expect(after.neat!.map((n) => n.id)).toEqual(["t1-n0"]);
    expect(after.neat![0]!.shapes[0]!.k).toBe("rect");
    const back = projectView(after, inverse(second.undo, after).entries);
    expect(back.neat![0]!.shapes[0]!.k).toBe("line");
  });

  test("an agent text can be marked by agent once lara-delat takes it; meta.group can be left out", () => {
    const res = apply(turn([{ do: "addText", rect: { x: 0, y: 0, w: 10, h: 10 }, text: "x" }]), scene(), { agentBy: "agent", groupInMeta: false });
    expect(payloads(res.entries, "canvas.region.state")[0]).toEqual({ v: 1, page: "p1", region: "t1-t0", state: "converted", result: { kind: "text", text: "x" }, by: "agent" });
  });
});

describe("moving a stroke", () => {
  test("a clean stroke's shape and the ink as written move with it, under new ids", () => {
    const s = { ...stroke("c", [[0, 0], [10, 0]]), v: 2, shape: { kind: "line", from: { x: 0, y: 0 }, to: { x: 10, y: 0 } }, written: { id: "w", xy: [0, 1, 10, 1], t: [0, 8], p: [0.5, 0.5] } };
    const m = movedStroke(s, 5, 2, "c2");
    expect(m.id).toBe("c2");
    expect(m.xy).toEqual([5, 2, 15, 2]);
    expect(m.shape).toEqual({ kind: "line", from: { x: 5, y: 2 }, to: { x: 15, y: 2 } });
    expect(m.written).toEqual({ id: "c2-w", xy: [5, 3, 15, 3], t: [0, 8], p: [0.5, 0.5] });
    expect(m.t).toEqual((s as Record<string, unknown>).t);
  });
});

describe("a stroke reference", () => {
  test("to a stroke no longer on the page is skipped with a reason, and moves nothing", () => {
    const res = apply(turn([{ do: "move", items: ["stroke:nope"], dx: 1, dy: 1 }]), scene());
    expect(res.problems).toEqual([{ path: "actions[0].items[0]", reason: "stroke:nope is not on the page now; skipped" }]);
    expect(payloads(res.entries, "stroke.add").length).toBe(0);
  });
});
