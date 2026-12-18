import { describe, expect, test } from "bun:test";
import { scriptedModel } from "./fake-model.ts";
import { readRegion, RegionReadError, checkRegionValue, joinLatexLines } from "./region.ts";
import { formatLine, regionPrompt, REGION_SCHEMA, REGION_SYSTEM, type RegionWant } from "./region-prompts.ts";
import { GOOD_REPLIES, SCHEMA_FAULTS } from "./region-fixtures.ts";
import { extractJson } from "./extract.ts";
import { emptyStyle } from "./style.ts";
import type { ModelRequest } from "./model.ts";

const png = new Uint8Array([137, 80, 78, 71]);
const fenced = { png, structuredOutput: false } as const;
const promptOf = (r: ModelRequest | undefined) => {
  const p = r?.messages[0]?.parts[1];
  return p?.type === "text" ? p.text : "";
};
const caught = (p: Promise<unknown>) => p.then(() => undefined, (e: unknown) => e);

describe("readRegion: delivery", () => {
  test("fenced: sends the picture first, no schema, and the format as the last words", async () => {
    const model = scriptedModel([{ text: GOOD_REPLIES.latex }]);
    const out = await readRegion(model, { ...fenced, want: "latex", tag: "r1" });
    const req = model.requests[0]!;
    expect(req.json).toBeUndefined();
    expect(req.system).toBe(REGION_SYSTEM);
    expect(req.temperature).toBe(0);
    expect(req.tag).toBe("r1");
    expect(req.messages[0]!.parts[0]).toEqual({ type: "image", mediaType: "image/png", data: png });
    expect(promptOf(req).endsWith(formatLine("fenced"))).toBe(true);
    expect(out.result).toEqual({ kind: "latex", latex: joinLatexLines(["x^2 - 5x + 6 = 0", "(x-2)(x-3) = 0", "x = 2, x = 4"]), doubts: [] });
    expect(out.meta).toMatchObject({ calls: 1, model: "fake-1", checks: { asked: 0, skipped: 0 } });
    expect(out.meta.fixes).toContain("a code fence removed");
  });

  test("json-schema: sends the schema and reads the parsed json, repairing swallowed backslashes", async () => {
    const json = { kind: "latex", text: null, latex: ["\frac{1}{2}"], graph: null, doubts: [], note: null };
    const model = scriptedModel([{ text: "", json }]);
    const out = await readRegion(model, { png, structuredOutput: true, want: "latex" });
    expect(model.requests[0]!.json?.schema).toBe(REGION_SCHEMA);
    expect(promptOf(model.requests[0]).endsWith(formatLine("json-schema"))).toBe(true);
    expect(out.result.latex).toBe(String.raw`\frac{1}{2}`);
    expect(out.meta.fixes).toEqual([
      "a form feed before \"rac\" (\\frac) made a LaTeX backslash again: the text as given does not parse",
      'latex[0] changed by a repair: before "\\frac{1}{2}", after "\\\\frac{1}{2}"',
    ]);
  });

  test("json-schema with no parsed json falls back to the extractor", async () => {
    const model = scriptedModel([{ text: GOOD_REPLIES.text }]);
    const out = await readRegion(model, { png, structuredOutput: true, want: "text" });
    expect(out.result).toEqual({ kind: "text", text: "Speed is distance over time\n$v = " + String.raw`\frac{d}{t}` + "$", doubts: [{ text: "d", alternatives: ["a"] }] });
  });

  test("hints: the concept and the style sheet reach the prompt, before the example", async () => {
    const model = scriptedModel([{ text: GOOD_REPLIES.text }]);
    await readRegion(model, { ...fenced, want: "text", hints: { about: "kinematics", style: { ...emptyStyle(), notes: ["writes t with a hook"] } } });
    const p = promptOf(model.requests[0]);
    expect(p).toContain("The page is about: kinematics.");
    expect(p).toContain("writes t with a hook");
    expect(p.indexOf("writes t with a hook")).toBeLessThan(p.indexOf("Example."));
  });
});

describe("readRegion: repair and failure", () => {
  test("one repair round shows the model its own reply and the exact fault", async () => {
    const bad = '{"kind": "text", "text": "x = 1"}';
    const model = scriptedModel([{ text: bad }, { text: GOOD_REPLIES.latex, model: "fake-2" }]);
    const out = await readRegion(model, { ...fenced, want: "latex" });
    const msgs = model.requests[1]!.messages;
    expect(msgs.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(msgs[1]!.parts[0]).toEqual({ type: "text", text: bad });
    const repair = msgs[2]!.parts[0]!;
    expect(repair.type === "text" ? repair.text : "").toContain('"kind" must be "latex", as asked; got "text"');
    expect(repair.type === "text" ? repair.text.endsWith(formatLine("fenced")) : false).toBe(true);
    expect(out.meta).toMatchObject({ calls: 2, model: "fake-2", usage: { inputTokens: 200, outputTokens: 40, costUsd: 0.02 } });
  });

  test("a second faulty reply is a plain failure that says what was wrong", async () => {
    const model = scriptedModel([{ text: "I cannot read this." }, { text: '{"kind": "latex", "latex": 7}' }]);
    const e = await caught(readRegion(model, { ...fenced, want: "latex" }));
    expect(e).toBeInstanceOf(RegionReadError);
    expect(e).toMatchObject({ kind: "malformed", calls: 2 });
    expect((e as RegionReadError).faults[0]).toContain('"latex" must be a list of strings');
  });

  test("maxCalls 1 makes no repair round", async () => {
    const model = scriptedModel([{ text: "nope" }, { text: GOOD_REPLIES.latex }]);
    const e = await caught(readRegion(model, { ...fenced, want: "latex", maxCalls: 1 }));
    expect(e).toMatchObject({ kind: "malformed", calls: 1 });
    expect(model.requests.length).toBe(1);
  });

  test("bad input is refused before any call", async () => {
    const model = scriptedModel([]);
    for (const opts of [
      { ...fenced, png: new Uint8Array(), want: "text" as const },
      { ...fenced, want: "text" as const, maxCalls: 3 as unknown as 1 },
      { ...fenced, want: "text" as const, verify: { maxChecks: -1 } },
    ]) {
      expect(await caught(readRegion(model, opts))).toMatchObject({ kind: "bad-input", calls: 0 });
    }
    expect(model.requests.length).toBe(0);
  });

  for (const c of SCHEMA_FAULTS) {
    test("schema fault is named: " + c.name, () => {
      const x = extractJson(c.reply);
      const faults = x.ok ? (() => { const r = checkRegionValue(x.value, c.want); return r.ok ? [] : r.faults; })() : [x.fault];
      expect(faults.join(" | ")).toContain(c.names);
    });
  }

  test("small slips with one reading are fixed, not refused", () => {
    const r = checkRegionValue({ latex: "x = 1", doubts: ["x"] }, "latex");
    expect(r).toMatchObject({ ok: true, checked: { kind: "latex", latex: ["x = 1"], doubts: [{ text: "x" }] } });
    if (r.ok) expect(r.fixes.length).toBe(3);
  });
});

describe("readRegion: LaTeX parsed with kvot", () => {
  test("a line that does not parse is kept and marked as a doubt", async () => {
    const model = scriptedModel([{ text: String.raw`{"kind": "latex", "latex": ["x = 1", "\\frac{a", "y = 2"]}` }]);
    const out = await readRegion(model, { ...fenced, want: "latex" });
    expect(out.result.latex).toBe(joinLatexLines(["x = 1", String.raw`\frac{a`, "y = 2"]));
    expect(out.result.doubts).toEqual([{ text: String.raw`line 2 does not parse as LaTeX (missing }): \frac{a` }]);
  });

  test("a $ piece in text that does not parse is marked as a doubt", async () => {
    const model = scriptedModel([{ text: String.raw`{"kind": "text", "text": "so $\\sqrt{x$ is it"}` }]);
    const out = await readRegion(model, { ...fenced, want: "text" });
    expect(out.result.text).toBe("so $" + String.raw`\sqrt{x` + "$ is it");
    expect(out.result.doubts[0]!.text).toStartWith("the math piece 1 in the text does not parse");
  });
});

describe("readRegion: graphs", () => {
  test("nodes and edges with text and LaTeX labels", async () => {
    const out = await readRegion(scriptedModel([{ text: GOOD_REPLIES.graph }]), { ...fenced, want: "graph" });
    expect(out.result).toEqual({
      kind: "graph",
      graph: {
        nodes: [
          { id: "a", label: "triangle" },
          { id: "b", label: "$" + String.raw`\alpha + \beta + \gamma = 180^\circ` + "$" },
        ],
        edges: [{ from: "a", to: "b", label: "angles" }],
      },
      doubts: [],
    });
  });

  test("edges to unknown nodes are dropped with a note; a node given twice is kept once", async () => {
    const reply = JSON.stringify({
      kind: "graph",
      graph: {
        nodes: [{ id: "a", label: "A" }, { id: 2, label: "B" }, { id: "a", label: "A again" }],
        edges: [{ from: "a", to: "2", label: null }, { from: "a", to: "z", label: "x" }, { from: "q", to: "a" }],
      },
    });
    const out = await readRegion(scriptedModel([{ text: reply }]), { ...fenced, want: "graph" });
    expect(out.result.graph).toEqual({ nodes: [{ id: "a", label: "A" }, { id: "2", label: "B" }], edges: [{ from: "a", to: "2" }] });
    expect(out.result.note).toBe("nodes given twice were kept once: a. edges to nodes not in the list were dropped: a → z, q → a");
    expect(out.meta.fixes).toContain("a node id given as a number read as text");
  });

  test("a label whose LaTeX does not parse is a doubt", async () => {
    const reply = JSON.stringify({ kind: "graph", graph: { nodes: [{ id: "a", label: "$x^$" }], edges: [] } });
    const out = await readRegion(scriptedModel([{ text: reply }]), { ...fenced, want: "graph" });
    expect(out.result.doubts[0]!.text).toStartWith('the label of node "a" does not parse');
  });
});

describe("readRegion: auto", () => {
  test("the model may choose image, with a note", async () => {
    const out = await readRegion(scriptedModel([{ text: GOOD_REPLIES.image }]), { ...fenced, want: "auto" });
    expect(out.result).toEqual({ kind: "image", doubts: [], note: "A sketch of a ladder leaning on a wall." });
  });

  test("fields of other kinds are left out", async () => {
    const reply = '{"kind": "text", "text": "hi", "latex": ["x"], "graph": {"nodes": [], "edges": []}}';
    const out = await readRegion(scriptedModel([{ text: reply }]), { ...fenced, want: "auto" });
    expect(out.result).toEqual({ kind: "text", text: "hi", doubts: [] });
  });
});

describe("readRegion: as written", () => {
  const tidy = String.raw`{"kind": "latex", "latex": ["3 \\cdot x = 6", "\\int 2 \\, dx = 2x + C"]}`;

  test("without verify, suspects are counted as skipped and nothing is flagged", async () => {
    const model = scriptedModel([{ text: tidy }]);
    const out = await readRegion(model, { ...fenced, want: "latex" });
    expect(out.meta.checks).toEqual({ asked: 0, onPage: 0, notOnPage: 0, unclear: 0, skipped: 2 });
    expect(out.result.doubts).toEqual([]);
    expect(model.requests.length).toBe(1);
  });

  test("a no from the second pass flags the token; a yes and an unclear answer do not", async () => {
    const checker = scriptedModel([{ text: "No." }, { text: "yes" }], "cheap-1");
    const model = scriptedModel([{ text: tidy }]);
    const out = await readRegion(model, { ...fenced, want: "latex", verify: { model: checker, maxChecks: 5 } });
    expect(checker.requests.length).toBe(2);
    const q = checker.requests[0]!;
    expect(q.json).toBeUndefined();
    expect(q.messages[0]!.parts[0]).toEqual({ type: "image", mediaType: "image/png", data: png });
    const asked = q.messages[0]!.parts[1]!;
    expect(asked.type === "text" ? asked.text : "").toContain("Answer with one word: yes or no.");
    expect(out.meta.checks).toEqual({ asked: 2, onPage: 1, notOnPage: 1, unclear: 0, skipped: 0 });
    expect(out.result.doubts).toEqual([{ text: String.raw`"\cdot" in line 1 may not be on the page: a second look said no`, alternatives: ["3 x = 6"] }]);
    expect(out.result.latex).toContain(String.raw`\cdot`);
    expect(out.meta.usage).toEqual({ inputTokens: 300, outputTokens: 60, costUsd: 0.03 });
    expect(out.meta.model).toBe("fake-1");
  });

  test("checks stop at maxChecks; an unclear answer is counted", async () => {
    const model = scriptedModel([{ text: tidy }, { text: "I think it might be" }]);
    const out = await readRegion(model, { ...fenced, want: "latex", verify: { maxChecks: 1 } });
    expect(out.meta.checks).toEqual({ asked: 1, onPage: 0, notOnPage: 0, unclear: 1, skipped: 1 });
    expect(out.result.doubts).toEqual([]);
  });
});

describe("region prompts", () => {
  const wants: RegionWant[] = ["text", "latex", "graph", "auto"];
  for (const want of wants) {
    for (const delivery of ["fenced", "json-schema"] as const) {
      test(want + ", " + delivery + ": forbids correcting, gives one example that itself passes the check, ends with the format", () => {
        const p = regionPrompt(want, delivery);
        expect(p).toContain("Do not correct, complete or tidy anything.");
        expect(p.match(/Example\./g)?.length).toBe(1);
        expect(p.endsWith(formatLine(delivery))).toBe(true);
        const answer = p.slice(p.indexOf("Answer:\n") + 8, p.lastIndexOf(formatLine(delivery))).trim();
        const x = extractJson(answer);
        if (!x.ok) throw new Error(x.fault);
        expect(x.fixes).toEqual(delivery === "fenced" ? ["a code fence removed"] : []);
        expect(checkRegionValue(x.value, want).ok).toBe(true);
      });
    }
  }
});

describe("readRegion: an unsettled repair is a doubt", () => {
  test("a line break before a command name is kept and shown as a doubt with the other reading", async () => {
    const model = scriptedModel([{ text: String.raw`{"kind": "latex", "latex": ["a = 1\nu = 2"]}` }]);
    const out = await readRegion(model, { ...fenced, want: "latex" });
    expect(out.result.latex).toBe("a = 1\nu = 2");
    expect(out.result.doubts[0]).toMatchObject({ alternatives: [String.raw`a = 1\nu = 2`] });
  });
});
