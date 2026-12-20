/**
 * "lara-explainer" v1: one compact JSON document an agent writes in one reply, and the person keeps. It holds a title,
 * the course concepts it explains, a gist, and steps: each step one idea in plain words, optional mathematics, an
 * optional picture described with a small closed vocabulary paj draws, and what to say. No code, HTML or script: a
 * strict check refuses any unknown field, any oversize part and any formula kvot cannot read, each with its path and
 * a plain reason, so one repair round can name what to fix.
 */
import { badString, ExplainError, issuesOf, S, type ExplainIssue, type Schema } from "../explain/check.ts";
import { texReads } from "../explain/expr.ts";
import { buildStep } from "./render.ts";

export const EXPLAINER_FORMAT = "lara-explainer";
export const EXPLAINER_VERSION = 1;

/** The most a document may hold. */
export const EXPLAINER_LIMITS = { chars: 24_000, steps: 8, concepts: 6, newIdeas: 5, depth: 7, sentences: 4 } as const;

export type Range = readonly [number, number];

/** A picture, by kind; each kind is one thing paj's explain kit draws. */
export type ExplainerScene =
  | { readonly kind: "graph"; readonly x: Range; readonly y?: Range; readonly curves: readonly { readonly fn: string; readonly label?: string }[]; readonly points?: readonly { readonly x: number; readonly y?: number; readonly curve?: number; readonly label?: string }[]; readonly tangent?: { readonly at: number; readonly curve?: number }; readonly secant?: { readonly from: number; readonly to: number; readonly curve?: number }; readonly area?: { readonly from: number; readonly to: number; readonly curve?: number } }
  | { readonly kind: "tangent"; readonly fn: string; readonly x: Range; readonly from?: number; readonly to?: number; readonly trace?: boolean }
  | { readonly kind: "secant"; readonly fn: string; readonly x: Range; readonly at: number; readonly h?: number }
  | { readonly kind: "area"; readonly fn: string; readonly x: Range; readonly from: number; readonly to: number; readonly counts?: readonly number[] }
  | { readonly kind: "numberLine"; readonly range: Range; readonly intervals?: readonly { readonly from: number | null; readonly to: number | null; readonly left?: "open" | "closed"; readonly right?: "open" | "closed"; readonly label?: string }[]; readonly points?: readonly { readonly at: number; readonly label?: string }[] }
  | { readonly kind: "rewrite"; readonly lines: readonly { readonly math: string; readonly why?: string }[] }
  | { readonly kind: "figure"; readonly points: readonly { readonly name: string; readonly at: Range }[]; readonly segments?: readonly (readonly [string, string])[]; readonly polygons?: readonly (readonly string[])[]; readonly circles?: readonly { readonly center: string; readonly radius: number }[] }
  | { readonly kind: "nodes"; readonly nodes: readonly { readonly id: string; readonly label: string }[]; readonly edges?: readonly { readonly from: string; readonly to: string; readonly label?: string }[]; readonly directed?: boolean }
  | { readonly kind: "vectors"; readonly a: Range; readonly b: Range; readonly scale?: number }
  | { readonly kind: "unitCircle"; readonly show?: readonly ("sin" | "cos")[]; readonly angle?: string };

export type SceneKind = ExplainerScene["kind"];

export interface ExplainerStep {
  /** The step's short name, its chapter in the player: two to four words ("Two sides close in"), no step number; derived from the idea when left out or thin. */
  readonly title?: string;
  /** One idea, in plain words; inline mathematics between dollar signs. */
  readonly idea: string;
  /** The step's formula, in LaTeX, shown under the idea. */
  readonly math?: string;
  /** What is said while the step plays, one to four sentences; the idea when left out. */
  readonly say?: string;
  readonly scene?: ExplainerScene;
}

export interface ExplainerDoc {
  readonly lara: "explainer";
  readonly v: 1;
  readonly title: string;
  /** Ids of the course concepts it explains. */
  readonly concepts: readonly string[];
  /** The whole explainer in one or two sentences. */
  readonly gist: string;
  readonly steps: readonly ExplainerStep[];
  /** Ideas it uses that no course concept is: listed as not in the course yet, never made into concepts. */
  readonly newIdeas?: readonly { readonly name: string; readonly why?: string }[];
}

export type ExplainerResult = { readonly ok: true; readonly value: ExplainerDoc } | { readonly ok: false; readonly errors: readonly ExplainIssue[] };

const RANGE = S.pair(S.num());
const FN = S.str(160);
const TEX_LABEL = S.str(30);
const END = S.oneOf("open", "closed");
const CURVE_INDEX = S.int(0, 2);
const NAME = S.str(12);

/** Each kind's fields; any other field is refused. */
export const SCENE_SCHEMAS: Readonly<Record<SceneKind, Schema>> = {
  graph: S.obj({
    kind: S.oneOf("graph"), x: RANGE, y: RANGE,
    curves: S.list(S.obj({ fn: FN, label: TEX_LABEL }, ["label"]), 3, 1),
    points: S.list(S.obj({ x: S.num(), y: S.num(), curve: CURVE_INDEX, label: TEX_LABEL }, ["y", "curve", "label"]), 6),
    tangent: S.obj({ at: S.num(), curve: CURVE_INDEX }, ["curve"]),
    secant: S.obj({ from: S.num(), to: S.num(), curve: CURVE_INDEX }, ["curve"]),
    area: S.obj({ from: S.num(), to: S.num(), curve: CURVE_INDEX }, ["curve"]),
  }, ["y", "points", "tangent", "secant", "area"]),
  tangent: S.obj({ kind: S.oneOf("tangent"), fn: FN, x: RANGE, from: S.num(), to: S.num(), trace: S.bool }, ["from", "to", "trace"]),
  secant: S.obj({ kind: S.oneOf("secant"), fn: FN, x: RANGE, at: S.num(), h: S.num() }, ["h"]),
  area: S.obj({ kind: S.oneOf("area"), fn: FN, x: RANGE, from: S.num(), to: S.num(), counts: S.list(S.int(1, 64), 4, 1) }, ["counts"]),
  numberLine: S.obj({
    kind: S.oneOf("numberLine"), range: RANGE,
    intervals: S.list(S.obj({ from: S.maybeNull(S.num()), to: S.maybeNull(S.num()), left: END, right: END, label: S.str(60) }, ["left", "right", "label"]), 4),
    points: S.list(S.obj({ at: S.num(), label: S.str(40) }, ["label"]), 6),
  }, ["intervals", "points"]),
  rewrite: S.obj({ kind: S.oneOf("rewrite"), lines: S.list(S.obj({ math: S.str(160), why: S.str(80) }, ["why"]), 6, 2) }),
  figure: S.obj({
    kind: S.oneOf("figure"),
    points: S.list(S.obj({ name: NAME, at: S.pair(S.num(-100, 100)) }), 10, 1),
    segments: S.list(S.pair(NAME), 12),
    polygons: S.list(S.list(NAME, 8, 3), 3),
    circles: S.list(S.obj({ center: NAME, radius: S.num(0.001, 100) }), 3),
  }, ["segments", "polygons", "circles"]),
  nodes: S.obj({
    kind: S.oneOf("nodes"),
    nodes: S.list(S.obj({ id: S.str(24), label: S.str(40) }), 10, 2),
    edges: S.list(S.obj({ from: S.str(24), to: S.str(24), label: S.str(30) }, ["label"]), 16),
    directed: S.bool,
  }, ["edges", "directed"]),
  vectors: S.obj({ kind: S.oneOf("vectors"), a: S.pair(S.num(-8, 8)), b: S.pair(S.num(-8, 8)), scale: S.num(-4, 4) }, ["scale"]),
  unitCircle: S.obj({ kind: S.oneOf("unitCircle"), show: S.list(S.oneOf("sin", "cos"), 2, 1), angle: TEX_LABEL }, ["show", "angle"]),
};

export const SCENE_KINDS = Object.keys(SCENE_SCHEMAS) as SceneKind[];

/** What each kind draws, in one line, for the format's description. */
export const SCENE_ABOUT: Readonly<Record<SceneKind, string>> = {
  graph: "axes and 1 to 3 curves y = f(x), with optional points, one tangent line, one secant line and one shaded area under a curve; parts appear one by one",
  tangent: "a point sliding along a curve carrying its tangent and slope; trace true also draws the derivative curve",
  secant: "a secant through x = at and at + h turning into the tangent as h shrinks",
  area: "rectangles under a curve from 'from' to 'to', refined (counts) to the integral",
  numberLine: "a number line with up to 4 intervals (null for infinity, open or closed ends) and up to 6 points",
  rewrite: "2 to 6 formulas, each rewritten from the one above, the change highlighted, a short reason beside it",
  figure: "named points (x, y) joined by segments, polygons and circles: simple geometry",
  nodes: "2 to 10 named nodes round a circle and the edges between them (arrows when directed)",
  vectors: "two vectors added tip to tail, and one scaled",
  unitCircle: "the unit circle, an angle, and sine and cosine traced as waves; angle names the angle in LaTeX as the document writes it (\"x\" or \"\\theta\", the default)",
};

/** A small example of each kind, that draws; copied into the format's description. */
export const SCENE_EXAMPLES: Readonly<Record<SceneKind, ExplainerScene>> = {
  graph: { kind: "graph", x: [-1, 3], curves: [{ fn: "x^2", label: "f" }], points: [{ x: 1, label: "P" }], tangent: { at: 1 } },
  tangent: { kind: "tangent", fn: "\\sin(x)", x: [-3, 3] },
  secant: { kind: "secant", fn: "\\frac{x^2}{2}", x: [-1, 3], at: 1 },
  area: { kind: "area", fn: "x^2", x: [-0.5, 2.5], from: 0, to: 2 },
  numberLine: { kind: "numberLine", range: [-2, 5], intervals: [{ from: 1, to: 3, right: "open" }] },
  rewrite: { kind: "rewrite", lines: [{ math: "(a+b)^2" }, { math: "a^2 + 2ab + b^2", why: "expand" }] },
  figure: { kind: "figure", points: [{ name: "A", at: [0, 0] }, { name: "B", at: [4, 0] }, { name: "C", at: [0, 3] }], polygons: [["A", "B", "C"]] },
  nodes: { kind: "nodes", nodes: [{ id: "a", label: "limit" }, { id: "b", label: "derivative" }], edges: [{ from: "a", to: "b" }], directed: true },
  vectors: { kind: "vectors", a: [3, 1], b: [1, 2] },
  unitCircle: { kind: "unitCircle", show: ["sin"], angle: "x" },
};

const CONCEPT_ID = S.str(120);
const STEP: Schema = S.obj({ title: S.str(32), idea: S.str(300), math: S.str(200), say: S.str(500), scene: S.obj({}, []) }, ["title", "math", "say", "scene"]);
const DOC: Schema = S.obj({
  lara: S.oneOf("explainer"),
  v: { t: "num", min: 1, max: 1, int: true },
  title: S.str(80),
  concepts: S.list(CONCEPT_ID, EXPLAINER_LIMITS.concepts),
  gist: S.str(280),
  steps: S.list(STEP, EXPLAINER_LIMITS.steps, 1),
  newIdeas: S.list(S.obj({ name: S.str(60), why: S.str(160) }, ["why"]), EXPLAINER_LIMITS.newIdeas),
}, ["newIdeas"]);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** True when lists and objects nest more than limit deep; walks with its own stack, so no input can overflow it. */
function deeperThan(v: unknown, limit: number): boolean {
  const stack: [unknown, number][] = [[v, 0]];
  while (stack.length > 0) {
    const [x, d] = stack.pop()!;
    const kids = Array.isArray(x) ? x : isRecord(x) ? Object.values(x) : undefined;
    if (kids === undefined) continue;
    if (d + 1 > limit) return true;
    for (const k of kids) stack.push([k, d + 1]);
  }
  return false;
}

/**
 * The sentences of a caption: split after . ! or ? followed by a space, never inside $...$ and never in a number
 * such as 2.5. At most EXPLAINER_LIMITS.sentences; any more are joined to the last.
 */
export function sentencesOfSay(text: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inMath = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i] as string;
    if (ch === "\\" && i + 1 < text.length) {
      cur += ch + text[i + 1];
      i += 1;
      continue;
    }
    if (ch === "$") inMath = !inMath;
    cur += ch;
    if (!inMath && /[.!?]/.test(ch) && (i + 1 === text.length || /\s/.test(text[i + 1] as string))) {
      if (cur.trim() !== "") out.push(cur.trim());
      cur = "";
    }
  }
  if (cur.trim() !== "") out.push(cur.trim());
  const max = EXPLAINER_LIMITS.sentences;
  return out.length <= max ? out : [...out.slice(0, max - 1), out.slice(max - 1).join(" ")];
}

/** Why the inline mathematics of a sentence does not read, or null: an odd count of dollar signs, or a formula kvot refuses. */
function inlineMathIssue(text: string): string | null {
  const parts = text.split("$");
  if (parts.length % 2 === 0) return "has an odd number of $ signs; put each formula between two";
  for (let i = 1; i < parts.length; i += 2) {
    const bad = texReads(parts[i] ?? "");
    if (bad !== null) return "the formula $" + parts[i] + "$ does not read: " + bad;
  }
  return null;
}

/** Checks a document value from JSON: every field, size and formula, and that every picture draws. */
export function validateExplainer(value: unknown): ExplainerResult {
  if (deeperThan(value, EXPLAINER_LIMITS.depth)) return { ok: false, errors: [{ path: "", message: "is nested more than " + EXPLAINER_LIMITS.depth + " deep" }] };
  if (!isRecord(value)) return { ok: false, errors: [{ path: "", message: "must be one JSON object" }] };
  const steps = Array.isArray(value["steps"]) ? value["steps"] : null;
  // The steps' scenes are checked by their kind below; the document's own schema sees them as empty objects.
  const shallow = steps === null ? value : { ...value, steps: steps.map((s) => (isRecord(s) && isRecord(s["scene"]) ? { ...s, scene: {} } : s)) };
  const errors: ExplainIssue[] = issuesOf(DOC, shallow, "");
  if (steps !== null) {
    steps.slice(0, EXPLAINER_LIMITS.steps).forEach((s: unknown, i) => {
      if (!isRecord(s)) return;
      const path = "steps[" + i + "]";
      for (const field of ["title", "idea", "say"] as const) {
        const t = s[field];
        if (typeof t === "string" && badString(t) === null) {
          const bad = inlineMathIssue(t);
          if (bad !== null) errors.push({ path: path + "." + field, message: bad });
        }
      }
      if (typeof s["math"] === "string" && badString(s["math"]) === null) {
        const bad = texReads(s["math"]);
        if (bad !== null) errors.push({ path: path + ".math", message: "does not read as LaTeX: " + bad });
      }
      const scene = s["scene"];
      if (scene === undefined) return;
      if (!isRecord(scene)) return;
      const kind = scene["kind"];
      if (typeof kind !== "string" || !(SCENE_KINDS as readonly string[]).includes(kind)) {
        errors.push({ path: path + ".scene.kind", message: "must be one of " + SCENE_KINDS.map((k) => JSON.stringify(k)).join(", ") });
        return;
      }
      const own = issuesOf(SCENE_SCHEMAS[kind as SceneKind], scene, path + ".scene");
      errors.push(...own);
      if (own.length > 0) return;
      // The picture is drawn once here, so a formula it cannot plot or a point outside its range is named now.
      try {
        buildStep(s as unknown as ExplainerStep, i, "wide");
      } catch (e) {
        if (!(e instanceof ExplainError)) throw e;
        for (const issue of e.issues) errors.push({ path: path + ".scene" + sceneField(kind as SceneKind, issue.path), message: issue.message });
      }
    });
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, value: value as unknown as ExplainerDoc };
}

/** A maker's path ("data.domain") as the scene's own field (".x"). */
function sceneField(kind: SceneKind, makerPath: string): string {
  const p = makerPath.replace(/^data\.?/, "").replace(/^narration.*$/, "");
  const renamed: Readonly<Record<string, string>> =
    kind === "tangent" ? { domain: "x" } : kind === "secant" ? { domain: "x", a: "at" } : kind === "area" ? { domain: "x", interval: "from" } : kind === "rewrite" ? { steps: "lines" } : {};
  const head = /^[A-Za-z]+/.exec(p)?.[0] ?? "";
  const rest = p.slice(head.length).replace(/\.tex$/, ".math").replace(/\.reason$/, ".why");
  const name = renamed[head] ?? head;
  return name === "" ? "" : "." + name + rest;
}

/** Reads a document from JSON text, refusing oversize text before it is parsed. A fenced reply is read too. */
export function parseExplainer(text: string): ExplainerResult {
  if (text.length > EXPLAINER_LIMITS.chars) return { ok: false, errors: [{ path: "", message: "is " + text.length + " characters; at most " + EXPLAINER_LIMITS.chars }] };
  const bare = text.trim().replace(/^\x60\x60\x60(?:json)?\s*/i, "").replace(/\s*\x60\x60\x60$/, "");
  let value: unknown;
  try {
    value = JSON.parse(bare);
  } catch (e) {
    return { ok: false, errors: [{ path: "", message: "is not JSON: " + (e instanceof Error ? e.message : String(e)) }] };
  }
  return validateExplainer(value);
}

/** Every error as one line, path first, for a repair round and for a log. */
export const issueLines = (errors: readonly ExplainIssue[]): string[] => errors.map((e) => (e.path === "" ? e.message : e.path + ": " + e.message));

/** The searchable text of a document: title, gist, and each step's idea, mathematics and words. */
export function explainerText(doc: ExplainerDoc): string {
  const lines = [doc.title, doc.gist];
  for (const s of doc.steps) {
    lines.push(s.idea);
    if (s.math !== undefined) lines.push(s.math);
    if (s.say !== undefined && s.say !== s.idea) lines.push(s.say);
  }
  for (const n of doc.newIdeas ?? []) lines.push(n.name);
  return lines.join("\n");
}

/**
 * The format as an agent reads it: the shape, the rules and an example of each picture. Written from the same data
 * the check uses, so the description and the check cannot drift apart.
 */
export function formatSpec(): string {
  const kinds = SCENE_KINDS.map((k) => "- " + k + ": " + SCENE_ABOUT[k] + ". Example: " + JSON.stringify(SCENE_EXAMPLES[k]));
  return [
    "Reply with one JSON object, the lara-explainer format, version 1:",
    '{"lara":"explainer","v":1,"title":"...","concepts":["<course concept id>"],"gist":"...","steps":[{"title":"...","idea":"...","math":"...","say":"...","scene":{...}}],"newIdeas":[{"name":"...","why":"..."}]}',
    "Rules:",
    "- title at most 80 characters; gist one or two plain sentences, at most 280.",
    "- concepts: ids from the context only (at most " + EXPLAINER_LIMITS.concepts + "). An idea you use that has no id there goes in newIdeas (at most " + EXPLAINER_LIMITS.newIdeas + "); never invent an id.",
    "- steps: 1 to " + EXPLAINER_LIMITS.steps + ", in order, each one idea in plain words (idea, at most 300 characters); say nothing twice.",
    "- title of a step: its chapter's short name, 2 to 4 plain words that say what the step shows, at most 32 characters, as \"Two sides close in\" (not a bare \"Limit\"); no step number, never a cut sentence, never ending on the, a, of, and, to or is.",
    "- math: optional, one LaTeX formula for the step. Inline maths in idea and say goes between $ signs. Write one backslash, as \\\\frac in JSON.",
    "- say: optional, 1 to " + EXPLAINER_LIMITS.sentences + " sentences spoken while the step plays; the idea is spoken when it is left out. A graph, figure or nodes picture shows one part per sentence. Any other picture has its own beats (tangent, secant, area: 5; rewrite: one per line; numberLine: 1 + intervals + 1 if points; vectors: 4, 5 with scale; unitCircle: 3 or 4): one sentence per beat replaces its own words, else your first sentence opens it, your next ones replace its bare count of points, and it says the rest.",
    "- scene: optional, a picture of one of these kinds, with exactly these fields; nothing else is drawn:",
    ...kinds,
    "- Formulas to plot (fn) use x only, numbers, + - * / ^, \\\\frac, \\\\sqrt, |x|, \\\\sin \\\\cos \\\\tan \\\\ln \\\\exp and pi or e. Labels are short LaTeX.",
    "- No other field anywhere. No code, HTML or links.",
  ].join("\n");
}
