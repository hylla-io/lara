/**
 * A lara-explainer document as a paj scene: each step one part of a sequence, its picture made by the explain kit's
 * maker for its kind, its words the step's sentences. A step with no picture writes its formula on a quiet card.
 * Pure: the same document always gives the same scene, and a test can look at its structure without pixels.
 */
import { makeDerivative, makeLimit, makeRiemann } from "../explain/calculus.ts";
import type { ExplainOptions, ExplainScene, FrameKind } from "../explain/kit.ts";
import { makeNumberLine } from "../explain/line.ts";
import { makeVectors } from "../explain/linear.ts";
import { makeCard, makeFigure, makeNodes, makePlot } from "../explain/plain.ts";
import { makeProof } from "../explain/proof.ts";
import { sequence, type SequenceScene } from "../explain/sequence.ts";
import { makeUnitCircle } from "../explain/trig.ts";
import { type ExplainerDoc, type ExplainerScene, type ExplainerStep, sentencesOfSay } from "./document.ts";

/** The words of a step: its say, else its idea, as sentences. */
export const stepSentences = (step: ExplainerStep): string[] => {
  const s = sentencesOfSay(step.say ?? step.idea);
  return s.length > 0 ? s : [step.idea];
};

/** Drops the scene's kind, leaving the data a maker takes. */
function rest<T extends { readonly kind: string }>(s: T): Omit<T, "kind"> {
  const { kind: _kind, ...data } = s;
  return data;
}

/**
 * One step's scene. Plain pictures take every sentence, one beat each; a kit maker keeps its own beats and its own
 * words for them, and the step's words take its first beat, so what the step says opens the picture.
 */
export function buildStep(step: ExplainerStep, index: number, frame: FrameKind): ExplainScene {
  const sentences = stepSentences(step);
  const id = "step" + (index + 1);
  const base: ExplainOptions = { id, ...(frame === "wide" ? {} : { frame }) };
  const plain: ExplainOptions = { ...base, narration: sentences };
  const s: ExplainerScene | undefined = step.scene;
  // A kit maker's first beat gets the step's words, joined into one caption.
  const first = (slot: string) => ({ ...base, narration: { [slot]: sentences.join(" ") } });
  const made = kitStep(s, first);
  // Words for every beat of the picture, one sentence each, replace the kit's own: nothing generic is said.
  if (made !== null && sentences.length > 1 && sentences.length === made.slots.length) return kitStep(s, () => ({ ...base, narration: sentences }))!;
  if (made !== null) return made;
  if (s === undefined) return makeCard(step.math === undefined ? {} : { math: [step.math] }, plain);
  switch (s.kind) {
    case "graph":
      return makePlot(rest(s), plain);
    case "figure":
      return makeFigure(rest(s), plain);
    case "nodes":
      return makeNodes(rest(s), plain);
    default:
      throw new Error("unreachable: every other kind is the kit's");
  }
}

type KitOptions = (slot: string) => ExplainOptions;

/** A picture the explain kit's own makers draw, or null for a plain one. */
function kitStep(s: ExplainerScene | undefined, options: KitOptions): ExplainScene | null {
  const first = options;
  if (s === undefined) return null;
  switch (s.kind) {
    case "graph":
    case "figure":
    case "nodes":
      return null;
    case "tangent":
      return makeDerivative({ fn: s.fn, domain: s.x, ...(s.from === undefined ? {} : { from: s.from }), ...(s.to === undefined ? {} : { to: s.to }), derivative: s.trace ?? false }, first("graph"));
    case "secant":
      return makeLimit({ fn: s.fn, domain: s.x, a: s.at, ...(s.h === undefined ? {} : { h: s.h }) }, first("graph"));
    case "area":
      return makeRiemann({ fn: s.fn, domain: s.x, interval: [s.from, s.to], ...(s.counts === undefined ? {} : { counts: s.counts }) }, first("graph"));
    case "numberLine":
      return makeNumberLine(rest(s), first("line"));
    case "rewrite":
      return makeProof({ steps: s.lines.map((l) => ({ tex: l.math, ...(l.why === undefined ? {} : { reason: l.why }) })) }, first("step1"));
    case "vectors":
      return makeVectors(rest(s), first("a"));
    case "unitCircle":
      return makeUnitCircle(s.show === undefined ? {} : { show: s.show }, first("circle"));
  }
}

/** The whole explainer as one scene: its steps in order, faded one into the next, titled by the document. */
export function explainerScene(doc: ExplainerDoc, options: { readonly frame?: FrameKind } = {}): SequenceScene & { readonly steps: readonly ExplainScene[] } {
  const steps = doc.steps.map((s, i) => buildStep(s, i, options.frame ?? "wide"));
  return { ...sequence(steps, { title: doc.title, description: doc.gist, transitions: "fade" }), steps };
}
