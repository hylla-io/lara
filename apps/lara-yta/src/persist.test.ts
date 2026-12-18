import { describe, expect, test } from "bun:test";
import { writesFor } from "./persist.ts";
import { strokesToStore } from "./retention.ts";
import { chooseKind, finishConverting, newSection, startConverting } from "./sections.ts";
import { strokeOf } from "./test-support.ts";

const a = strokeOf("a", [[0, 0]]);
const b = strokeOf("b", [[5, 5]]);
const ink = newSection("s", { kind: "rect", rect: { minX: 0, minY: 0, maxX: 1, maxY: 1 } }, ["a"]);
const converted = finishConverting(startConverting(chooseKind(ink, "text"), "png:s"), { kind: "text", text: "hi" });

describe("retention", () => {
  test("keep stores all; drop-after-convert lets converted strokes go; never-store keeps none", () => {
    expect([...strokesToStore("keep", ["a", "b"], [converted])]).toEqual(["a", "b"]);
    expect([...strokesToStore("drop-after-convert", ["a", "b"], [converted])]).toEqual(["b"]);
    expect([...strokesToStore("drop-after-convert", ["a", "b"], [ink])]).toEqual(["a", "b"]);
    expect([...strokesToStore("never-store", ["a", "b"], [])]).toEqual([]);
  });
});

describe("writesFor", () => {
  const ctx = (mode: "keep" | "drop-after-convert" | "never-store", sections = [ink]) => ({ mode, sections, strokeOf: (id: string) => (id === "a" ? a : id === "b" ? b : undefined) });
  test("adding and erasing", () => {
    expect(writesFor({ kind: "add", strokes: [{ stroke: a }] }, ctx("keep"))).toEqual([{ kind: "putStroke", stroke: a }]);
    expect(writesFor({ kind: "add", strokes: [{ stroke: a }] }, ctx("never-store"))).toEqual([]);
    expect(writesFor({ kind: "remove", strokes: [{ stroke: a }] }, ctx("keep"))).toEqual([{ kind: "deleteStroke", id: "a" }]);
  });
  test("converting a section under drop-after-convert deletes its strokes and keeps the entry", () => {
    const w = writesFor({ kind: "section", before: ink, after: converted }, ctx("drop-after-convert", [converted]));
    expect(w).toEqual([
      { kind: "putEntry", key: "section:s", value: { type: "section", v: 1, section: converted } },
      { kind: "deleteStroke", id: "a" },
    ]);
  });
  test("a moved stroke is written again; removing a portal deletes its entry; batches flatten", () => {
    expect(writesFor({ kind: "move", ids: ["b"], dx: 1, dy: 1 }, ctx("keep"))).toEqual([{ kind: "putStroke", stroke: b }]);
    const p = { id: "p", from: { kind: "section" as const, sectionId: "s" }, to: { kind: "section" as const, sectionId: "t" }, label: "", by: "person" as const, created: 0 };
    expect(writesFor({ kind: "batch", ops: [{ kind: "portal", before: p, after: null }, { kind: "section", before: null, after: ink }] }, ctx("keep"))).toEqual([
      { kind: "deleteEntry", key: "portal:p" },
      { kind: "putEntry", key: "section:s", value: { type: "section", v: 1, section: ink } },
    ]);
  });
});
