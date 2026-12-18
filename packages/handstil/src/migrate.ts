/**
 * Older Hand files to the current form, on read. Version 1 kept a glyph's measured jitter in em
 * and had no per-letter multipliers, no size, slant or baseline jitter and no naturalness
 * settings; version 2 keeps multipliers over the hand's jitter, so one letter's looseness
 * follows the hand-wide knobs.
 */
import { DEFAULT_SETTINGS, type JitterAmounts, MAX_VARIATION } from "./form.ts";

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** A multiplier from a measured amount over the hand's amount, rounded and kept in range. */
export function multiplierOf(measured: number, base: number): number {
  if (!(base > 0) || !Number.isFinite(measured)) return 1;
  return Math.min(MAX_VARIATION, Math.max(0, Math.round((measured / base) * 100) / 100));
}

/**
 * A version 1 glyph's `jitter` (amounts in em) as version 2 `variation` (multipliers over
 * `base`). Other fields pass through untouched; a glyph that is not an object is returned as is,
 * for the validator to name.
 */
export function migrateGlyphV1(glyph: unknown, base: Pick<JitterAmounts, "starts" | "ends" | "curvature">): unknown {
  if (!isObj(glyph) || glyph.jitter === undefined) return glyph;
  const { jitter, ...rest } = glyph;
  if (!isObj(jitter)) return glyph;
  const variation: Record<string, number> = {};
  for (const k of ["starts", "ends", "curvature"] as const) {
    const v = jitter[k];
    if (typeof v === "number") variation[k] = multiplierOf(v, base[k]);
  }
  return rest.variation === undefined ? { ...rest, variation } : rest;
}

function num(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

/** A parsed version 1 hand as a version 2 hand, still unchecked: `validateHand` checks the result. */
export function migrateHandV1(raw: Obj): Obj {
  const settings = isObj(raw.settings) ? raw.settings : {};
  const jitter = isObj(settings.jitter) ? settings.jitter : {};
  const d = DEFAULT_SETTINGS.jitter;
  const base = { starts: num(jitter.starts, d.starts), ends: num(jitter.ends, d.ends), curvature: num(jitter.curvature, d.curvature) };
  const glyphs: Obj = {};
  if (isObj(raw.glyphs)) {
    for (const [key, list] of Object.entries(raw.glyphs)) {
      glyphs[key] = Array.isArray(list) ? list.map((g) => migrateGlyphV1(g, base)) : list;
    }
  }
  return {
    ...raw,
    version: 2,
    settings: {
      ...settings,
      jitter: { size: d.size, slant: d.slant, baseline: d.baseline, ...jitter },
      natural: settings.natural ?? DEFAULT_SETTINGS.natural,
    },
    glyphs: isObj(raw.glyphs) ? glyphs : raw.glyphs,
  };
}
