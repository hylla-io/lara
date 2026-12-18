/** Runs one coverage case and names each mark that does not hold. Test support, not part of the public surface. */
import type { CoverageCase } from "./coverage.data.ts";
import { roughGlyphs } from "./glyphs.ts";
import { layoutMath, type MathLayout } from "./layout.ts";
import { toMathML } from "./mathml.ts";
import { parse } from "./parse.ts";
import { serialise } from "./serialise.ts";
import { fromJson, toJson } from "./json.ts";
import { equalShape } from "./shape.ts";
import { toSpeech } from "./speech.ts";
import { toSympy } from "./sympy.ts";

export type Mark = "parse" | "layout" | "speech" | "sympy";

export interface CaseFailure {
  readonly mark: Mark;
  readonly detail: string;
}

function badLayout(layout: MathLayout): string | undefined {
  const nums = [layout.width, layout.height, layout.depth];
  const items = layout.items;
  for (const [k, it] of items.entries()) {
    nums.push(it.x, it.y, it.width, it.height, it.depth);
    const next = items[k + 1];
    const leaked = it.symbol === "\\" && next?.nodeId === it.nodeId && /^[A-Za-z]$/.test(next.symbol ?? "");
    if (leaked || /\\[A-Za-z]/.test(it.symbol ?? "")) return "a command leaked as glyphs at " + it.nodeId;
  }
  if (nums.some((n) => !Number.isFinite(n))) return "a size is not finite";
  if (!(layout.width > 0)) return "the layout is empty";
  return undefined;
}

/** Every mark the case expects that does not hold; an empty list means it passes. */
export function checkCase(c: CoverageCase): CaseFailure[] {
  const out: CaseFailure[] = [];
  const run = (mark: Mark, body: () => string | undefined): void => {
    try {
      const detail = body();
      if (detail !== undefined) out.push({ mark, detail });
    } catch (e) {
      out.push({ mark, detail: "threw: " + (e instanceof Error ? e.message : String(e)) });
    }
  };
  const parsed = parse(c.latex);
  if (!parsed.ok) {
    out.push({ mark: "parse", detail: parsed.error.message + " at " + parsed.error.start });
    return out;
  }
  const tree = parsed.tree;
  if (c.parse) {
    run("parse", () => {
      const again = parse(serialise(tree));
      if (!again.ok) return "round trip: " + again.error.message + " in " + serialise(tree);
      if (!equalShape(tree, again.tree)) return "round trip changed the shape: " + serialise(tree);
      const back = fromJson(JSON.stringify(toJson(tree)));
      if (!back.ok) return "JSON: " + back.message + " at " + back.path;
      return equalShape(tree, back.tree) ? undefined : "JSON changed the shape";
    });
  }
  if (c.layout) {
    run("layout", () => {
      const bad = badLayout(layoutMath(tree, { glyphs: roughGlyphs, display: true })) ?? badLayout(layoutMath(tree, { glyphs: roughGlyphs }));
      if (bad !== undefined) return bad;
      const ml = toMathML(tree, { display: "block" });
      if (ml.includes("<merror")) return "MathML holds an error";
      if (/\\[A-Za-z]/.test(ml)) return "MathML leaks a command: " + ml;
      return undefined;
    });
  }
  if (c.speech) {
    run("speech", () => {
      const words = toSpeech(tree);
      if (words === "") return "no words";
      if (/error|[\\{}_^$]/.test(words)) return "speech: " + words;
      return undefined;
    });
  }
  run("sympy", () => {
    const r = toSympy(tree, c.functions ? { functions: c.functions } : {});
    if (r.ok !== c.sympy) return r.ok ? "converted, expected a refusal: " + r.code : "refused: " + r.reason;
    if (r.ok && c.sympyCode !== undefined && r.code !== c.sympyCode) return "code " + r.code;
    return undefined;
  });
  return out;
}
