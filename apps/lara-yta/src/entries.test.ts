import { describe, expect, test } from "bun:test";
import { EntryError, portalFromEntry, portalToEntry, sectionFromEntry, sectionToEntry } from "./entries.ts";
import type { Portal } from "./portals.ts";
import { chooseKind, finishConverting, newSection, startConverting } from "./sections.ts";

describe("entries", () => {
  test("sections round-trip in every state and region", () => {
    const lasso = newSection("a", { kind: "lasso", points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }] }, ["s1"]);
    const graph = finishConverting(startConverting(chooseKind(lasso, "graph"), "png:a"), {
      kind: "graph",
      graph: { nodes: [{ id: "n1", label: "A" }], edges: [{ from: "n1", to: "n1", label: "self" }] },
    });
    const open = newSection("o", { kind: "open", anchor: { x: 5, y: 5 } });
    for (const s of [lasso, graph, open]) expect(sectionFromEntry(JSON.parse(JSON.stringify(sectionToEntry(s))))).toEqual(s);
  });
  test("portals round-trip", () => {
    const p: Portal = { id: "p", from: { kind: "place", x: 1, y: 2, scale: 1.5 }, to: { kind: "section", sectionId: "a" }, label: "proof", by: "agent", created: 1700000000000 };
    expect(portalFromEntry(JSON.parse(JSON.stringify(portalToEntry(p))))).toEqual(p);
  });
  test("malformed entries are refused with the path", () => {
    const bad = (v: unknown, path: string) => {
      try {
        sectionFromEntry(v);
        throw new Error("accepted");
      } catch (e) {
        expect(e).toBeInstanceOf(EntryError);
        expect((e as EntryError).path).toBe(path);
      }
    };
    const ok = sectionToEntry(newSection("a", { kind: "rect", rect: { minX: 0, minY: 0, maxX: 1, maxY: 1 } }));
    bad({ ...ok, type: "portal" }, "type");
    bad({ ...ok, section: { ...ok.section, region: { kind: "rect", rect: { minX: 2, minY: 0, maxX: 1, maxY: 1 } } } }, "section.region.rect");
    bad({ ...ok, section: { ...ok.section, kind: "html" } }, "section.kind");
    bad({ ...ok, section: { ...ok.section, status: { state: "converted", result: { kind: "text", text: 5 }, pngKey: "k" } } }, "section.status.result.text");
    expect(() => portalFromEntry({ type: "portal", v: 1, portal: { id: "p", from: { kind: "place", x: 0, y: 0, scale: 0 }, to: { kind: "place", x: 0, y: 0, scale: 1 }, label: "", by: "person", created: 0 } })).toThrow(EntryError);
    expect(() => portalFromEntry({ type: "portal", v: 1, portal: { id: "p", from: { kind: "section", sectionId: "a" }, to: { kind: "section", sectionId: "b" }, label: "", by: "robot", created: 0 } })).toThrow(EntryError);
  });
});
