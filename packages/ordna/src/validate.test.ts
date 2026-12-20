import { describe, expect, test } from "bun:test";
import { allowedBounds, contextOf, pageBounds, validateReply } from "./validate.ts";
import { page, stroke } from "./test-fixture.ts";
import type { Action, ActionOf, Reply, Shape } from "./vocabulary.ts";
import { LIMITS, parseRef } from "./vocabulary.ts";

// Compile-time: the types come from the tables.
export const typed: ActionOf<"move"> = { do: "move", items: ["section:a"], dx: 1, dy: 2 };
export const typedSection: ActionOf<"makeSection"> = { do: "makeSection", from: { x: 1, y: 2, w: 3, h: 4 } };
export const typedShape: Shape = { k: "arc", cx: 1, cy: 1, r: 2, start: 0, sweep: 1 };
// @ts-expect-error not an action
export const notAction: Action = { do: "nope" };
// @ts-expect-error dy is required
export const noDy: ActionOf<"move"> = { do: "move", items: ["x"], dx: 1 };
export const typedReply: Reply = { actions: [typed, typedSection] };

const R = { x: 10, y: 10, w: 100, h: 50 };
const ok = (a: unknown) => validateReply({ actions: [a] });

/** One good action of each kind, and wrong ones: the path refused and words of its reason. */
const TABLE: { name: string; good: unknown; bad: [unknown, string, string][] }[] = [
  {
    name: "move",
    good: { do: "move", items: ["section:r1", "group:g1"], dx: 10, dy: -5 },
    bad: [
      [{ do: "move", items: [], dx: 1, dy: 1 }, "actions[0].items", "1 to 200 items"],
      [{ do: "move", items: ["r1"], dx: 1, dy: 1 }, "actions[0].items[0]", "3 to 140 characters"],
      [{ do: "move", items: ["region-r1"], dx: 1, dy: 1 }, "actions[0].items[0]", "right form"],
      [{ do: "move", items: ["sections:r1"], dx: 1, dy: 1 }, "actions[0].items[0]", "right form"],
      [{ do: "move", items: ["section:r1"], dx: "1", dy: 1 }, "actions[0].dx", "number"],
      [{ do: "move", items: ["section:r1"], dx: 0, dy: 0 }, "actions[0]", "does nothing"],
      [{ do: "move", items: ["section:r1", "section:r1"], dx: 1, dy: 0 }, "actions[0].items[1]", "twice"],
      [{ do: "move", items: ["section:r1"], dx: 1 }, "actions[0].dy", "missing"],
    ],
  },
  {
    name: "resize",
    good: { do: "resize", section: "section:r1", rect: R },
    bad: [
      [{ do: "resize", section: "group:g1", rect: R }, "actions[0].section", "right form"],
      [{ do: "resize", section: "section:r1", rect: { ...R, w: -1 } }, "actions[0].rect.w", "from 0"],
      [{ do: "resize", section: "section:r1", rect: { x: 1, y: 2, w: 3 } }, "actions[0].rect.h", "missing"],
      [{ do: "resize", section: "section:r1", rect: { ...R, z: 1 } }, "actions[0].rect.z", "not a field"],
    ],
  },
  {
    name: "align",
    good: { do: "align", items: ["section:r1", "text:t1"], how: "left" },
    bad: [
      [{ do: "align", items: ["section:r1"], how: "left" }, "actions[0].items", "2 to 200"],
      [{ do: "align", items: ["section:r1", "section:r2"], how: "middle" }, "actions[0].how", "one of"],
    ],
  },
  {
    name: "distribute",
    good: { do: "distribute", items: ["section:r1", "section:r2", "section:r3"], how: "vertical" },
    bad: [[{ do: "distribute", items: ["section:r1", "section:r2"], how: "vertical" }, "actions[0].items", "3 to 200"]],
  },
  {
    name: "tidy",
    good: { do: "tidy", target: "group:g1", shapes: [{ k: "line", a: [0, 0], b: [10, 0] }, { k: "ellipse", cx: 5, cy: 5, rx: 3, ry: 2, rotation: 0 }], labels: [{ at: [0, 20], text: "$x^2$", size: 16 }] },
    bad: [
      [{ do: "tidy", target: "text:t1", shapes: [], labels: [] }, "actions[0].target", "right form"],
      [{ do: "tidy", target: "group:g1", shapes: [], labels: [] }, "actions[0]", "at least one shape"],
      [{ do: "tidy", target: "group:g1", shapes: [{ k: "star", a: [0, 0] }], labels: [] }, "actions[0].shapes[0].k", "one of"],
      [{ do: "tidy", target: "group:g1", shapes: [{ k: "line", a: [0], b: [1, 1] }], labels: [] }, "actions[0].shapes[0].a", "2 to 2"],
      [{ do: "tidy", target: "group:g1", shapes: [{ k: "rect", x: 0, y: 0, w: 0, h: 5 }], labels: [] }, "actions[0].shapes[0]", "use a line"],
      [{ do: "tidy", target: "group:g1", shapes: [{ k: "ellipse", cx: 0, cy: 0, rx: 0, ry: 5, rotation: 0 }], labels: [] }, "actions[0].shapes[0]", "both radii"],
      [{ do: "tidy", target: "group:g1", shapes: [{ k: "arc", cx: 0, cy: 0, r: 5, start: 0, sweep: 9 }], labels: [] }, "actions[0].shapes[0].sweep", "-7 to 7"],
      [{ do: "tidy", target: "group:g1", shapes: [], labels: [{ at: [0, 0], text: "", size: 10 }] }, "actions[0].labels[0].text", "1 to 500"],
    ],
  },
  {
    name: "editText",
    good: { do: "editText", section: "text:t1", as: "latex", value: "x^2 + 1" },
    bad: [
      [{ do: "editText", section: "section:r1", as: "lean", value: "x" }, "actions[0].as", "one of"],
      [{ do: "editText", section: "section:r1", as: "text", value: "x".repeat(LIMITS.text + 1) }, "actions[0].value", "0 to 20000"],
    ],
  },
  {
    name: "convert",
    good: { do: "convert", target: "group:g1", as: "auto" },
    bad: [[{ do: "convert", target: "portal:p1", as: "text" }, "actions[0].target", "right form"]],
  },
  {
    name: "makeSection",
    good: { do: "makeSection", from: R, title: "Proof" },
    bad: [
      [{ do: "makeSection", from: "section:r1" }, "actions[0].from", "right form"],
      [{ do: "makeSection", from: { x: 1 } }, "actions[0].from.y", "missing"],
      [{ do: "makeSection", from: 5 }, "actions[0].from", "text or an object"],
    ],
  },
  { name: "newPage", good: { do: "newPage", name: null }, bad: [[{ do: "newPage", name: "" }, "actions[0].name", "1 to 200"]] },
  {
    name: "fileInProject",
    good: { do: "fileInProject", page: "p1", project: "maths" },
    bad: [[{ do: "fileInProject", page: "P 1", project: "maths" }, "actions[0].page", "right form"]],
  },
  { name: "addText", good: { do: "addText", rect: R, text: "Note: $a+b$" }, bad: [[{ do: "addText", rect: R }, "actions[0].text", "missing"]] },
  {
    name: "addPortal",
    good: { do: "addPortal", from: { x: 1, y: 2 }, to: { page: "p2", x: 0, y: 0, region: "r9" }, label: "see the proof" },
    bad: [
      [{ do: "addPortal", from: { x: 1, y: 2 }, to: { x: 0, y: 0 } }, "actions[0].to.page", "missing"],
      [{ do: "addPortal", from: { x: 1, y: 2, region: "a b" }, to: { page: "p2", x: 0, y: 0 } }, "actions[0].from.region", "right form"],
    ],
  },
  { name: "say", good: { do: "say", text: "I lined up your three sections." }, bad: [[{ do: "say", text: "" }, "actions[0].text", "1 to 4000"]] },
  { name: "ask", good: { do: "ask", question: "Keep the arrows?" }, bad: [[{ do: "ask" }, "actions[0].question", "missing"]] },
];

describe("validation, action by action", () => {
  for (const row of TABLE) {
    test(row.name + ": the good one reads", () => {
      const r = ok(row.good);
      expect(r.ok ? [] : r.problems).toEqual([]);
    });
    for (const [bad, path, words] of row.bad) {
      test(row.name + ": refuses at " + path + " (" + words + ")", () => {
        const r = ok(bad);
        expect(r.ok).toBe(false);
        if (r.ok) return;
        const hit = r.problems.find((p) => p.path === path);
        expect(hit, JSON.stringify(r.problems)).toBeDefined();
        expect(hit!.reason).toContain(words);
      });
    }
  }

  test("every action of the vocabulary has a row", () => {
    expect(TABLE.map((r) => r.name).sort()).toEqual(["addPortal", "addText", "align", "ask", "convert", "distribute", "editText", "fileInProject", "makeSection", "move", "newPage", "resize", "say", "tidy"]);
  });

  test("an unknown action names the actions there are", () => {
    const r = ok({ do: "delete", ids: ["x"] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems[0]).toEqual({ path: "actions[0].do", reason: expect.stringContaining('"move"') });
  });

  test("null optional fields are dropped from what is read", () => {
    const r = ok({ do: "makeSection", from: R, title: null });
    expect(r.ok && r.reply.actions[0]).toEqual({ do: "makeSection", from: R });
  });
});

describe("what the schema cannot say: totals and places", () => {
  const line = { k: "line", a: [0, 0], b: [10, 10] };
  test("at most 400 shapes in a turn, across tidies", () => {
    const tidy = { do: "tidy", target: "group:g1", shapes: Array.from({ length: 300 }, () => line), labels: [] };
    const r = validateReply({ actions: [tidy, tidy] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems).toEqual([{ path: "actions", reason: "holds 600 shapes; a turn may hold at most 400" }]);
  });
  test("at most one question", () => {
    const r = validateReply({ actions: [{ do: "ask", question: "a?" }, { do: "ask", question: "b?" }] });
    expect(!r.ok && r.problems[0]!.reason).toContain("at most 1");
  });
  test("places off the page are refused with the bounds in the reason", () => {
    const view = page({ strokes: [stroke("s1", [[0, 0], [100, 100]])] });
    const ctx = contextOf(view);
    expect(pageBounds(view)).toEqual({ x: 0, y: 0, w: 100, h: 100 });
    expect(allowedBounds(view)).toEqual({ x: -1000, y: -1000, w: 2100, h: 2100 });
    const r = validateReply({ actions: [{ do: "addText", rect: { x: 5000, y: 0, w: 10, h: 10 }, text: "x" }] }, ctx);
    expect(!r.ok && r.problems[0]).toEqual({ path: "actions[0].rect", reason: expect.stringContaining("off the page") });
    expect(validateReply({ actions: [{ do: "addText", rect: { x: 50, y: 0, w: 10, h: 10 }, text: "x" }] }, ctx).ok).toBe(true);
    const far = validateReply({ actions: [{ do: "move", items: ["group:g1"], dx: 9000, dy: 0 }] }, ctx);
    expect(!far.ok && far.problems[0]!.reason).toContain("further than the page");
  });
  test("a portal's far end is checked only on this page", () => {
    const ctx = contextOf(page());
    const away = { do: "addPortal", from: { x: 1, y: 1 }, to: { page: "other", x: 99999, y: 0 } };
    expect(validateReply({ actions: [away] }, ctx).ok).toBe(true);
    expect(validateReply({ actions: [{ ...away, to: { page: "p1", x: 99999, y: 0 } }] }, ctx).ok).toBe(false);
  });
  test("parseRef", () => {
    expect(parseRef("group:g1.a")).toEqual({ kind: "group", id: "g1.a" });
    expect(parseRef("thing:x")).toBeNull();
    expect(parseRef("section:")).toBeNull();
  });
});
