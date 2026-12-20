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
import { textToSpeech } from "kvot";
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
  const made = kitStep(s, first, step);
  // Words for every beat of the picture, one sentence each, replace the kit's own: nothing generic is said.
  if (made !== null && sentences.length > 1 && sentences.length === made.slots.length) return kitStep(s, () => ({ ...base, narration: sentences }), step)!;
  // Fewer words than beats: the first opens the picture, the rest replace the kit's generic counts.
  const own = made === null ? null : ownWords(sentences, made);
  if (own !== null) return kitStep(s, () => ({ ...base, narration: own }), step)!;
  if (made !== null) return made;
  // No picture: the stage shows the step's idea and its formula, large and calm, never an empty dark stage.
  if (s === undefined) return makeCard({ words: step.idea, ...(step.math === undefined ? {} : { math: [step.math] }) }, plain);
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

/**
 * A step's words for a kit picture with more beats than sentences: the first sentence opens it, and the next ones take
 * the beats whose kit words only count what is drawn (the last such beat takes all that is left), so a step that says
 * what its points mean is not closed by "And 6 points are marked." Null when there is nothing to replace.
 */
export function ownWords(sentences: readonly string[], made: Pick<ExplainScene, "slots" | "generic">): Record<string, string> | null {
  const open = made.slots[0];
  const generic = (made.generic ?? []).filter((n) => n !== open);
  if (open === undefined || sentences.length < 2 || sentences.length >= made.slots.length || generic.length === 0) return null;
  const rest = sentences.slice(1);
  const out: Record<string, string> = { [open]: sentences[0]! };
  generic.forEach((n, i) => {
    if (i < rest.length) out[n] = i === generic.length - 1 ? rest.slice(i).join(" ") : rest[i]!;
  });
  return out;
}

/**
 * The angle's name for a unit circle: the scene's own, else the variable the step's words already use after a sine,
 * cosine or tangent ("$\cos x$" gives x, "$\sin\theta$" gives \theta), else the maker's default (\theta).
 */
export function angleOf(step: Pick<ExplainerStep, "idea" | "say" | "math">, named?: string): string | undefined {
  if (named !== undefined) return named;
  const text = [step.idea, step.say ?? "", step.math ?? ""].join(" ");
  const m = /\\(?:sin|cos|tan)(?:\^\{?\d\}?)?\s*\(?\s*(\\[a-zA-Z]+|[a-zA-Z])(?![a-zA-Z])/.exec(text);
  return m?.[1];
}

/** A picture the explain kit's own makers draw, or null for a plain one. */
function kitStep(s: ExplainerScene | undefined, options: KitOptions, step?: ExplainerStep): ExplainScene | null {
  const first = options;
  if (s === undefined) return null;
  const angle = s.kind === "unitCircle" ? angleOf(step ?? { idea: "" }, s.angle) : undefined;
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
      return makeUnitCircle({ ...(s.show === undefined ? {} : { show: s.show }), ...(angle === undefined ? {} : { angle }) }, first("circle"));
  }
}

/** The longest step title on a chip, in characters. */
export const STEP_TITLE_CHARS = 34;

/**
 * A step's short name for its chip and caption heading: its idea as plain spoken words (a chip is text, so a formula
 * is said, never shown as LaTeX), cut at a word to STEP_TITLE_CHARS with "…". "Try $x_n = \frac{1}{n}$." is
 * "Try x sub n equals one over n."
 */
export function stepTitle(step: ExplainerStep): string {
  // A step's own short name, when the document gives one, is its title as it is.
  const words = textToSpeech(step.title ?? step.idea, { locale: "en", style: "teacher" }).replace(/\s+/g, " ").trim();
  const first = words.split(/(?<=[.!?:])\s/)[0] ?? words;
  const short = first.length <= STEP_TITLE_CHARS ? first : first.slice(0, STEP_TITLE_CHARS + 1).replace(/\s+\S*$/, "") + "…";
  return short.replace(/[.:]$/, "");
}

/**
 * The explainer as one scene a step, for a player that shows each step's chip and lets a person go back and forth:
 * the same scenes the whole (explainerScene) is made of, in order, each titled by its step.
 */
export function explainerSteps(doc: ExplainerDoc, options: { readonly frame?: FrameKind } = {}): ExplainScene[] {
  return doc.steps.map((s, i) => ({ ...buildStep(s, i, options.frame ?? "wide"), title: stepTitle(s) }));
}

/** The whole explainer as one scene: its steps in order, faded one into the next, titled by the document. */
export function explainerScene(doc: ExplainerDoc, options: { readonly frame?: FrameKind } = {}): SequenceScene & { readonly steps: readonly ExplainScene[] } {
  const steps = doc.steps.map((s, i) => buildStep(s, i, options.frame ?? "wide"));
  return { ...sequence(steps, { title: doc.title, description: doc.gist, transitions: "fade" }), steps };
}
