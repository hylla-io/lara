import { describe, expect, test } from "bun:test";
import { render } from "../scene.ts";
import { EXPLAINER_LIMITS, explainerText, formatSpec, parseExplainer, SCENE_EXAMPLES, SCENE_KINDS, sentencesOfSay, validateExplainer, type ExplainerDoc, type ExplainerScene } from "./document.ts";
import { angleOf, buildStep, ownWords, explainerScene, explainerSteps, STEP_TITLE_CHARS, stepTitle } from "./render.ts";
import { sentencesOf } from "../scene.ts";
import { wordLines } from "../explain/plain.ts";

const doc = (over: Record<string, unknown> = {}, step: Record<string, unknown> = {}): Record<string, unknown> => ({
  lara: "explainer", v: 1, title: "Why the derivative is a slope", concepts: ["c/derivative"], gist: "The slope of the tangent is the derivative.",
  steps: [{ idea: "A secant joins two points of the curve.", ...step }], ...over,
});
const withScene = (scene: unknown): Record<string, unknown> => doc({}, { scene });
const paths = (v: unknown): string[] => {
  const r = validateExplainer(v);
  return r.ok ? [] : r.errors.map((e) => e.path);
};
const words = (v: unknown): string => {
  const r = validateExplainer(v);
  return r.ok ? "" : r.errors.map((e) => e.path + ": " + e.message).join("\n");
};
const BELL = String.fromCharCode(7);
/** Every number anywhere in the shapes. */
function numbers(v: unknown, out: number[] = []): number[] {
  if (typeof v === "number") out.push(v);
  else if (Array.isArray(v)) for (const x of v) numbers(x, out);
  else if (typeof v === "object" && v !== null) for (const x of Object.values(v)) numbers(x, out);
  return out;
}

/** A whole explainer as an agent would write it, every kind of picture once. */
export const FULL: ExplainerDoc = {
  lara: "explainer", v: 1, title: "The derivative, step by step", concepts: ["c/derivative", "c/limit"],
  gist: "A secant turns into the tangent, and the tangent's slope is the derivative.",
  steps: SCENE_KINDS.map((k, i) => ({ idea: "Step " + (i + 1) + " shows a " + k + ".", ...(i === 0 ? { math: "f'(x) = \\lim_{h \\to 0} \\frac{f(x+h) - f(x)}{h}" } : {}), scene: SCENE_EXAMPLES[k] })).slice(0, 8),
  newIdeas: [{ name: "Lipschitz continuity", why: "a bound on how fast a function can change" }],
};

describe("good documents pass", () => {
  const good: [string, unknown][] = [
    ["the smallest: one step of words", doc()],
    ["a step with maths and inline maths in its words", doc({}, { idea: "The slope is $\\frac{\\Delta y}{\\Delta x}$.", math: "m = \\frac{y_2 - y_1}{x_2 - x_1}", say: "Rise over run. That is $m$." })],
    ["no concepts, a new idea", doc({ concepts: [], newIdeas: [{ name: "Hyperreal numbers" }] })],
    ...SCENE_KINDS.map((k): [string, unknown] => ["the example of " + k, withScene(SCENE_EXAMPLES[k])]),
    ["a graph of two curves with every part", withScene({ kind: "graph", x: [-2, 2], y: [-1, 4], curves: [{ fn: "x^2" }, { fn: "2x - 1", label: "t" }], points: [{ x: 1 }, { x: 0, y: 3, label: "Q" }], tangent: { at: 1 }, secant: { from: -1, to: 1.5 }, area: { from: 0, to: 1, curve: 1 } })],
    ["the full document, every kind", FULL],
  ];
  for (const [name, v] of good) test(name, () => expect(words(v)).toBe(""));
});

describe("bad documents are refused, each at its path with a plain reason", () => {
  const bad: [string, unknown, string, RegExp][] = [
    ["not an object", "hello", "", /one JSON object/],
    ["the wrong format name", doc({ lara: "slides" }), "lara", /must be one of/],
    ["the wrong version", doc({ v: 2 }), "v", /at most 1/],
    ["an unknown top field", doc({ html: "<b>x</b>" }), "html", /unknown field/],
    ["an unknown step field", doc({}, { code: "alert(1)" }), "steps[0].code", /unknown field/],
    ["an unknown scene kind", withScene({ kind: "video", url: "x" }), "steps[0].scene.kind", /must be one of "graph"/],
    ["an unknown scene field", withScene({ kind: "graph", x: [0, 1], curves: [{ fn: "x" }], colour: "red" }), "steps[0].scene.colour", /unknown field/],
    ["no steps", doc({ steps: [] }), "steps", /at least 1/],
    ["too many steps", doc({ steps: Array.from({ length: EXPLAINER_LIMITS.steps + 1 }, () => ({ idea: "x" })) }), "steps", /at most 8/],
    ["too many concepts", doc({ concepts: ["a", "b", "c", "d", "e", "f", "g"] }), "concepts", /at most 6/],
    ["a long idea", doc({}, { idea: "x".repeat(301) }), "steps[0].idea", /at most 300/],
    ["an empty title", doc({ title: " " }), "title", /must not be empty/],
    ["a control character", doc({ gist: "a" + BELL + "b" }), "gist", /control characters/],
    ["a doubled backslash", doc({}, { math: "\\\\frac{1}{2}" }), "steps[0].math", /doubled backslash/],
    ["maths that does not read", doc({}, { math: "\\frac{1}{" }), "steps[0].math", /does not read/],
    ["an odd count of dollar signs", doc({}, { idea: "The slope $m is steep." }), "steps[0].idea", /odd number of \$/],
    ["a formula of y in a curve", withScene({ kind: "graph", x: [0, 1], curves: [{ fn: "y^2" }] }), "steps[0].scene.curves[0].fn", /unknown letter y/],
    ["a point outside x", withScene({ kind: "graph", x: [0, 1], curves: [{ fn: "x" }], points: [{ x: 5 }] }), "steps[0].scene.points[0].x", /inside x/],
    ["a backwards range", withScene({ kind: "tangent", fn: "x^2", x: [3, -3] }), "steps[0].scene.x", /smaller to larger/],
    ["too many rectangles", withScene({ kind: "area", fn: "x", x: [0, 1], from: 0, to: 1, counts: [500] }), "steps[0].scene.counts[0]", /at most 64/],
    ["a figure naming an unknown point", withScene({ kind: "figure", points: [{ name: "A", at: [0, 0] }], segments: [["A", "B"]] }), "steps[0].scene.segments[0][1]", /no point is named "B"/],
    ["an edge to an unknown node", withScene({ kind: "nodes", nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }], edges: [{ from: "a", to: "z" }] }), "steps[0].scene.edges[0].to", /no node has the id/],
    ["a rewrite of one line", withScene({ kind: "rewrite", lines: [{ math: "x" }] }), "steps[0].scene.lines", /at least 2/],
    ["a huge number", withScene({ kind: "vectors", a: [1e9, 0], b: [1, 1] }), "steps[0].scene.a[0]", /at most/],
  ];
  for (const [name, v, path, message] of bad) {
    test(name, () => {
      expect(paths(v)).toContain(path);
      expect(words(v)).toMatch(message);
    });
  }
  test("nesting past the limit is refused before anything else", () => {
    let deep: unknown = 1;
    for (let i = 0; i < 12; i += 1) deep = [deep];
    expect(paths(doc({}, { scene: { kind: "graph", x: deep } }))).toEqual([""]);
  });
  test("text: oversize refused before parsing, a fenced reply read, broken JSON named", () => {
    expect(parseExplainer("x".repeat(EXPLAINER_LIMITS.chars + 1)).ok).toBe(false);
    const fence = String.fromCharCode(96).repeat(3);
    expect(parseExplainer(fence + "json\n" + JSON.stringify(doc()) + "\n" + fence).ok).toBe(true);
    const broken = parseExplainer("{not json");
    expect(broken.ok ? "" : broken.errors[0]?.message).toMatch(/not JSON/);
  });
  test("every error of a document is listed at once, so one repair round can fix them all", () => {
    expect(paths(doc({ title: 3, html: 1 }, { math: "\\frac{", code: 1 })).sort()).toEqual(["html", "steps[0].code", "steps[0].math", "title"].sort());
  });
});

describe("the renderer", () => {
  test("each kind draws: frames change, nothing is not finite, the end shows more than the start", () => {
    for (const k of SCENE_KINDS) {
      for (const frame of ["wide", "compact"] as const) {
        const s = buildStep({ idea: "A step. It has two sentences.", scene: SCENE_EXAMPLES[k] as ExplainerScene }, 0, frame);
        const end = render(s, 1);
        const start = render(s, 0);
        expect([k, frame, end.length > start.length]).toEqual([k, frame, true]);
        const bad = numbers(end).filter((n) => !Number.isFinite(n));
        expect([k, bad.length]).toEqual([k, 0]);
      }
    }
  });

  test("the scene's structure: one part a step, its maker by kind, the step's words leading each part", () => {
    const scene = explainerScene(FULL);
    expect(scene.title).toBe(FULL.title);
    expect(scene.steps.map((s) => s.maker)).toEqual(["plot", "derivative", "limit", "riemann", "numberLine", "proof", "figure", "nodes"]);
    expect(scene.steps.map((s) => s.narration.sentences[0])).toEqual(FULL.steps.map((s) => s.idea));
    expect(scene.firsts.length).toBe(FULL.steps.length + 1);
    // The parts' shapes at the end, by kind of shape: a snapshot of structure, not of pixels.
    const kinds = scene.steps.map((s) => s.maker + ": " + [...new Set(render(s, 1).map((x) => x.kind))].sort().join(","));
    expect(kinds).toMatchSnapshot();
  });

  test("a plain picture takes one beat a sentence; a kit picture keeps its own beats, the step's words on the first", () => {
    const plain = buildStep({ idea: "x", say: "One. Two. Three.", scene: SCENE_EXAMPLES.graph }, 0, "wide");
    expect(plain.slots.length).toBe(3);
    const kit = buildStep({ idea: "Watch the slope.", scene: SCENE_EXAMPLES.tangent }, 1, "wide");
    expect(kit.narration.sentences[0]).toBe("Watch the slope.");
    expect(kit.slots.length).toBe(5);
    // One sentence for each of its beats replaces the kit's own words, so nothing generic is said.
    const own = buildStep({ idea: "x", say: "The line. One open stretch.", scene: { kind: "numberLine", range: [0, 6], intervals: [{ from: 2, to: 4, left: "open", right: "open" }] } }, 2, "wide");
    expect(own.narration.sentences).toEqual(["The line.", "One open stretch."]);
  });

  test("fewer sentences than beats: the step's own words replace the kit's bare count of points", () => {
    // The Cauchy explainer's step: two sentences, three beats (the line, the strip, the points).
    const say = "Here are the first terms of one over n. From the fourth term on, every term lies in the shaded strip, so any two of them are less than a quarter apart.";
    const scene = { kind: "numberLine" as const, range: [-0.2, 1.2] as const, intervals: [{ from: 0, to: 0.25, left: "open" as const }], points: [1, 0.5, 0.3333, 0.25, 0.2, 0.1667].map((at) => ({ at })) };
    const s = buildStep({ idea: "Try it.", say, scene }, 3, "wide");
    expect(s.slots).toEqual(["line", "interval1", "points"]);
    expect(s.narration.sentences[0]).toBe("Here are the first terms of one over n.");
    expect(s.narration.sentences[2]).toBe("From the fourth term on, every term lies in the shaded strip, so any two of them are less than a quarter apart.");
    expect(s.narration.sentences.some((x) => /points are marked/.test(x))).toBe(false);
    // One sentence still opens the picture; a kit with no generic beat keeps its own words.
    expect(ownWords(["One."], s)).toBeNull();
    expect(ownWords(["One.", "Two."], { slots: ["a", "b", "c"] })).toBeNull();
    expect(ownWords(["One.", "Two.", "Three."], { slots: ["a", "b", "c", "d"], generic: ["d"] })).toEqual({ a: "One.", d: "Two. Three." });
  });

  test("a step of words alone writes its formula, and its words, so the stage is never empty", () => {
    const withMath = buildStep({ idea: "So.", math: "e^{i\\pi} + 1 = 0" }, 0, "wide");
    expect(render(withMath, 1).length).toBeGreaterThan(3);
    expect(render(buildStep({ idea: "So." }, 0, "wide"), 1).length).toBeGreaterThan(0);
  });

  test("captions: sentences split outside mathematics and numbers, at most four", () => {
    expect(sentencesOfSay("Take $x = 2.5$. Then $y. = 1$ holds! Done?")).toEqual(["Take $x = 2.5$.", "Then $y. = 1$ holds!", "Done?"]);
    expect(sentencesOfSay("A. B. C. D. E.")).toEqual(["A.", "B.", "C.", "D. E."]);
  });
});

test("the format's own description holds every kind and its example, and the example draws", () => {
  const spec = formatSpec();
  for (const k of SCENE_KINDS) expect(spec).toContain(JSON.stringify(SCENE_EXAMPLES[k]));
  expect(spec.length).toBeLessThan(6000);
});

test("search text holds the title, the gist, each idea and formula, and the new ideas", () => {
  const t = explainerText(FULL);
  for (const part of [FULL.title, FULL.gist, FULL.steps[1]!.idea, "Lipschitz continuity", "\\lim_{h \\to 0}"]) expect(t).toContain(part);
});

describe("Watch plays one scene a step", () => {
  test("each step is its own scene, titled by its idea in plain words, and together they say what the whole says", () => {
    const steps = explainerSteps(FULL);
    const whole = explainerScene(FULL);
    expect(steps.length).toBe(FULL.steps.length);
    expect(steps.flatMap((s) => sentencesOf(s.narration))).toEqual([...sentencesOf(whole.narration)]);
    for (const s of steps) expect(s.title.length).toBeLessThanOrEqual(STEP_TITLE_CHARS + 1);
  });
  test("a step title says its mathematics in words, never as LaTeX, and is cut at a word", () => {
    expect(stepTitle({ idea: "Try $x_n = \\frac{1}{n}$. Take two terms." })).toBe("Try x sub n equals one over n");
    expect(stepTitle({ idea: "Compare this with convergence. There, terms get close." })).toBe("Compare this with convergence");
    const long = stepTitle({ idea: "Going there and back changes nothing at all, in either order." });
    expect(long.endsWith("…")).toBe(true);
    expect(long).not.toMatch(/[$\\]/);
  });
  test("a step with no picture shows its idea and its formula on the stage, not an empty stage", () => {
    const s = buildStep({ idea: "If $7x + 9$ is even, then $x$ is odd.", math: "7x + 9 = 2k" }, 0, "wide");
    const shapes = render(s, 1, {});
    // Words and formula both drawn: more than the formula alone draws.
    const formulaOnly = render(buildStep({ idea: "x", math: "7x + 9 = 2k" }, 0, "wide"), 1, {});
    expect(shapes.length).toBeGreaterThan(formulaOnly.length);
    expect(s.description).toContain("seven x");
  });
  test("long words wrap into lines no wider than the stage, a formula never split", () => {
    const { lines, size } = wordLines("The decimals $1, 1.4, 1.41, 1.414, \\dots$ of $\\sqrt{2}$ are rational, and they bunch together, yet their limit is not rational.", 600, 30);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.length).toBeLessThanOrEqual(5);
    expect(size).toBeLessThanOrEqual(30);
    expect(lines.some((l) => l.includes("\\sqrt{2}"))).toBe(true);
  });
});

test("a unit circle names its angle as the document does: its own name, else the variable after sin or cos, else theta", () => {
  expect(angleOf({ idea: "The across-coordinate is $\\cos x$ and the up one $\\sin x$." })).toBe("x");
  expect(angleOf({ idea: "Take $\\sin^2\\theta$." })).toBe("\\theta");
  expect(angleOf({ idea: "No trig here." })).toBeUndefined();
  expect(angleOf({ idea: "$\\cos x$" }, "t")).toBe("t");
  const s = buildStep({ idea: "Its height is $\\sin x$.", scene: { kind: "unitCircle", show: ["sin"] } }, 0, "wide");
  expect(JSON.stringify(render(s, 1))).not.toContain("θ");
  expect(validateExplainer(doc({}, { scene: { kind: "unitCircle", angle: "\\frac{" } })).ok).toBe(false);
});

test("a step may carry its own short title, the chapter's name in the player; a long one is refused", () => {
  const doc = (title: unknown) => ({ lara: "explainer", v: 1, title: "T", concepts: [], gist: "G.", steps: [{ title, idea: "From both sides they head for 6." }] });
  const ok = validateExplainer(doc("Two sides close in"));
  expect(ok.ok).toBe(true);
  if (ok.ok) {
    expect(ok.value.steps[0]!.title).toBe("Two sides close in");
    expect(stepTitle(ok.value.steps[0]!)).toBe("Two sides close in");
  }
  expect(validateExplainer(doc("x".repeat(33))).ok).toBe(false);
  expect(formatSpec()).toContain("title of a step");
  // A thin one-word title ("4 Limit") and a step number are asked against by name.
  expect(formatSpec()).toMatch(/2 to 4 plain words.*not a bare "Limit".*no step number/);
});
