import { describe, expect, test } from "bun:test";
import { replyJson, scriptedModel } from "./fake-model.ts";
import { MARK_CLOSE as C, MARK_OPEN as O, PROMPTS, REPLY_SCHEMA } from "./prompts.ts";
import { read, ReadError } from "./read.ts";
import { emptyStyle } from "./style.ts";
import { stroke, line } from "../../linje/src/test-fixtures.ts";

const page = { kind: "image", mediaType: "image/png", data: new Uint8Array([1, 2, 3]) } as const;
const good = replyJson([
  { kind: "math", latex: `\\begin{aligned} x &= ${O}7${C} \\\\ y &= 2 \\end{aligned}`, doubt: 0.3, doubts: [{ read: "7", alternatives: ["1"], why: null }] },
  { kind: "crossed-out", text: "x = 4", doubt: 0.2 },
  { kind: "figure", text: "A parabola opening upward.", latex: "y=x^2" },
]);

describe("read", () => {
  test("sends the page, the prompts and the schema, and returns versioned blocks", async () => {
    const model = scriptedModel([{ text: good }]);
    const r = await read(page, { model, hints: ["algebra homework"], style: { ...emptyStyle(), notes: ["his z is crossed"] }, tag: "t1" });
    expect(r.version).toBe(1);
    expect(r.calls).toBe(1);
    expect(r.model).toBe("fake-1");
    expect(r.blocks.map((b) => b.kind)).toEqual(["math", "crossed-out", "figure"]);
    expect(r.blocks[0]!.doubts[0]).toMatchObject({ in: "latex", read: "7", alternatives: ["1"] });
    const req = model.requests[0]!;
    expect(req.system).toBe(PROMPTS.system);
    expect(req.json?.schema).toBe(REPLY_SCHEMA);
    expect(req.temperature).toBe(0);
    expect(req.tag).toBe("t1");
    const parts = req.messages[0]!.parts;
    expect(parts[0]).toEqual({ type: "image", mediaType: "image/png", data: page.data });
    const prompt = parts[1]!.type === "text" ? parts[1]!.text : "";
    expect(prompt).toContain("algebra homework");
    expect(prompt).toContain("his z is crossed");
    expect(prompt).toContain(PROMPTS.styleHeading);
    expect(prompt.trimEnd().endsWith(PROMPTS.styleClosing)).toBe(true);
  });

  test("asks once more on a malformed reply, naming the problem, and sums the usage", async () => {
    const model = scriptedModel([{ text: "not json" }, { text: good, model: "fake-2" }]);
    const r = await read(page, { model });
    expect(model.requests.length).toBe(2);
    const repair = model.requests[1]!.messages;
    expect(repair.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(JSON.stringify(repair[2])).toContain("not valid JSON");
    expect(r.usage).toEqual({ inputTokens: 200, outputTokens: 40, costUsd: 0.02 });
    expect(r.model).toBe("fake-2");
    expect(r.calls).toBe(2);
  });

  test("maxCalls 1 makes no repair round and says one call was made", async () => {
    const model = scriptedModel([{ text: "not json" }, { text: good }]);
    const e = await read(page, { model, maxCalls: 1 }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ReadError);
    expect(e).toMatchObject({ kind: "malformed", calls: 1 });
    expect(model.requests.length).toBe(1);
  });

  test("maxCalls other than 1 or 2 is refused before any call", async () => {
    const model = scriptedModel([{ text: good }]);
    for (const maxCalls of [0, 3, 1.5]) {
      // @ts-expect-error a value the type does not allow, as a JavaScript caller could pass
      await expect(read(page, { model, maxCalls })).rejects.toThrow(RangeError);
    }
    expect(model.requests.length).toBe(0);
  });

  test("throws a typed error after a second malformed reply", async () => {
    const model = scriptedModel([{ text: "{}" }, { text: "{}" }]);
    const e = await read(page, { model }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ReadError);
    expect((e as ReadError).kind).toBe("malformed");
    expect((e as ReadError).calls).toBe(2);
    expect(model.requests.length).toBe(2);
  });

  test("renders strokes and passes them through the rasteriser", async () => {
    const model = scriptedModel([{ text: good }]);
    const seen: string[] = [];
    await read(
      { kind: "strokes", strokes: [stroke(line(5))], width: 100, height: 50 },
      {
        model,
        rasterise: async ({ svg }) => {
          seen.push(svg);
          return { mediaType: "image/png", data: "cG5n" };
        },
      },
    );
    expect(seen[0]).toStartWith("<svg");
    expect(model.requests[0]!.messages[0]!.parts[0]).toEqual({ type: "image", mediaType: "image/png", data: "cG5n" });
  });

  test("sends SVG as is without a rasteriser", async () => {
    const model = scriptedModel([{ text: good }]);
    await read({ kind: "strokes", strokes: [stroke(line(5))], width: 100, height: 50 }, { model });
    expect(model.requests[0]!.messages[0]!.parts[0]).toMatchObject({ type: "image", mediaType: "image/svg+xml" });
  });

  test("refuses an empty stroke page without calling the model", async () => {
    const model = scriptedModel([]);
    const e = await read({ kind: "strokes", strokes: [], width: 10, height: 10 }, { model }).catch((x: unknown) => x);
    expect((e as ReadError).kind).toBe("empty-page");
    expect(model.requests.length).toBe(0);
  });
});

describe("prompts", () => {
  test("ask for a block-level reason when doubt has no mark", () => {
    expect(PROMPTS.system).toContain("doubt above 0 has a marked span, or a why");
    expect(REPLY_SCHEMA.properties.blocks.items.required).toContain("why");
  });

  test("keep list numbers out of formulas and stray marks from crossing out", () => {
    expect(PROMPTS.system).toContain("Never put it inside the latex of a formula");
    expect(PROMPTS.system).toContain("stray marks, dots or lines above or beside a line do not make it crossed-out");
    expect(REPLY_SCHEMA.properties.blocks.items.required).toContain("label");
    expect(REPLY_SCHEMA.properties.blocks.items.properties.label).toEqual({ type: ["string", "null"] });
  });

  test("hold the reading rules", () => {
    for (const rule of ["Never fix the mathematics", "Never complete a thought", "Do not guess", "crossed-out", "aligned", "figure"]) {
      expect(PROMPTS.system).toContain(rule);
    }
  });
});
