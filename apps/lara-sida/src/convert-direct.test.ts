import { describe, expect, test } from "bun:test";
import { convertPrimary, parseConvertKind, parsePerRead, perReadWords, sheetLines, toolAfterAction, typeSpot, WANTS } from "./convert-direct.ts";

describe("converting in two taps", () => {
  test("the primary converts straight to the kept kind, and says the kind", () => {
    expect(convertPrimary("text")).toEqual({ label: "Convert to text", direct: "text" });
    expect(convertPrimary("latex")).toEqual({ label: "Convert to LaTeX", direct: "latex" });
    expect(convertPrimary("lean").label).toBe("Convert to Lean");
    expect(convertPrimary("graph").label).toBe("Convert to a graph");
    expect(convertPrimary("image").label).toBe("Keep as a picture");
    expect(convertPrimary("auto")).toEqual({ label: "Convert: Lära chooses", direct: "auto" });
  });

  test("the first time ever, with no kind kept, the primary opens the sheet", () => {
    expect(convertPrimary(null)).toEqual({ label: "Convert…", direct: null });
  });

  test("a kept kind reads back only when it is one of the six", () => {
    for (const w of WANTS) expect(parseConvertKind(w)).toBe(w);
    expect(WANTS).toEqual(["text", "latex", "lean", "graph", "image", "auto"]);
    expect(parseConvertKind("pdf")).toBeNull();
    expect(parseConvertKind(3)).toBeNull();
    expect(parseConvertKind(undefined)).toBeNull();
  });
});

describe("the tool after an action in Select", () => {
  const cases: [string, Parameters<typeof toolAfterAction>[0], string][] = [
    ["back to the pen it was", { tool: "select", stay: false, before: "pen" }, "pen"],
    ["back to the eraser it was", { tool: "select", stay: false, before: "eraser" }, "eraser"],
    ["Select picked twice stays", { tool: "select", stay: true, before: "pen" }, "select"],
    ["a tool already changed is left", { tool: "eraser", stay: false, before: "pen" }, "eraser"],
    ["nothing before Select: the pen", { tool: "select", stay: false, before: "select" }, "pen"],
  ];
  for (const [what, input, want] of cases) test(what, () => expect(toolAfterAction(input)).toBe(want as never));
});

describe("the price of one read, before converting", () => {
  test("said with the model, plainly, and never made up", () => {
    expect(perReadWords("Qwen 3.8 27B", { kind: "unknown" })).toBe("Qwen 3.8 27B · price not known");
    expect(perReadWords("Claude Opus 5.6", { kind: "list", usd: 0.016 })).toBe("Claude Opus 5.6 · about $0.02 per read");
    expect(perReadWords("Claude Haiku 5.5", { kind: "list", usd: 0.0004 })).toBe("Claude Haiku 5.5 · under a cent per read");
    expect(perReadWords("Claude Opus", { kind: "subscription" })).toBe("Claude Opus · on your Claude plan");
  });

  test("what the Mac sent is read defensively", () => {
    expect(parsePerRead({ kind: "list", usd: 0.01 })).toEqual({ kind: "list", usd: 0.01 });
    expect(parsePerRead({ kind: "list", usd: -1 })).toEqual({ kind: "unknown" });
    expect(parsePerRead({ kind: "list" })).toEqual({ kind: "unknown" });
    expect(parsePerRead({ kind: "subscription" })).toEqual({ kind: "subscription" });
    expect(parsePerRead(null)).toEqual({ kind: "unknown" });
  });

  test("the sheet names the model once: its price line, then what goes there", () => {
    const lines = sheetLines("latex", { model: "Qwen 3.8 27B", perRead: { kind: "unknown" } });
    expect(lines?.price).toBe("Qwen 3.8 27B · price not known");
    expect(lines?.goes).not.toContain("Qwen");
    expect(sheetLines("image", { model: "Qwen 3.8 27B", perRead: { kind: "unknown" } })).toBeNull();
    expect(sheetLines("text", null)).toBeNull();
  });
});

describe("where the pill's Text opens its box", () => {
  const seen = { minX: 0, minY: 0, maxX: 1000, maxY: 800 };
  const mid = { x: 500, y: 400 };
  test("under the last ink written, when that is in view", () => expect(typeSpot({ x: 100, y: 200, w: 300, h: 40 }, seen, mid, 16)).toEqual({ x: 100, y: 256 }));
  test("the middle of the view when the last ink is out of it, or there is none", () => {
    expect(typeSpot({ x: 100, y: 900, w: 300, h: 40 }, seen, mid, 16)).toEqual(mid);
    expect(typeSpot(null, seen, mid, 16)).toEqual(mid);
  });
});
