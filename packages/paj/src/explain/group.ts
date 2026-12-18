/** Abstract algebra explainers: a group's Cayley table filled in, and a regular polygon's symmetries acting on it. */
import { polar, type Vec2 } from "../vec.ts";
import { checked, fail, S, type Schema } from "./check.ts";
import { texReads, texWords } from "./expr.ts";
import { explainScene, fmt, layoutOf, type ExplainOptions, type ExplainRole, type ExplainScene, type Slot } from "./kit.ts";

export interface CayleyData {
  /** A named group, or "custom" with elements and table. */
  readonly group: "cyclic" | "klein" | "dihedral" | "custom";
  /** The order of a cyclic group (2 to 8), or the polygon's sides for a dihedral group (3 or 4). */
  readonly n?: number;
  /** For custom: the elements in LaTeX, the identity first or anywhere. */
  readonly elements?: readonly string[];
  /** For custom: table[i][j] is the index of elements[i] times elements[j]. */
  readonly table?: readonly (readonly number[])[];
  /** The operation's symbol in LaTeX; "+" for cyclic, "\\cdot" otherwise. */
  readonly op?: string;
}

export const CAYLEY_SCHEMA: Schema = S.obj({
  group: S.oneOf("cyclic", "klein", "dihedral", "custom"),
  n: S.int(2, 8),
  elements: S.list(S.str(16), 8, 1),
  table: S.list(S.list(S.int(0, 7), 8, 1), 8, 1),
  op: S.str(12),
}, ["n", "elements", "table", "op"]);
export const CAYLEY_PARTS = { header: "ink", cell: "ink", identity: "highlight", inverse: "good" } as const satisfies Record<string, ExplainRole>;
/** Element fills cycle through these roles, so equal elements share a colour across the table. */
const FILL_ROLES = ["a", "b", "c", "d", "e", "f", "blue", "violet"] as const;

export interface Group {
  readonly elements: readonly string[];
  readonly table: readonly (readonly number[])[];
  readonly identity: number;
  readonly op: string;
}

/** Dihedral elements r^k s^j as pairs, composed as maps: (r^a s^b)(r^c s^d) = r^(a + (-1)^b c) s^(b + d). */
function dihedral(n: number): Group {
  const els: [number, number][] = [];
  for (let j = 0; j < 2; j += 1) for (let k = 0; k < n; k += 1) els.push([k, j]);
  const name = ([k, j]: [number, number]): string => (k === 0 && j === 0 ? "e" : (k === 0 ? "" : k === 1 ? "r" : "r^{" + k + "}") + (j === 1 ? "s" : ""));
  const idx = (k: number, j: number): number => j * n + (((k % n) + n) % n);
  const table = els.map(([a, b]) => els.map(([c, d]) => idx(a + (b === 1 ? -c : c), (b + d) % 2)));
  return { elements: els.map(name), table, identity: 0, op: "\\cdot" };
}

/** The group the data names, checked to be a group: closed, associative, with an identity and inverses. */
export function groupOf(d: CayleyData): Group {
  let g: Group;
  if (d.group === "cyclic") {
    const n = d.n ?? 4;
    g = { elements: Array.from({ length: n }, (_, i) => String(i)), table: Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i + j) % n)), identity: 0, op: d.op ?? "+" };
  } else if (d.group === "klein") {
    g = { elements: ["e", "a", "b", "c"], table: [[0, 1, 2, 3], [1, 0, 3, 2], [2, 3, 0, 1], [3, 2, 1, 0]], identity: 0, op: d.op ?? "\\cdot" };
  } else if (d.group === "dihedral") {
    const n = d.n ?? 3;
    if (n !== 3 && n !== 4) fail("data.n", "a dihedral table is drawn for a triangle (3) or a square (4); larger ones do not fit");
    g = { ...dihedral(n), op: d.op ?? "\\cdot" };
  } else {
    if (d.elements === undefined || d.table === undefined) fail("data", "a custom group needs elements and table");
    const n = d.elements.length;
    if (d.table.length !== n || d.table.some((r) => r.length !== n)) fail("data.table", "must be " + n + " rows of " + n + ", one per element");
    if (d.table.some((r) => r.some((v) => v >= n))) fail("data.table", "every entry must be an index below " + n);
    const id = d.elements.findIndex((_, e) => d.table?.[e]?.every((v, j) => v === j) && d.table.every((r, i) => r[e] === i));
    if (id < 0) fail("data.table", "has no identity: no element leaves every element as it is");
    g = { elements: d.elements, table: d.table, identity: id, op: d.op ?? "\\cdot" };
  }
  const n = g.elements.length;
  const t = (a: number, b: number): number => g.table[a]?.[b] ?? -1;
  for (let a = 0; a < n; a += 1) {
    if (!g.table.some((_, b) => t(a, b) === g.identity && t(b, a) === g.identity)) fail("data.table", "element " + (g.elements[a] ?? a) + " has no inverse");
    for (let b = 0; b < n; b += 1) for (let c = 0; c < n; c += 1) {
      if (t(t(a, b), c) !== t(a, t(b, c))) fail("data.table", "is not associative: (" + g.elements[a] + " " + g.elements[b] + ") " + g.elements[c] + " differs from " + g.elements[a] + " (" + g.elements[b] + " " + g.elements[c] + ")");
    }
  }
  g.elements.forEach((e, i) => {
    const bad = texReads(e);
    if (bad !== null) fail("data.elements[" + i + "]", bad);
  });
  const bad = texReads(g.op);
  if (bad !== null) fail("data.op", bad);
  return g;
}

const GROUP_NAME: Readonly<Record<CayleyData["group"], (n: number) => string>> = {
  cyclic: (n) => "the integers mod " + n + " under addition",
  klein: () => "the Klein four-group",
  dihedral: (n) => "the symmetries of a " + (n === 3 ? "triangle" : "square"),
  custom: (n) => "a group of " + n + " elements",
};

/** A group's Cayley table: headers, then the cells row by row, then the identity's row and the inverse pairs. */
export function makeCayleyTable(data: CayleyData, options: ExplainOptions = {}): ExplainScene {
  const d = checked<CayleyData>(CAYLEY_SCHEMA, data);
  const g = groupOf(d);
  const n = g.elements.length;
  const L = layoutOf(options);
  const cell = Math.min(52, (Math.min(L.width, L.height) - 60) / (n + 1));
  const x0 = L.width / 2 - ((n + 1) * cell) / 2;
  const y0 = L.height / 2 - ((n + 1) * cell) / 2 + 10;
  const centre = (i: number, j: number): Vec2 => [x0 + (j + 1.5) * cell, y0 + (i + 1.5) * cell];
  // The table is laid out in stage pixels; the view's map turns y up, so pen points are given with y negated.
  const px = (v: Vec2): Vec2 => [v[0], -v[1]];
  const corners = (i: number, j: number): Vec2[] => {
    const [cx, cy] = centre(i, j);
    const h = cell / 2 - 2;
    return ([[cx - h, cy - h], [cx + h, cy - h], [cx + h, cy + h], [cx - h, cy + h]] as const).map(px);
  };
  const name = GROUP_NAME[d.group](d.group === "dihedral" ? d.n ?? 3 : n);
  const idName = "$" + (g.elements[g.identity] ?? "e") + "$";
  const slots: Slot[] = [
    { name: "elements", say: "Here are the " + n + " elements of " + name + ", along the top and down the side." },
    { name: "table", say: "Each cell is the row's element combined with the column's. Every element appears once in each row and each column." },
    { name: "identity", say: "The identity, " + idName + ", changes nothing: its row and its column repeat the headers." },
    { name: "inverses", say: "Wherever the identity appears, the row and the column are inverses of each other." },
  ];
  const size = Math.max(14, Math.min(24, cell * 0.45));
  return explainScene({
    maker: "cayleyTable",
    title: "A group's Cayley table",
    description: "The Cayley table of " + name + ", with " + n + " elements. Each row and each column holds every element once; the identity's row and column repeat the headers, and the cells holding the identity pair each element with its inverse.",
    slots,
    parts: CAYLEY_PARTS,
    view: { origin: [0, 0], scale: 1 },
    draw(c) {
      const { pen } = c;
      const lw = pen.theme.lines;
      const head = c.beat(0, 0, 0.7);
      c.screenLabel(g.op, centre(-1, -1), "op", { size, color: c.hue("header"), opacity: head });
      g.elements.forEach((e, i) => {
        c.screenLabel(e, centre(-1, i), "top" + i, { size, color: c.hue("header"), opacity: head });
        c.screenLabel(e, centre(i, -1), "side" + i, { size, color: c.hue("header"), opacity: head });
      });
      const rule = c.beat(0, 0.3, 1);
      pen.line(px([x0 + cell, y0 + cell]), px([x0 + (n + 1) * cell, y0 + cell]), { color: c.role("axis"), width: lw.stroke, fraction: rule, key: c.key("hrule") });
      pen.line(px([x0 + cell, y0 + cell]), px([x0 + cell, y0 + (n + 1) * cell]), { color: c.role("axis"), width: lw.stroke, fraction: rule, key: c.key("vrule") });
      for (let i = 0; i < n; i += 1) {
        for (let j = 0; j < n; j += 1) {
          const k = i * n + j;
          // Cells come in one after another; under reduced motion the whole table is one step.
          const lag = c.reduced ? 0 : k / (n * n);
          const o = c.beat(1, lag * 0.75, lag * 0.75 + 0.25);
          const v = g.table[i]?.[j] ?? 0;
          pen.polygon(corners(i, j), { fill: c.role(FILL_ROLES[v % FILL_ROLES.length] ?? "a"), fillOpacity: pen.theme.fills.area, opacity: o, key: c.key("fill" + k) });
          c.screenLabel(g.elements[v] ?? "", centre(i, j), "cell" + k, { size, color: c.hue("cell"), opacity: o });
          if (v === g.identity) {
            pen.polygon(corners(i, j), { stroke: c.hue("inverse"), width: lw.highlight, opacity: c.beat(3, 0.1 + lag * 0.5, 0.3 + lag * 0.5), key: c.key("inv" + k) });
          }
        }
      }
      const id = g.identity;
      const lit = c.beat(2, 0, 0.5) * (1 - 0.6 * c.beat(3, 0, 0.3));
      const band = (a: Vec2, b: Vec2, k: string): void => {
        pen.polygon(([a, [b[0], a[1]], b, [a[0], b[1]]] as const).map(px), { stroke: c.hue("identity"), width: lw.highlight, opacity: lit, key: c.key(k) });
      };
      band([x0 + cell, y0 + (id + 1) * cell], [x0 + (n + 1) * cell, y0 + (id + 2) * cell], "idrow");
      band([x0 + (id + 1) * cell, y0 + cell], [x0 + (id + 2) * cell, y0 + (n + 1) * cell], "idcol");
    },
  }, options);
}

// ---- symmetries of a polygon ----

export type SymmetryAction = "r" | "s";

export interface SymmetriesData {
  /** Sides of the regular polygon, 3 to 8. */
  readonly n: number;
  /** What to do, in order: "r" turns by one step, "s" flips across the upright axis. */
  readonly actions: readonly SymmetryAction[];
}

export const SYMMETRIES_SCHEMA: Schema = S.obj({ n: S.int(3, 8), actions: S.list(S.oneOf("r", "s"), 6, 1) });
export const SYMMETRIES_PARTS = { shape: "a", marker: "highlight", axis: "muted", word: "ink" } as const satisfies Record<string, ExplainRole>;

/** Where the polygon stands after some actions: corner v sits at place (flip ? k - v : k + v) mod n. */
interface Pose {
  readonly k: number;
  readonly flip: boolean;
}

const act = (p: Pose, a: SymmetryAction, n: number): Pose => (a === "r" ? { k: (p.k + 1) % n, flip: p.flip } : { k: (n - p.k) % n, flip: !p.flip });
/** The pose as one element of the dihedral group, r^k or r^k s, in LaTeX. */
const word = (p: Pose): string => {
  const r = p.k === 0 ? "" : p.k === 1 ? "r" : "r^{" + p.k + "}";
  const s = r + (p.flip ? "s" : "");
  return s === "" ? "e" : s;
};

/** A labelled regular polygon turned and flipped; each action moves it, and the running result is named. */
export function makeSymmetries(data: SymmetriesData, options: ExplainOptions = {}): ExplainScene {
  const d = checked<SymmetriesData>(SYMMETRIES_SCHEMA, data);
  const n = d.n;
  const poses: Pose[] = [{ k: 0, flip: false }];
  for (const a of d.actions) poses.push(act(poses[poses.length - 1] ?? { k: 0, flip: false }, a, n));
  const step = (2 * Math.PI) / n;
  const angleOf = (place: number): number => Math.PI / 2 + place * step;
  const shape = n === 3 ? "triangle" : n === 4 ? "square" : "regular polygon with " + n + " sides";
  const slots: Slot[] = [{ name: "shape", say: "Here is a " + shape + ", its corners numbered so we can follow them." }];
  d.actions.forEach((a, i) => slots.push({ name: "action" + (i + 1), say: a === "r" ? "Turn it by one step, a " + fmt(360 / n) + " degree rotation." : "Flip it across the upright axis." }));
  slots.push({ name: "group", say: "Every move lands it back on its own outline. There are " + 2 * n + " such symmetries, and together they form the dihedral group." });
  const C: Vec2 = [0, 0];
  // A compact frame puts the shape above and the running result under it; a wide one, side by side.
  const L = layoutOf(options);
  const tall = L.height > L.width;
  const wordAt: Vec2 = tall ? [40, L.height - 130] : [620, 200];
  const orderAt: Vec2 = tall ? [40, L.height - 60] : [620, 300];
  return explainScene({
    maker: "symmetries",
    title: "Symmetries of a polygon",
    description: "A " + shape + " with numbered corners is moved by " + d.actions.map((a) => (a === "r" ? "a rotation" : "a reflection")).join(", then ") + ". The result is the symmetry " + texWords(word(poses[poses.length - 1] ?? { k: 0, flip: false })) + ", one of " + 2 * n + ".",
    slots,
    parts: SYMMETRIES_PARTS,
    view: tall ? { origin: [L.width / 2, 230], scale: 150 } : { origin: [330, 270], scale: 160 },
    draw(c) {
      const { pen } = c;
      const lw = pen.theme.lines;
      const show = c.beat(0, 0, 0.6);
      // The current action and how far it has gone.
      let at = 0;
      let q = 0;
      d.actions.forEach((_, i) => {
        const v = c.beat(i + 1, 0, 0.75);
        if (v > 0) {
          at = i;
          q = v;
        }
      });
      const before = q > 0 ? poses[at] ?? poses[0] : poses[0];
      const action = q > 0 ? d.actions[at] : undefined;
      const corner = (v: number): Vec2 => {
        const pose = before ?? { k: 0, flip: false };
        const place = pose.flip ? pose.k - v : pose.k + v;
        const base = polar(C, 1, angleOf(place));
        if (action === "r") return polar(C, 1, angleOf(place) + step * q);
        // A flip across the upright axis, seen edge-on half way: x shrinks to nothing and comes back mirrored.
        if (action === "s") return [base[0] * Math.cos(Math.PI * q), base[1]];
        return base;
      };
      pen.line([0, -1.25], [0, 1.25], { color: c.hue("axis"), width: lw.stroke, dashed: true, opacity: c.beat(0, 0.4, 1) * (d.actions.includes("s") ? 1 : 0), key: c.key("axis") });
      const ghost = Array.from({ length: n }, (_, v) => polar(C, 1, angleOf(v)));
      pen.polygon(ghost, { stroke: c.role("muted"), width: lw.stroke, dashed: true, opacity: show * 0.8, key: c.key("outline") });
      const pts = Array.from({ length: n }, (_, v) => corner(v));
      pen.polygon(pts, { fill: c.hue("shape"), fillOpacity: pen.theme.fills.strong, stroke: c.hue("shape"), width: lw.active, opacity: show, key: c.key("shape") });
      pts.forEach((p, v) => {
        pen.dot(p, { color: v === 0 ? c.hue("marker") : c.hue("shape"), radius: v === 0 ? 8 : 5, opacity: show, key: c.key("dot" + v) });
        const out = polar(C, 1.22, Math.atan2(p[1], p[0]));
        c.label(String(v + 1), Math.hypot(p[0], p[1]) < 0.05 ? [p[0], p[1] + 0.2] : out, "n" + v, { size: 22, color: v === 0 ? c.hue("marker") : c.role("ink"), opacity: show });
      });
      const done = poses[q >= 1 ? at + 1 : at] ?? poses[0] ?? { k: 0, flip: false };
      const shown = q > 0 ? done : poses[0] ?? { k: 0, flip: false };
      const list = d.actions.slice(0, q >= 1 ? at + 1 : q > 0 ? at : 0);
      const seq = list.length === 0 ? "e" : [...list].reverse().join("\\,");
      c.screenLabel("g = " + seq + (list.length > 1 ? " = " + word(shown) : ""), wordAt, "word", { align: "start", size: 28, color: c.hue("word"), opacity: c.beat(1, 0, 0.4) });
      const last = slots.length - 1;
      c.screenLabel("|D_{" + n + "}| = " + 2 * n, orderAt, "order", { align: "start", size: 28, color: c.hue("word"), opacity: c.beat(last, 0.2, 0.7) });
    },
  }, options);
}
