/**
 * The old palette names, kept so code written against them still builds and runs. A palette is now a theme:
 * see theme.ts. manim is the dark stage theme and paper the light one, the same objects, so old and new code
 * share them. The old colour fields (blue, teal, green, yellow, gold, red, purple, cycle) are read-only getters
 * over the theme's hues, added as non-enumerable properties so they never show in a spread, a copy or JSON.
 */
import { paperTheme, stageTheme, type HueName, type Theme } from "./theme.ts";

/** @deprecated A palette is a theme; use Theme and its hues. */
export interface Palette extends Theme {
  /** @deprecated Use hueOf(theme, "blue") or theme.hues.blue. */
  readonly blue: string;
  /** @deprecated Use theme.hues.teal. */
  readonly teal: string;
  /** @deprecated Use theme.hues.green. */
  readonly green: string;
  /** @deprecated The old yellow is the theme's amber; use theme.hues.amber. */
  readonly yellow: string;
  /** @deprecated The old gold is the theme's amber; use theme.hues.amber. */
  readonly gold: string;
  /** @deprecated The old red is the theme's rose; use theme.hues.rose. */
  readonly red: string;
  /** @deprecated The old purple is the theme's violet; use theme.hues.violet. */
  readonly purple: string;
  /** @deprecated The hues of the roles a to f, in order; use hueOf(theme, "a") and on. */
  readonly cycle: readonly string[];
}

/** Each old field and the hue it reads. */
export const PALETTE_FIELDS: Readonly<Record<Exclude<keyof Palette, keyof Theme | "cycle">, HueName>> = {
  blue: "blue",
  teal: "teal",
  green: "green",
  yellow: "amber",
  gold: "amber",
  red: "rose",
  purple: "violet",
};

const CYCLE_ROLES = ["a", "b", "c", "d", "e", "f"] as const;

/**
 * @deprecated For old code only: the theme itself, with the old palette fields as getters over its hues. The
 * getters read the theme each time, so they follow its hues. A theme that is frozen is copied first.
 */
export function asPalette(t: Theme): Palette {
  if ("cycle" in t) return t as Palette;
  const target: Theme = Object.isExtensible(t) ? t : { ...t };
  const props: PropertyDescriptorMap = {
    cycle: { get: () => CYCLE_ROLES.map((r) => target.hues[target.roles[r]]), enumerable: false, configurable: true },
  };
  for (const [field, hue] of Object.entries(PALETTE_FIELDS)) {
    props[field] = { get: () => target.hues[hue], enumerable: false, configurable: true };
  }
  Object.defineProperties(target, props);
  return target as Palette;
}

/** @deprecated The dark stage theme; use stageTheme. */
export const manim: Palette = asPalette(stageTheme);

/** @deprecated The light paper theme; use paperTheme. */
export const paper: Palette = asPalette(paperTheme);

/** @deprecated Use themes. */
export const palettes = { manim, paper } as const;
