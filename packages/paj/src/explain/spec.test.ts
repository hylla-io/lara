import { expect, test } from "bun:test";
import { render } from "../scene.ts";
import { derivativeSpec, explainDemoSpecs, matrixSpec } from "./demos.ts";
import { buildSpec, describeMakers, editSpec, MAKER_NAMES, parseSpec, SPEC_LIMITS, validateSpec, type ExplainSpec } from "./spec.ts";

const paths = (r: ReturnType<typeof validateSpec>): string[] => (r.ok ? [] : r.errors.map((e) => e.path));
const messages = (r: ReturnType<typeof validateSpec>): string => (r.ok ? "" : r.errors.map((e) => e.path + ": " + e.message).join("\n"));
const one = (scene: Record<string, unknown>): Record<string, unknown> => ({ paj: 1, id: "t", title: "T", scenes: [{ id: "s", ...scene }] });

test("the demo specs are valid, round-trip through JSON text, and build", () => {
  for (const spec of explainDemoSpecs) {
    expect(messages(validateSpec(spec))).toBe("");
    const text = JSON.stringify(spec);
    const parsed = parseSpec(text);
    expect(parsed.ok).toBe(true);
    const scene = buildSpec(JSON.parse(text));
    expect(scene.title).toBe(spec.title);
    expect(render(scene, 1).length).toBeGreaterThan(5);
  }
});

test("compact JSON is enough: a whole explainer in a few hundred characters", () => {
  expect(JSON.stringify(matrixSpec).length).toBeLessThan(200);
  expect(JSON.stringify(derivativeSpec).length).toBeLessThan(500);
});

test("an unknown maker is refused, naming the makers there are", () => {
  const r = validateSpec(one({ make: "fourier", data: {} }));
  expect(paths(r)).toEqual(["scenes[0].make"]);
  expect(messages(r)).toContain("derivative");
  expect(messages(r)).toContain("cayleyTable");
});

test("unknown fields are refused at every level, never ignored", () => {
  expect(paths(validateSpec({ ...one({ make: "unitCircle", data: {} }), colour: "red" }))).toEqual(["colour"]);
  expect(paths(validateSpec(one({ make: "unitCircle", data: {}, speed: 2 })))).toEqual(["scenes[0].speed"]);
  expect(paths(validateSpec(one({ make: "unitCircle", data: { spin: 2 } })))).toEqual(["scenes[0].data.spin"]);
});

test("oversize data is refused before work: text, scenes, lists, strings, numbers and depth", () => {
  expect(parseSpec("x".repeat(SPEC_LIMITS.bytes + 1)).ok).toBe(false);
  const many = { paj: 1, id: "t", title: "T", scenes: Array.from({ length: SPEC_LIMITS.scenes + 1 }, (_, i) => ({ id: "s" + i, make: "unitCircle", data: {} })) };
  expect(paths(validateSpec(many))).toEqual(["scenes"]);
  expect(paths(validateSpec(one({ make: "riemann", data: { fn: "x", domain: [0, 1], interval: [0, 1], counts: [1, 2, 3, 4, 5, 6, 7] } })))).toEqual(["scenes[0].data.counts"]);
  expect(paths(validateSpec(one({ make: "riemann", data: { fn: "x", domain: [0, 1], interval: [0, 1], counts: [500] } })))).toEqual(["scenes[0].data.counts[0]"]);
  expect(paths(validateSpec(one({ make: "derivative", data: { fn: "x+".repeat(100) + "1", domain: [0, 1] } })))).toEqual(["scenes[0].data.fn"]);
  expect(paths(validateSpec(one({ make: "derivative", data: { fn: "x", domain: [0, 1e9] } })))).toEqual(["scenes[0].data.domain[1]"]);
  let deep: unknown = 1;
  for (let i = 0; i < 12; i += 1) deep = [deep];
  expect(paths(validateSpec(one({ make: "unitCircle", data: { x: deep } })))).toEqual([""]);
});

test("doubled backslashes and control characters in any string are refused, as the authoring tests decided", () => {
  // JSON text with the backslash escaped twice, as a model often writes it: the string holds two backslashes.
  const twice = parseSpec(JSON.stringify(one({ make: "derivative", data: { fn: "\\\\sin(x)", domain: [-3, 3] } })));
  expect(paths(twice)).toEqual(["scenes[0].data.fn"]);
  expect(messages(twice)).toContain("doubled backslash");
  const onceRight = parseSpec(JSON.stringify(one({ make: "derivative", data: { fn: "\\sin(x)", domain: [-3, 3] } })));
  expect(messages(onceRight)).toBe("");
  const bell = String.fromCharCode(7);
  const control = parseSpec(JSON.stringify({ paj: 1, id: "t", title: "T" + bell, scenes: [{ id: "s", make: "unitCircle", data: {} }] }));
  expect(paths(control)).toEqual(["title"]);
  expect(messages(control)).toContain("control characters");
  const inSentence = validateSpec(one({ make: "unitCircle", data: {}, narration: { circle: "line\nbreak" } }));
  expect(paths(inSentence)).toEqual(["scenes[0].narration.circle"]);
  expect(paths(validateSpec(one({ make: "proof", data: { steps: [{ tex: "a" }, { tex: "b", reason: "tab\there" }] } })))).toEqual(["scenes[0].data.steps[1].reason"]);
});

test("each error names its path and says what is wrong in words", () => {
  const r = validateSpec({ paj: 2, id: "", title: 3, scenes: [{ id: "1x", make: "derivative", data: { fn: "\\sin(", domain: [3, -3] } }, { id: "1x", make: "matrix", data: { matrix: [[1, 2]] } }] });
  expect(paths(r).sort()).toEqual(["id", "paj", "scenes[0].id", "scenes[0].data.domain", "scenes[1].data.matrix", "scenes[1].id", "scenes[1].id", "title"].sort());
  const bad = validateSpec(one({ make: "derivative", data: { fn: "\\sin(y)", domain: [-3, 3] } }));
  expect(paths(bad)).toEqual(["scenes[0].data.fn"]);
  expect(messages(bad)).toContain("unknown letter y");
  const count = validateSpec(one({ make: "matrix", data: { matrix: [[1, 0], [0, 2]] }, narration: ["only one"] }));
  expect(messages(count)).toContain("this scene has");
  expect(paths(validateSpec(one({ make: "vectors", data: { a: [1, 0], b: [0, 1] }, roles: { a: "grid" } })))).toEqual(["scenes[0].roles.a"]);
  expect(paths(validateSpec("nonsense"))).toEqual([""]);
  expect(parseSpec("{not json").ok).toBe(false);
});

test("edits name scenes by id: change one number, remove, insert, retitle; each checked again", () => {
  const changed = editSpec(derivativeSpec, [{ id: "slope", set: { data: { to: 2 } } }]);
  expect(changed.ok).toBe(true);
  if (!changed.ok) return;
  const slope = changed.value.scenes.find((s) => s.id === "slope");
  expect(slope?.data).toEqual({ fn: "\\frac{x^2}{2}", domain: [-1, 3], from: -0.5, to: 2 });
  expect(derivativeSpec.scenes[1]?.data).toMatchObject({ to: 2.5 });
  const more = editSpec(derivativeSpec, [
    { id: "secant", remove: true },
    { insert: { id: "circle", make: "unitCircle", data: {} }, after: "slope" },
    { spec: { title: "New", theme: "paper" } },
  ]);
  expect(more.ok && more.value.scenes.map((s) => s.id)).toEqual(["slope", "circle"]);
  expect(more.ok && [more.value.title, more.value.theme]).toEqual(["New", "paper"]);
  const missing = editSpec(derivativeSpec, [{ id: "nope", set: { duration: 5 } }]);
  expect(paths(missing)).toEqual(["edits[0].id"]);
  expect(messages(missing)).toContain("secant, slope");
  const breaks = editSpec(derivativeSpec, [{ id: "slope", set: { data: { to: 99 } } }]);
  expect(paths(breaks)).toEqual(["scenes[1].data.to"]);
  const shapeless = editSpec(derivativeSpec, [{ id: "slope", data: {} } as never]);
  expect(paths(shapeless)).toEqual(["edits[0]"]);
  const twice = editSpec(derivativeSpec, [{ insert: { id: "slope", make: "unitCircle", data: {} }, after: null }]);
  expect(messages(twice)).toContain("used twice");
});

test("the maker list an agent reads has every maker, its data shape and a working example", () => {
  const list = describeMakers();
  expect(list.map((m) => m.make)).toEqual(MAKER_NAMES);
  for (const m of list) {
    const spec: ExplainSpec = { paj: 1, id: "x", title: "X", scenes: [{ id: "s", make: m.make, data: m.example }] };
    expect([m.make, messages(validateSpec(spec))]).toEqual([m.make, ""]);
    expect(JSON.parse(JSON.stringify(m.data))).toEqual(m.data);
  }
});

test("a deeply nested value is refused with an error, never a stack overflow", () => {
  let deep: unknown = [];
  for (let i = 0; i < 15_000; i += 1) deep = [deep];
  const r = validateSpec(deep);
  expect(r.ok).toBe(false);
  expect(messages(r)).toContain("nested more than " + SPEC_LIMITS.depth + " deep");
  const text = parseSpec("[".repeat(15_000) + "]".repeat(15_000));
  expect(text.ok).toBe(false);
});

test("nesting at the limit passes the depth check and one more level is refused", () => {
  const nest = (n: number): unknown => (n === 0 ? 1 : [nest(n - 1)]);
  expect(messages(validateSpec(nest(SPEC_LIMITS.depth)))).not.toContain("nested more than");
  expect(messages(validateSpec(nest(SPEC_LIMITS.depth + 1)))).toContain("nested more than");
});
