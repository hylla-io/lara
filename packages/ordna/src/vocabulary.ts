/**
 * The action vocabulary: one closed union, written once as tables (spec.ts). The reader, the
 * JSON Schema, the tool definitions and the TypeScript types all come from these tables.
 *
 * Every place is in page units, the same coordinates as the ink. An item on the page is named by
 * a reference the scene digest gives: "section:<id>", "group:<id>" (loose ink), "text:<id>"
 * (a text box), "portal:<id>", "neat:<id>" (a neat layer), and "stroke:<id>" (one stroke, by its id: the page names
 * the loose strokes of a person's own selection so, when they move with sections in one step).
 */
import type { ArrSpec, Infer, NumSpec, ObjSpec, Spec, StrSpec } from "./spec.ts";

/** Canvas units past this are a mistake, not a place (lara-delat MAX_CANVAS_COORD). */
export const MAX_COORD = 1e9;
export const LIMITS = {
  /** Actions in one turn. */
  actions: 40,
  /** Shapes in all neat layers of one turn. */
  shapes: 400,
  labels: 200,
  /** Points of all polylines of one turn. */
  points: 8000,
  pointsPerPolyline: 400,
  /** Items one move, align or distribute names. */
  items: 200,
  says: 4,
  asks: 1,
  sayText: 4000,
  askText: 1000,
  /** lara-delat MAX_RESULT_TEXT. */
  text: 20000,
  label: 500,
  title: 200,
  /** How far past the page's bounds a place may be, as a share of the bounds' larger side, and at least this. */
  marginShare: 0.5,
  marginMin: 1000,
} as const;

const ID = "[A-Za-z0-9][A-Za-z0-9._-]{0,127}";
const ref = (kinds: readonly string[], example: string, desc: string): StrSpec => ({ t: "str", min: 3, max: 140, pattern: "^(" + kinds.join("|") + "):" + ID + "$", example, desc });

export const REF_KINDS = ["section", "group", "text", "portal", "neat", "stroke"] as const;
export type RefKind = (typeof REF_KINDS)[number];

const ANY_REF = ref(REF_KINDS, "section:r1", "a reference from the page description, such as section:r1 or group:g1a2b");
const SECTION_REF = ref(["section", "text"], "section:r1", "section:<id> or text:<id>");
const INK_REF = ref(["section", "group"], "group:g1", "section:<id> or group:<id>");
const PAGE_ID: StrSpec = { t: "str", min: 1, max: 64, pattern: "^[a-z0-9][a-z0-9-]{0,63}$", example: "algebra-1", desc: "a page id" };
const PROJECT_ID: StrSpec = { t: "str", min: 1, max: 64, pattern: "^[a-z0-9][a-z0-9-]{0,63}$", example: "maths", desc: "a project id" };
const REGION_ID: StrSpec = { t: "str", min: 1, max: 128, pattern: "^" + ID + "$", example: "r1", desc: "a section id, without section:" };

const coord = (desc: string): NumSpec => ({ t: "num", min: -MAX_COORD, max: MAX_COORD, desc });
const size = (desc: string): NumSpec => ({ t: "num", min: 0, max: MAX_COORD, desc });
const ANGLE: NumSpec = { t: "num", min: -7, max: 7, desc: "radians" };
const PT = { t: "arr", of: coord("x then y"), min: 2, max: 2, desc: "[x, y] in page units" } as const satisfies ArrSpec;
const RECT = { t: "obj", props: { x: coord("left"), y: coord("top"), w: size("width"), h: size("height") }, desc: "a rectangle in page units" } as const satisfies ObjSpec;
const ITEMS = (min: number) => ({ t: "arr", of: ANY_REF, min, max: LIMITS.items }) as const satisfies ArrSpec;

function action<const N extends string, const P extends Readonly<Record<string, Spec>>, const O extends readonly (keyof P & string)[] = readonly []>(
  name: N,
  desc: string,
  props: P,
  optional: O,
): { readonly t: "obj"; readonly props: { readonly do: { readonly t: "const"; readonly value: N } } & P; readonly optional: O; readonly desc: string } {
  return { t: "obj", props: { do: { t: "const", value: name }, ...props }, optional, desc };
}

// ---- the neat layer's shapes ---------------------------------------------------------------------

export const SHAPE = {
  t: "any",
  key: "k",
  of: [
    { t: "obj", props: { k: { t: "const", value: "line" }, a: PT, b: PT }, desc: "a straight line from a to b" },
    { t: "obj", props: { k: { t: "const", value: "arrow" }, a: PT, b: PT, heads: { t: "enum", values: ["end", "both"] } }, desc: "an arrow from a to b" },
    { t: "obj", props: { k: { t: "const", value: "polyline" }, points: { t: "arr", of: PT, min: 2, max: LIMITS.pointsPerPolyline }, closed: { t: "bool" } }, desc: "straight sides through points; closed joins the last to the first" },
    { t: "obj", props: { k: { t: "const", value: "rect" }, x: coord("left"), y: coord("top"), w: size("width"), h: size("height") }, desc: "a rectangle" },
    { t: "obj", props: { k: { t: "const", value: "ellipse" }, cx: coord("centre x"), cy: coord("centre y"), rx: size("x radius"), ry: size("y radius"), rotation: ANGLE }, desc: "an ellipse; a circle has rx = ry" },
    { t: "obj", props: { k: { t: "const", value: "arc" }, cx: coord("centre x"), cy: coord("centre y"), r: size("radius"), start: ANGLE, sweep: ANGLE }, desc: "part of a circle: from angle start, turning by sweep (radians, y down)" },
  ],
} as const satisfies Spec;

export const LABEL = {
  t: "obj",
  props: {
    at: PT,
    text: { t: "str", min: 1, max: LIMITS.label, desc: "the words; maths as LaTeX between $ signs" },
    size: { t: "num", min: 2, max: 2000, desc: "line height in page units" },
  },
  desc: "a text or maths label, its top left at at",
} as const satisfies Spec;

// ---- the actions ---------------------------------------------------------------------------------

export const ACTIONS = [
  action("move", "Move items by dx, dy page units. Ink moves with its section; the person's strokes are copied to the new place and the old ones hidden, never deleted.", { items: ITEMS(1), dx: coord("right is +"), dy: coord("down is +") }, []),
  action("resize", "Give a section (or text box) a new frame. Its ink is not scaled.", { section: SECTION_REF, rect: RECT }, []),
  action("align", "Line items up on one edge or centre line of the group they make.", { items: ITEMS(2), how: { t: "enum", values: ["left", "right", "top", "bottom", "centre-x", "centre-y"] } }, []),
  action("distribute", "Space three or more items evenly, keeping the first and last where they are.", { items: ITEMS(3), how: { t: "enum", values: ["horizontal", "vertical"] } }, []),
  action(
    "tidy",
    "Lay a neat version over a section's or ink group's ink: shapes and labels in the ink's own coordinates. The ink is kept and one tap shows it again.",
    { target: INK_REF, shapes: { t: "arr", of: SHAPE, max: LIMITS.shapes }, labels: { t: "arr", of: LABEL, max: LIMITS.labels } },
    [],
  ),
  action("editText", "Replace the text or the LaTeX of a converted section or a text box.", { section: SECTION_REF, as: { t: "enum", values: ["text", "latex"] }, value: { t: "str", max: LIMITS.text } }, []),
  action("convert", "Ask for ink to be converted; for loose ink a section is made first.", { target: INK_REF, as: { t: "enum", values: ["text", "latex", "lean", "graph", "image", "auto"] } }, []),
  action("makeSection", "Mark a section: around an ink group, or a rectangle (it takes the strokes whose middle is inside).", { from: { t: "any", of: [ref(["group"], "group:g1", "group:<id>"), RECT] }, title: { t: "str", min: 1, max: LIMITS.title } }, ["title"]),
  action("newPage", "Make a new, empty page.", { name: { t: "str", min: 1, max: LIMITS.title } }, ["name"]),
  action("fileInProject", "File a page in a project.", { page: PAGE_ID, project: PROJECT_ID }, []),
  action("addText", "Put a text box on the page; maths as LaTeX between $ signs.", { rect: RECT, text: { t: "str", min: 1, max: LIMITS.text } }, []),
  action(
    "addPortal",
    "Join a place on this page to a place on a page (this one or another).",
    {
      from: { t: "obj", props: { x: coord("x"), y: coord("y"), region: REGION_ID }, optional: ["region"] },
      to: { t: "obj", props: { page: PAGE_ID, x: coord("x"), y: coord("y"), region: REGION_ID }, optional: ["region"] },
      label: { t: "str", min: 1, max: 200 },
    },
    ["label"],
  ),
  action("say", "Your reply in the chat; maths as LaTeX between $ signs.", { text: { t: "str", min: 1, max: LIMITS.sayText } }, []),
  action("ask", "A question for the person when you need them to choose; nothing else waits on it.", { question: { t: "str", min: 1, max: LIMITS.askText } }, []),
] as const satisfies readonly ObjSpec[];

/**
 * Actions only the person's own page sends (the Select bar's Delete and Duplicate): one turn, one undo, done where the
 * ink is (the Mac, or the device's log) so a section's hidden ink is never loaded for them. Never offered to the model
 * (not in its schema, tools or prompt) and refused in its reply.
 */
export const PAGE_ACTIONS = [
  action("remove", "Take items off the page as one step: a section with its result and its ink, loose ink, a portal. Ink is hidden, never deleted; one undo brings it all back.", { items: ITEMS(1) }, []),
  action("duplicate", "Copy items by dx, dy as one step: a section with its result and its ink, loose ink, a portal.", { items: ITEMS(1), dx: coord("right is +"), dy: coord("down is +") }, []),
] as const satisfies readonly ObjSpec[];
/** The page-only actions' names. */
export const PAGE_ACTION_NAMES: readonly string[] = PAGE_ACTIONS.map((a) => a.props.do.value);

/** One action the model may write. */
export const ACTION = { t: "any", key: "do", of: ACTIONS } as const satisfies Spec;
/** One action of a turn: the model's, or the page's own. */
export const ANY_ACTION = { t: "any", key: "do", of: [...ACTIONS, ...PAGE_ACTIONS] } as const satisfies Spec;

/** What the model writes: its actions, in order. */
export const REPLY = {
  t: "obj",
  props: { actions: { t: "arr", of: ACTION, min: 1, max: LIMITS.actions } },
  desc: "One agent turn: the actions, in order. End with say (and ask when you need the person).",
} as const satisfies Spec;
/** A turn the person's page sends: the same, with the page's own actions too. */
export const PAGE_REPLY = {
  t: "obj",
  props: { actions: { t: "arr", of: ANY_ACTION, min: 1, max: LIMITS.actions } },
  desc: "One turn from the page: the actions, in order.",
} as const satisfies Spec;

export type Shape = Infer<typeof SHAPE>;
export type Label = Infer<typeof LABEL>;
export type Action = Infer<typeof ANY_ACTION>;
export type Reply = Infer<typeof PAGE_REPLY>;
export type ActionName = Action["do"];
export type ActionOf<N extends ActionName> = Extract<Action, { readonly do: N }>;
/** The actions the model may use. */
export const ACTION_NAMES: readonly ActionName[] = ACTIONS.map((a) => a.props.do.value);

/** The cost of a turn, as the sheet shows it. */
export interface Cost {
  readonly usd?: number;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
}

/** One agent turn as the host holds it: the model's actions with the host's id, page and model. */
export interface Turn {
  /** The host's id: 1 to 48 of a-z, 0-9 and -, starting with a letter or digit; ids made in the turn start with it. */
  readonly id: string;
  readonly page: string;
  readonly actions: readonly Action[];
  /** The person's words that started it. */
  readonly request?: string;
  /** Which model answered, as the sheet names it; "rule" for ordna's tidy by rule. */
  readonly model?: string;
  readonly cost?: Cost;
}

export const TURN_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;

/** Splits a reference into its kind and id; null when it is not one. */
export function parseRef(r: string): { kind: RefKind; id: string } | null {
  const i = r.indexOf(":");
  if (i < 0) return null;
  const kind = r.slice(0, i) as RefKind;
  const id = r.slice(i + 1);
  return REF_KINDS.includes(kind) && new RegExp("^" + ID + "$").test(id) ? { kind, id } : null;
}
