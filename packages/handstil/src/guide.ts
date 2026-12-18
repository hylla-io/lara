/** The guide lines of the writing box, shared by the trainer and by samples traced from a photo. */
import type { HandMetrics } from "./form.ts";

export interface GuideLines {
  readonly em: number;
  readonly baseline: number;
  readonly xLine: number;
  readonly capLine: number;
  readonly descender: number;
}

/** The guide lines in a box `height` tall: one em is 0.6 of the box, the baseline at 0.72. */
export function guideLines(metrics: HandMetrics, height: number): GuideLines {
  const em = height * 0.6;
  const baseline = height * 0.72;
  return {
    em,
    baseline,
    xLine: baseline - metrics.xHeight * em,
    capLine: baseline - metrics.capHeight * em,
    descender: baseline + metrics.descent * em,
  };
}
