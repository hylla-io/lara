/**
 * Explainers as compact JSON an agent can write: a list of scenes, each naming a maker and its data. The spec is
 * checked before anything is drawn, with every error at its path; unknown makers, unknown fields, oversize data,
 * control characters and doubled backslashes are refused. Edits name a scene by its id.
 */
import { makeDerivative, makeEpsilonDelta, makeLimit, makeRiemann, DERIVATIVE_PARTS, DERIVATIVE_SCHEMA, EPSILON_DELTA_PARTS, EPSILON_DELTA_SCHEMA, LIMIT_PARTS, LIMIT_SCHEMA, RIEMANN_PARTS, RIEMANN_SCHEMA } from "./calculus.ts";
import { ExplainError, issuesOf, S, type ExplainIssue, type Schema } from "./check.ts";
import { CAYLEY_PARTS, CAYLEY_SCHEMA, makeCayleyTable, makeSymmetries, SYMMETRIES_PARTS, SYMMETRIES_SCHEMA } from "./group.ts";
import type { ThemeName } from "../theme.ts";
import { EXPLAIN_ROLES, THEME_NAMES, type ExplainOptions, type FrameKind, type ExplainRole, type ExplainScene } from "./kit.ts";
import { makeNumberLine, NUMBER_LINE_PARTS, NUMBER_LINE_SCHEMA } from "./line.ts";
import { makeMatrix, makeVectors, MATRIX_PARTS, MATRIX_SCHEMA, VECTORS_PARTS, VECTORS_SCHEMA } from "./linear.ts";
import { makeSlopeField, SLOPE_FIELD_PARTS, SLOPE_FIELD_SCHEMA } from "./ode.ts";
import { makeProof, PROOF_PARTS, PROOF_SCHEMA } from "./proof.ts";
import { sequence, type SequenceScene, type Transition } from "./sequence.ts";
import { makeUnitCircle, UNIT_CIRCLE_PARTS, UNIT_CIRCLE_SCHEMA } from "./trig.ts";

export interface MakerEntry {
  readonly about: string;
  readonly schema: Schema;
  readonly parts: Readonly<Record<string, ExplainRole>>;
  /** Data that draws, to copy from. */
  readonly example: unknown;
  // The maker checks its own data, so it takes it unchecked here.
  readonly make: (data: never, options: ExplainOptions) => ExplainScene;
}

/** Every maker a spec may name. */
export const MAKERS = {
  derivative: { about: "a graph with a moving point, its tangent and slope, tracing the derivative", schema: DERIVATIVE_SCHEMA, parts: DERIVATIVE_PARTS, example: { fn: "\\sin(x) + x/2", domain: [-4, 4] }, make: makeDerivative },
  limit: { about: "a secant through a and a + h turning into the tangent as h goes to zero", schema: LIMIT_SCHEMA, parts: LIMIT_PARTS, example: { fn: "x^2/2", domain: [-1, 3], a: 1 }, make: makeLimit },
  riemann: { about: "Riemann rectangles refining to the area under a curve, the integral", schema: RIEMANN_SCHEMA, parts: RIEMANN_PARTS, example: { fn: "x^2", domain: [-0.5, 2.5], interval: [0, 2] }, make: makeRiemann },
  epsilonDelta: { about: "epsilon and delta bands around a limit, shrinking together", schema: EPSILON_DELTA_SCHEMA, parts: EPSILON_DELTA_PARTS, example: { fn: "\\frac{\\sin(x)}{x}", domain: [-6, 6], a: 0 }, make: makeEpsilonDelta },
  numberLine: { about: "a number line with intervals, open or closed ends, and points", schema: NUMBER_LINE_SCHEMA, parts: NUMBER_LINE_PARTS, example: { range: [-2, 5], intervals: [{ from: 1, to: 3, right: "open" }] }, make: makeNumberLine },
  unitCircle: { about: "the unit circle, an angle, and sine and cosine traced as waves", schema: UNIT_CIRCLE_SCHEMA, parts: UNIT_CIRCLE_PARTS, example: {}, make: makeUnitCircle },
  matrix: { about: "a 2x2 matrix moving the plane: grid, basis vectors, eigenvectors, determinant", schema: MATRIX_SCHEMA, parts: MATRIX_PARTS, example: { matrix: [[2, 1], [1, 2]] }, make: makeMatrix },
  vectors: { about: "vector addition tip to tail, and scaling", schema: VECTORS_SCHEMA, parts: VECTORS_PARTS, example: { a: [3, 1], b: [1, 2], scale: 2 }, make: makeVectors },
  slopeField: { about: "a slope field of dy/dx = f(x, y) and solution curves flowing along it", schema: SLOPE_FIELD_SCHEMA, parts: SLOPE_FIELD_PARTS, example: { f: "x - y", x: [-3, 3], y: [-3, 3], starts: [[-2, 1]] }, make: makeSlopeField },
  proof: { about: "a proof as lines, each rewritten from the last, changes highlighted, reasons beside", schema: PROOF_SCHEMA, parts: PROOF_PARTS, example: { steps: [{ tex: "(a+b)^2" }, { tex: "(a+b)(a+b)", reason: "definition of a square" }, { tex: "a^2 + 2ab + b^2", reason: "expand" }] }, make: makeProof },
  cayleyTable: { about: "a group's Cayley table filled in, identity and inverses shown", schema: CAYLEY_SCHEMA, parts: CAYLEY_PARTS, example: { group: "cyclic", n: 4 }, make: makeCayleyTable },
  symmetries: { about: "a regular polygon turned and flipped: the dihedral group acting", schema: SYMMETRIES_SCHEMA, parts: SYMMETRIES_PARTS, example: { n: 3, actions: ["r", "s"] }, make: makeSymmetries },
} as const satisfies Record<string, MakerEntry>;

export type MakerName = keyof typeof MAKERS;
export const MAKER_NAMES = Object.keys(MAKERS) as MakerName[];

export interface SceneSpec {
  /** Names this scene for edits; letters, digits, - and _. */
  readonly id: string;
  readonly make: MakerName;
  readonly data: unknown;
  /** One sentence per slot, or some sentences by slot name. */
  readonly narration?: readonly string[] | Readonly<Record<string, string>>;
  readonly duration?: number;
  readonly roles?: Readonly<Record<string, string>>;
  readonly title?: string;
}

export interface ExplainSpec {
  readonly paj: 1;
  readonly id: string;
  readonly title: string;
  readonly theme?: "stage" | "paper" | "chalk";
  readonly transitions?: Transition;
  readonly scenes: readonly SceneSpec[];
}

/** The most a spec may hold. */
export const SPEC_LIMITS = { bytes: 32_000, scenes: 12, depth: 7, sentences: 12 } as const;

const ID: Schema = { t: "str", max: 40, min: 1 };
const SCENE: Schema = S.obj({
  id: ID,
  make: S.oneOf(...MAKER_NAMES),
  data: S.obj({}, []),
  narration: S.list(S.str(600), SPEC_LIMITS.sentences, 1),
  duration: S.num(1, 600),
  roles: S.obj({}, []),
  title: S.str(120),
}, ["narration", "duration", "roles", "title"]);
const SPEC: Schema = S.obj({
  paj: { t: "num", min: 1, max: 1, int: true },
  id: ID,
  title: S.str(120),
  theme: S.oneOf(...THEME_NAMES),
  transitions: S.oneOf("cut", "fade"),
  scenes: S.list(SCENE, SPEC_LIMITS.scenes, 1),
}, ["theme", "transitions"]);

export type SpecResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly errors: readonly ExplainIssue[] };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * True when lists and objects nest more than limit deep. Walks with its own stack and stops at the
 * first value past the limit, so no input, however deep, can overflow the call stack.
 */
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

/** The scene spec's top fields, checked, leaving data, narration and roles to the maker. */
function sceneIssues(s: unknown, path: string): ExplainIssue[] {
  if (!isRecord(s)) return issuesOf(SCENE, s, path);
  const shallow = { ...s, ...(isRecord(s["data"]) ? { data: {} } : {}), ...(isRecord(s["roles"]) ? { roles: {} } : {}), ...(isRecord(s["narration"]) ? { narration: ["-"] } : {}) };
  return issuesOf(SCENE, shallow, path);
}

/** Every scene of a checked spec, made, or the errors at their paths. Scenes whose index is in skip are left out. */
function makeAll(spec: Pick<ExplainSpec, "scenes" | "theme">, skip: ReadonlySet<number> = new Set(), frame: FrameKind = "wide"): SpecResult<ExplainScene[]> {
  const errors: ExplainIssue[] = [];
  const scenes: ExplainScene[] = [];
  spec.scenes.forEach((s, i) => {
    if (skip.has(i)) return;
    const path = "scenes[" + i + "]";
    const entry: MakerEntry = MAKERS[s.make];
    const options: ExplainOptions = {
      id: s.id,
      ...(frame === "wide" ? {} : { frame }),
      ...(spec.theme === undefined ? {} : { theme: spec.theme }),
      ...(s.narration === undefined ? {} : { narration: s.narration }),
      ...(s.duration === undefined ? {} : { duration: s.duration }),
      ...(s.roles === undefined ? {} : { roles: s.roles }),
      ...(s.title === undefined ? {} : { title: s.title }),
    };
    try {
      scenes.push(entry.make(s.data as never, options));
    } catch (e) {
      if (!(e instanceof ExplainError)) throw e;
      for (const issue of e.issues) errors.push({ path: path + "." + issue.path, message: issue.message });
    }
  });
  return errors.length > 0 ? { ok: false, errors } : { ok: true, value: scenes };
}

/** Checks a spec value from JSON: its shape, ids, sizes, and that every scene's maker accepts its data. */
export function validateSpec(value: unknown): SpecResult<ExplainSpec> {
  if (deeperThan(value, SPEC_LIMITS.depth)) return { ok: false, errors: [{ path: "", message: "is nested more than " + SPEC_LIMITS.depth + " deep" }] };
  const top = isRecord(value) && Array.isArray(value["scenes"]) ? { ...value, scenes: [] } : value;
  const errors = issuesOf(SPEC, top, "").filter((e) => e.path !== "scenes" || !(isRecord(value) && Array.isArray(value["scenes"])));
  const scenes = isRecord(value) && Array.isArray(value["scenes"]) ? value["scenes"] : [];
  if (isRecord(value) && Array.isArray(value["scenes"])) {
    if (scenes.length === 0) errors.push({ path: "scenes", message: "needs at least 1 entries" });
    if (scenes.length > SPEC_LIMITS.scenes) errors.push({ path: "scenes", message: "has " + scenes.length + " entries; at most " + SPEC_LIMITS.scenes });
  }
  const seen = new Set<string>();
  const broken = new Set<number>();
  scenes.slice(0, SPEC_LIMITS.scenes).forEach((s: unknown, i) => {
    const own = sceneIssues(s, "scenes[" + i + "]");
    if (own.length > 0) broken.add(i);
    errors.push(...own);
    const id = isRecord(s) ? s["id"] : undefined;
    if (typeof id === "string") {
      if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(id)) errors.push({ path: "scenes[" + i + "].id", message: "use letters, digits, - and _, starting with a letter" });
      if (seen.has(id)) errors.push({ path: "scenes[" + i + "].id", message: "is used twice; ids name scenes for edits" });
      seen.add(id);
    }
  });
  // Every scene whose own fields are sound is made too, so one answer lists every error an author must fix.
  const theme = isRecord(value) && (THEME_NAMES as readonly unknown[]).includes(value["theme"]) ? (value["theme"] as ExplainSpec["theme"]) : undefined;
  scenes.forEach((_, i) => {
    if (i >= SPEC_LIMITS.scenes) broken.add(i);
  });
  const made = makeAll({ scenes: scenes as SceneSpec[], ...(theme === undefined ? {} : { theme }) }, broken);
  if (!made.ok) errors.push(...made.errors);
  return errors.length > 0 ? { ok: false, errors } : { ok: true, value: value as ExplainSpec };
}

/** Reads a spec from JSON text, refusing oversize text before it is parsed. */
export function parseSpec(text: string): SpecResult<ExplainSpec> {
  if (text.length > SPEC_LIMITS.bytes) return { ok: false, errors: [{ path: "", message: "is " + text.length + " characters; at most " + SPEC_LIMITS.bytes }] };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    return { ok: false, errors: [{ path: "", message: "is not JSON: " + (e instanceof Error ? e.message : String(e)) }] };
  }
  return validateSpec(value);
}

/** The scene a spec draws: its scenes in sequence. Throws an ExplainError with every issue when it is not valid. */
/** How a spec is built: the frame every scene is laid out for, wide by default. */
export interface BuildOptions {
  readonly frame?: FrameKind;
}

export function buildSpec(value: unknown, build: BuildOptions = {}): SequenceScene & { readonly id: string; readonly theme: ThemeName; readonly scenes: readonly ExplainScene[] } {
  const v = validateSpec(value);
  if (!v.ok) throw new ExplainError(v.errors);
  const spec = v.value;
  const made = makeAll(spec, new Set(), build.frame ?? "wide");
  if (!made.ok) throw new ExplainError(made.errors);
  const seq = sequence(made.value, { title: spec.title, transitions: spec.transitions ?? "fade" });
  return { ...seq, id: spec.id, theme: spec.theme ?? "stage", scenes: made.value };
}

/** One change to a spec, naming a scene by id. */
export type SpecEdit =
  /** Replace some fields of a scene; data fields are merged one level deep, so one number can change alone. */
  | { readonly id: string; readonly set: { readonly data?: Readonly<Record<string, unknown>>; readonly narration?: SceneSpec["narration"]; readonly duration?: number; readonly roles?: Readonly<Record<string, string>>; readonly title?: string } }
  | { readonly id: string; readonly remove: true }
  /** Insert a scene after the one named, or first when after is null. */
  | { readonly insert: SceneSpec; readonly after: string | null }
  /** Change the spec's own title, theme or transitions. */
  | { readonly spec: { readonly title?: string; readonly theme?: ExplainSpec["theme"]; readonly transitions?: Transition } };

const MAX_EDITS = 20;

/** Which form an edit takes, checked before any is applied, so a stray field is named rather than ignored. */
function editShapeIssues(e: unknown, path: string): ExplainIssue[] {
  if (!isRecord(e)) return [{ path, message: "must be an object" }];
  const keys = Object.keys(e).sort().join(",");
  const forms: Readonly<Record<string, Schema>> = {
    "id,set": S.obj({ id: ID, set: S.obj({}, []) }),
    "id,remove": S.obj({ id: ID, remove: { t: "enum", of: [] } }),
    "after,insert": S.obj({ insert: S.obj({}, []), after: S.maybeNull(ID) }),
    spec: S.obj({ spec: S.obj({ title: S.str(120), theme: S.oneOf(...THEME_NAMES), transitions: S.oneOf("cut", "fade") }, ["title", "theme", "transitions"]) }),
  };
  const form = forms[keys];
  if (form === undefined) return [{ path, message: "must be one of {id, set}, {id, remove: true}, {insert, after} or {spec}" }];
  if (keys === "id,remove") return e["remove"] === true && typeof e["id"] === "string" ? [] : [{ path: path + ".remove", message: "must be true, with an id" }];
  const shallow = { ...e, ...(isRecord(e["set"]) ? { set: {} } : {}), ...(isRecord(e["insert"]) ? { insert: {} } : {}) };
  return issuesOf(form, shallow, path);
}

const EDIT_SET: Schema = S.obj({ data: S.obj({}, []), narration: S.list(S.str(600), SPEC_LIMITS.sentences, 1), duration: S.num(1, 600), roles: S.obj({}, []), title: S.str(120) }, ["data", "narration", "duration", "roles", "title"]);

/** The spec with the edits applied in order, then checked whole; an edit naming no scene is an error. */
export function editSpec(spec: ExplainSpec, edits: readonly SpecEdit[]): SpecResult<ExplainSpec> {
  if (edits.length > MAX_EDITS) return { ok: false, errors: [{ path: "edits", message: "has " + edits.length + " entries; at most " + MAX_EDITS }] };
  const errors: ExplainIssue[] = edits.flatMap((e: unknown, i) => editShapeIssues(e, "edits[" + i + "]"));
  if (errors.length > 0) return { ok: false, errors };
  let scenes: SceneSpec[] = [...spec.scenes];
  let top: Record<string, unknown> = { ...spec };
  edits.forEach((e, i) => {
    const path = "edits[" + i + "]";
    if ("spec" in e) {
      top = { ...top, ...e.spec };
      return;
    }
    if ("insert" in e) {
      const at = e.after === null ? 0 : scenes.findIndex((s) => s.id === e.after) + 1;
      if (at === 0 && e.after !== null) errors.push({ path: path + ".after", message: "no scene has the id " + JSON.stringify(e.after) });
      else scenes.splice(at, 0, e.insert);
      return;
    }
    const k = scenes.findIndex((s) => s.id === e.id);
    if (k < 0) {
      errors.push({ path: path + ".id", message: "no scene has the id " + JSON.stringify(e.id) + "; ids: " + scenes.map((s) => s.id).join(", ") });
      return;
    }
    if ("remove" in e) {
      scenes = scenes.filter((_, j) => j !== k);
      return;
    }
    const shallow = { ...e.set, ...(isRecord(e.set.data) ? { data: {} } : {}), ...(isRecord(e.set.roles) ? { roles: {} } : {}), ...(isRecord(e.set.narration) ? { narration: ["-"] } : {}) };
    const issues = issuesOf(EDIT_SET, shallow, path + ".set");
    if (issues.length > 0) {
      errors.push(...issues);
      return;
    }
    const old = scenes[k] as SceneSpec;
    const data = e.set.data === undefined ? old.data : { ...(isRecord(old.data) ? old.data : {}), ...e.set.data };
    scenes[k] = { ...old, ...e.set, data } as SceneSpec;
  });
  if (errors.length > 0) return { ok: false, errors };
  return validateSpec({ ...top, scenes });
}

/** What an agent needs to write a spec: every maker, what it draws, its data shape, parts and an example. */
export function describeMakers(): readonly { readonly make: MakerName; readonly about: string; readonly data: Schema; readonly parts: Readonly<Record<string, ExplainRole>>; readonly example: unknown }[] {
  return MAKER_NAMES.map((make) => ({ make, about: MAKERS[make].about, data: MAKERS[make].schema, parts: MAKERS[make].parts, example: MAKERS[make].example }));
}

/** The roles a part may take. */
export const ROLES: readonly ExplainRole[] = EXPLAIN_ROLES;
