/** A letter's own variation multipliers, read with their defaults. */
import type { Glyph, VariationKind } from "./form.ts";

/** The multiplier of one kind of variation for a glyph: its own kind times its `all`, 1 when unset. */
export function variationOf(glyph: Glyph | undefined, kind: VariationKind): number {
  const v = glyph?.variation;
  return (v?.all ?? 1) * (v?.[kind] ?? 1);
}
