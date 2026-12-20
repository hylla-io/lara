import { expect, test } from "bun:test";
import { apply, inverse } from "./apply.ts";
import { projectView } from "./entries.ts";
import { fromToolCalls, parse, replySchema, toolDefinitions } from "./model.ts";
import { letterPoints, linePoints, page, region, stroke } from "./test-fixture.ts";
import type { Action, Turn } from "./vocabulary.ts";
import type { PageView } from "./view.ts";

const IMG = { blob: "a".repeat(64), width: 40, height: 20 };
/** A converted section kept as a picture (with its hidden ink), a converted text section with a portal from it, loose ink. */
function scene(): PageView {
  return page({
    visible: { x: 0, y: 0, w: 1000, h: 800 },
    strokes: [stroke("s1", linePoints([200, 10], [260, 10], 8)), stroke("s2", linePoints([200, 30], [260, 30], 8)), stroke("c1", letterPoints(400, 0, 20, 3)), stroke("l1", letterPoints(0, 0, 20, 1))],
    regions: [
      region("r1", { x: 190, y: 0, w: 80, h: 40 }, ["s1", "s2"], { state: "converted", result: { kind: "image" }, image: IMG, by: "reader", keepInk: true }),
      region("r2", { x: 390, y: 0, w: 60, h: 40 }, ["c1"], { state: "converted", result: { kind: "text", text: "F = ma" }, by: "reader", model: "m1" }),
    ],
    portals: [{ id: "p1", from: { x: 420, y: 20, region: "r2" }, to: { page: "p2", x: 0, y: 0 }, by: "person" }],
  });
}
const turn = (actions: unknown[], id = "t1"): Turn => ({ id, page: "p1", actions: actions as Action[], model: "page" });
/** What the person sees, regions by what they are, not their ids. */
function seen(v: PageView) {
  return {
    strokes: v.strokes.map((s) => s.xy.join(",")).sort(),
    regions: v.regions.map((r) => JSON.stringify({ rect: r.rect, result: r.result, image: r.image, keepInk: r.keepInk, n: r.strokeIds.length })).sort(),
    portals: v.portals.map((p) => JSON.stringify({ from: { x: p.from.x, y: p.from.y }, to: p.to })).sort(),
  };
}

test("Delete: a section goes with its result, its ink and its portal, as one turn; one undo brings it all back, under a new id", () => {
  const before = scene();
  const out = apply(turn([{ do: "remove", items: ["section:r2", "stroke:l1"] }]), before);
  expect(out.problems).toEqual([]);
  const after = projectView(before, out.entries);
  expect(after.regions.map((r) => r.id)).toEqual(["r1"]);
  expect(after.portals).toEqual([]);
  expect(after.strokes.map((s) => s.id).sort()).toEqual(["s1", "s2"]);
  // Hidden, never deleted.
  expect(after.hiddenStrokes!.map((s) => s.id).sort()).toEqual(["c1", "l1"]);
  expect(new Set(out.entries.map((e) => (e.payload as { meta?: { group?: string } }).meta?.group))).toEqual(new Set(["turn-t1"]));
  const back = inverse(out.undo, after);
  expect(back.problems).toEqual([]);
  const restored = projectView(after, back.entries);
  expect(seen(restored)).toEqual(seen(before));
  const again = restored.regions.find((r) => r.result?.text === "F = ma")!;
  expect(again.id).not.toBe("r2");
  expect(again).toMatchObject({ state: "converted", strokeIds: ["c1"], by: "reader", model: "m1" });
  expect(restored.portals[0]!.from.region).toBe(again.id);
});

test("Duplicate: a picture section and loose ink copied by an offset with new ids, result, picture and kept ink too; one undo takes the copies away", () => {
  const before = scene();
  const out = apply(turn([{ do: "duplicate", items: ["section:r1", "section:r2", "stroke:l1"], dx: 24, dy: 24 }]), before);
  expect(out.problems).toEqual([]);
  const after = projectView(before, out.entries);
  expect(after.regions.length).toBe(4);
  expect(after.strokes.length).toBe(8);
  const copy = after.regions.find((r) => r.id !== "r1" && r.result?.kind === "image")!;
  expect(copy).toMatchObject({ rect: { x: 214, y: 24, w: 80, h: 40 }, image: IMG, keepInk: true, state: "converted" });
  expect(copy.strokeIds.every((s) => !["s1", "s2"].includes(s))).toBe(true);
  const ink = after.strokes.filter((s) => copy.strokeIds.includes(s.id));
  expect(ink.map((s) => s.xy[0])).toEqual([224, 224]);
  // The portal from the copied text section is copied with it, from the copy.
  const textCopy = after.regions.find((r) => r.id !== "r2" && r.result?.text === "F = ma")!;
  expect(after.portals.find((p) => p.id !== "p1")).toMatchObject({ from: { x: 444, y: 44, region: textCopy.id }, to: { page: "p2", x: 0, y: 0 } });
  const back = inverse(out.undo, after);
  expect(back.problems).toEqual([]);
  expect(seen(projectView(after, back.entries))).toEqual(seen(before));
});

test("the page's own actions are never the model's: not in its schema, tools or prompt, and refused in its reply", () => {
  expect(JSON.stringify(replySchema())).not.toContain('"remove"');
  expect(JSON.stringify(replySchema())).not.toContain('"duplicate"');
  expect(toolDefinitions().map((t) => t.function.name)).not.toContain("remove");
  const said = parse(JSON.stringify({ actions: [{ do: "remove", items: ["section:r1"] }] }));
  expect(said.ok).toBe(false);
  expect(fromToolCalls([{ name: "duplicate", arguments: { items: ["section:r1"], dx: 1, dy: 1 } }]).ok).toBe(false);
  // A copy at 0, 0 would cover its original.
  expect(apply(turn([{ do: "duplicate", items: ["section:r1"], dx: 0, dy: 0 }]), scene()).problems[0]!.reason).toBe("a copy at 0, 0 would cover the original");
});
