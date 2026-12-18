/**
 * A proof as steps: each line is rewritten from the one above it, the parts that survive glide down into place,
 * what changed is highlighted, and the step's reason appears beside it. kvot lays every line out.
 */
import { matchItems, morph, writeOn } from "../math/animate.ts";
import { mixColor } from "../math/color.ts";
import { itemShapes } from "../math/draw.ts";
import { math, type MathObject } from "../math/object.ts";
import type { Shape } from "../shapes.ts";
import { checked, fail, S, type Schema } from "./check.ts";
import { texReads, texWords } from "./expr.ts";
import { explainScene, laidOut, layoutOf, placeFormula, type ExplainOptions, type ExplainRole, type ExplainScene } from "./kit.ts";

export interface ProofStep {
  /** The line, in LaTeX. */
  readonly tex: string;
  /** Why it follows from the line before; plain words. The first step's reason, if any, says where it comes from. */
  readonly reason?: string;
  /** What to say for this step; by default the line read aloud with its reason. */
  readonly say?: string;
}

export interface ProofData {
  readonly steps: readonly ProofStep[];
}

export const PROOF_SCHEMA: Schema = S.obj({ steps: S.list(S.obj({ tex: S.str(160), reason: S.str(80), say: S.str(400) }, ["reason", "say"]), 8, 2) });
export const PROOF_PARTS = { line: "ink", change: "highlight", reason: "muted" } as const satisfies Record<string, ExplainRole>;

/** Reasons are plain words set as kvot text; braces and backslashes would end the text early, so they become brackets and slashes. */
const asText = (s: string): string => "\\text{" + s.replace(/\\/g, "/").replace(/\{/g, "(").replace(/\}/g, ")") + "}";

const recolor = (s: Shape, color: string): Shape => (s.kind === "polygon" ? { ...s, stroke: color } : { ...s, color });

/** Steps of a proof, each a line morphing out of the one above, its change highlighted and its reason beside it. */
export function makeProof(data: ProofData, options: ExplainOptions = {}): ExplainScene {
  const d = checked<ProofData>(PROOF_SCHEMA, data);
  d.steps.forEach((s, i) => {
    const bad = texReads(s.tex);
    if (bad !== null) fail("data.steps[" + i + "].tex", bad);
  });
  const n = d.steps.length;
  const left = 60;
  const top = 70;
  const L = layoutOf(options);
  const row = Math.min(60, (L.height - top - 40) / Math.max(1, n - 1));
  // Size lines so the widest line and the widest reason fit side by side.
  const reasonSize = 18;
  const reasonW = Math.max(0, ...d.steps.map((s) => (s.reason === undefined ? 0 : laidOut(asText(s.reason), reasonSize, "start").width)));
  const raw = Math.max(1, ...d.steps.map((s) => laidOut(s.tex, 30, "start").width));
  const room = L.width - left - 40 - (reasonW > 0 ? reasonW + 50 : 0);
  const size = Math.max(16, Math.min(32, row * 0.6, (30 * room) / raw));
  const lineW = (raw * size) / 30;
  const reasonX = left + lineW + 50;
  const y = (i: number): number => top + i * row;
  const key = options.id ?? "proof";
  const rows: MathObject[] = [];
  const ghosts: (MathObject | null)[] = [];
  d.steps.forEach((s, i) => {
    const prev = rows[i - 1];
    if (prev === undefined) {
      ghosts.push(null);
      rows.push(math(s.tex, { at: [left, y(i)], size, key: key + ".r" + i }));
      return;
    }
    // A copy of the line above is what moves; the line above itself stays where it is.
    const ghost = math(d.steps[i - 1]?.tex ?? "", { at: [left, y(i - 1)], size, key: key + ".g" + i });
    ghosts.push(ghost);
    rows.push(math(s.tex, { at: [left, y(i)], size, key: key + ".r" + i, idsFrom: ghost }));
  });
  const changed = rows.map((r, i) => {
    const g = ghosts[i];
    return g === null || g === undefined ? new Set<number>() : new Set(matchItems(g, r).come);
  });
  const sentence = (s: ProofStep, i: number): string =>
    s.say ?? (i === 0 ? "We start from $" + s.tex + "$" + (s.reason === undefined ? "." : ", " + s.reason + ".") : (s.reason === undefined ? "So " : "By " + s.reason + ", ") + "$" + s.tex + "$.");
  return explainScene({
    maker: "proof",
    title: "A proof, step by step",
    description: "A proof in " + n + " steps: " + d.steps.map((s, i) => texWords(s.tex) + (s.reason === undefined ? "" : " (" + s.reason + ")") + (i < n - 1 ? "; " : ".")).join(""),
    slots: d.steps.map((s, i) => ({ name: "step" + (i + 1), say: sentence(s, i) })),
    parts: PROOF_PARTS,
    view: { origin: [0, 0], scale: 1 },
    draw(c) {
      const ink = c.hue("line");
      const hl = c.hue("change");
      const look = { ink, reducedMotion: c.reduced, ease: c.pen.ease };
      rows.forEach((r, i) => {
        const q = c.along(i, 0, 0.6);
        if (!(q > 0)) return;
        const lit = changed[i] ?? new Set<number>();
        const ghost = ghosts[i] ?? null;
        if (q < 1) {
          const shapes = ghost === null ? writeOn(r, q, look) : morph(ghost, r, q, look);
          // What is new in the line comes in highlighted.
          c.pen.add(shapes.map((s) => (s.key.endsWith("~in") || s.key.includes("~in.") ? recolor(s, hl) : s)));
        } else {
          // The highlight stays until the next step begins, then settles to ink; the last change stays lit.
          const settle = i === n - 1 ? 0 : c.beat(i + 1, 0, 0.4);
          const lift = mixColor(hl, ink, settle);
          c.pen.add(r.items.flatMap((it) => itemShapes(it, { key: it.key, color: lit.has(it.index) ? lift : ink, opacity: 1, reveal: 1 })));
        }
        const s = d.steps[i];
        if (s?.reason !== undefined) {
          const reason = laidOut(asText(s.reason), reasonSize, "start");
          c.pen.add(placeFormula(reason, [reasonX, y(i) - size * 0.3], key + ".why" + i, c.hue("reason"), c.beat(i, 0.45, 0.85)));
        }
      });
    },
  }, options);
}
