/** Colour palettes as plain data. */

export interface Palette {
  readonly name: string;
  readonly background: string;
  /** Main outline and text colour. */
  readonly ink: string;
  /** Secondary text and faint lines. */
  readonly muted: string;
  /** Focus ring and highlight. */
  readonly accent: string;
  readonly blue: string;
  readonly teal: string;
  readonly green: string;
  readonly yellow: string;
  readonly gold: string;
  readonly red: string;
  readonly purple: string;
  /** Colours for pieces that need telling apart, in order. */
  readonly cycle: readonly string[];
}

/** The 3Blue1Brown look of the seed: dark page, white outlines, bright accents. */
export const manim: Palette = {
  name: "manim",
  background: "#0b0c0f",
  ink: "#ececec",
  muted: "#9aa0ab",
  accent: "#f4e04d",
  blue: "#58c4dd",
  teal: "#5cd0b3",
  green: "#83c167",
  yellow: "#f4e04d",
  gold: "#f0ac5f",
  red: "#fc6255",
  purple: "#9a72ac",
  cycle: ["#58c4dd", "#5cd0b3", "#83c167", "#f0ac5f", "#fc6255", "#9a72ac"],
};

/** A warm light page. Colours are darkened so lines and text keep contrast on it. */
export const paper: Palette = {
  name: "paper",
  background: "#faf9f6",
  ink: "#1b1a18",
  muted: "#5f5b54",
  accent: "#2b55c9",
  blue: "#2b55c9",
  teal: "#0f766e",
  green: "#3f7a1f",
  yellow: "#8a6a00",
  gold: "#a8550c",
  red: "#b42318",
  purple: "#6b4590",
  cycle: ["#2b55c9", "#0f766e", "#3f7a1f", "#a8550c", "#b42318", "#6b4590"],
};

export const palettes = { manim, paper } as const;
