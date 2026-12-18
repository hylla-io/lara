/** Before and after pictures of a list of adjustments, so a person sees a change before taking it. */
import { type Adjustment, type AdjustProblem, applyAdjustments, checkAdjustments } from "./adjust.ts";
import type { Hand } from "./form.ts";
import { toSvg } from "./svg.ts";
import { write } from "./write.ts";

export interface AdjustPreview {
  /** Empty when every adjustment would apply; then before and after are set. */
  readonly problems: readonly AdjustProblem[];
  readonly text: string;
  readonly before?: string;
  readonly after?: string;
  /** The hand with the adjustments applied, not yet taken. */
  readonly hand?: Hand;
}

/**
 * The text written in the hand as it is and as it would be, with the same seed and no jitter, so
 * the only difference is the change. The text defaults to the glyphs the list names, or a short
 * sample when it names none. Each picture is titled for a screen reader.
 */
export function previewAdjustments(hand: Hand, adjustments: readonly Adjustment[], options: { seed?: number; text?: string; size?: number } = {}): AdjustPreview {
  const named = [...new Set(adjustments.flatMap((a) => (typeof a?.glyph === "string" ? [a.glyph] : [])))].join(" ");
  const text = options.text ?? (named.length > 0 ? named : "handwriting");
  const problems = checkAdjustments(hand, adjustments);
  if (problems.length > 0) return { problems, text };
  const after = applyAdjustments(hand, adjustments).hand;
  const draw = (h: Hand, label: string): string => {
    const w = write(text, h, { seed: options.seed ?? 1, size: options.size ?? 64, settings: { jitterScale: 0 } });
    return toSvg({ strokes: w.strokes, title: `${label}: ${text}`, profile: w.widthProfile });
  };
  return { problems, text, before: draw(hand, "Before"), after: draw(after, "After"), hand: after };
}
