/** Hands for tests: the built-in one with a few letters fitted from writing, so they carry spread and shape modes. */
import { BUILTIN_HAND } from "./builtin.ts";
import { fitGlyph } from "./fit.ts";
import type { Hand } from "./form.ts";
import { ell } from "./trainer/test-samples.ts";

/** The built-in hand whose "l" was fitted from five unsteady writings. */
export function fittedHand(): Hand {
  const l = fitGlyph({ samples: [1, 2, 3, 4, 5].map((s) => ell(s, { noise: 10, lean: 4 + s })), metrics: BUILTIN_HAND.metrics }).glyph;
  return { ...BUILTIN_HAND, name: "fitted", glyphs: { ...BUILTIN_HAND.glyphs, l: [l] } };
}
