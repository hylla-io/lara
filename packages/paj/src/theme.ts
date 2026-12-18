/**
 * Themes as plain data: the stage colours a scene draws with, its object hues named by role, and the house
 * style of the player chrome around it. A person's taste changes any of it with theme(base, overrides).
 * Colours are taken from the explainer pages' shared tokens; every pair a person reads is checked for
 * contrast in theme.test.ts.
 */

/** The object hues every theme defines. The same name means the same object on every theme. */
export type HueName = "blue" | "teal" | "amber" | "violet" | "rose" | "green";

/**
 * What a hue is for in a scene. Scenes name roles, never hex: "a" to "f" tell objects apart, in order;
 * "highlight" points at something; "good" and "bad" mark a right and a wrong answer.
 */
export type HueRole = "a" | "b" | "c" | "d" | "e" | "f" | "highlight" | "good" | "bad";

/** Every colour a scene may ask the pen for by name. */
export type ColorRole = HueRole | HueName | "ink" | "muted" | "axis" | "grid" | "hairline" | "accent" | "background" | "surface";

export interface ThemeType {
  /** Headings: the house serif. */
  readonly heading: string;
  /** Body and controls: the system sans. */
  readonly body: string;
  readonly mono: string;
  /** Formulas and labels on the stage. */
  readonly math: string;
  /** Font sizes in CSS pixels. */
  readonly size: { readonly small: number; readonly body: number; readonly caption: number; readonly title: number };
}

export interface ThemeRadii {
  readonly chip: number;
  readonly card: number;
  readonly focus: number;
  readonly pill: number;
}

/** Line widths in pixels. */
export interface ThemeLines {
  readonly hairline: number;
  readonly grid: number;
  readonly axis: number;
  /** An ordinary drawn object. */
  readonly stroke: number;
  /** The object being talked about. */
  readonly active: number;
  /** A highlight stroke. */
  readonly highlight: number;
}

/** Fill opacities for areas. */
export interface ThemeFills {
  readonly area: number;
  readonly strong: number;
}

export interface ThemeMotion {
  /** Hover and state changes, in milliseconds. */
  readonly fastMs: number;
  readonly baseMs: number;
  readonly slowMs: number;
  /** Entrances. */
  readonly enterMs: number;
  /** The house easing as cubic-bezier control points. */
  readonly ease: readonly [number, number, number, number];
  /** How much of a step the next step may start early, 0..1, so motion never fully stops between steps. */
  readonly overlap: number;
}

/** The house style for everything around the stage: buttons, scrubber, chips, captions. */
export interface ChromeTokens {
  readonly bg: string;
  readonly surface: string;
  readonly ink: string;
  readonly ink2: string;
  readonly muted: string;
  readonly line: string;
  readonly line2: string;
  readonly accent: string;
  /** Text on an accent-filled button. */
  readonly onAccent: string;
  readonly focus: string;
  readonly ok: string;
  readonly warn: string;
  readonly danger: string;
  readonly shadow: string;
}

export interface Theme {
  readonly name: string;
  readonly scheme: "light" | "dark";
  /** The stage behind the picture. */
  readonly background: string;
  /** A panel on the stage. */
  readonly surface: string;
  /** Main outline and text colour. */
  readonly ink: string;
  /** Secondary text. */
  readonly muted: string;
  /** Faint dividers; decorative, never the only sign of anything. */
  readonly hairline: string;
  /** Background grid; decorative. */
  readonly grid: string;
  readonly axis: string;
  /** Focus and the default highlight. */
  readonly accent: string;
  readonly hues: Readonly<Record<HueName, string>>;
  readonly roles: Readonly<Record<HueRole, HueName>>;
  readonly type: ThemeType;
  readonly radii: ThemeRadii;
  readonly lines: ThemeLines;
  readonly fills: ThemeFills;
  readonly motion: ThemeMotion;
  readonly chrome: ChromeTokens;
}

export const SERIF = 'ui-serif, "New York", "Iowan Old Style", Charter, Georgia, serif';
export const SANS = '-apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, "Helvetica Neue", sans-serif';
export const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
/** STIX first where it is installed, then the house serif; nothing is fetched. */
export const MATH_SERIF = '"STIX Two Text", ' + SERIF;

const type: ThemeType = { heading: SERIF, body: SANS, mono: MONO, math: MATH_SERIF, size: { small: 13, body: 16, caption: 17, title: 20 } };
const radii: ThemeRadii = { chip: 8, card: 12, focus: 8, pill: 999 };
const lines: ThemeLines = { hairline: 1, grid: 1, axis: 1.5, stroke: 2, active: 3, highlight: 4 };
const fills: ThemeFills = { area: 0.2, strong: 0.32 };
const motion: ThemeMotion = { fastMs: 150, baseMs: 200, slowMs: 300, enterMs: 450, ease: [0.2, 0.8, 0.2, 1], overlap: 0.15 };
const roles: Readonly<Record<HueRole, HueName>> = {
  a: "blue",
  b: "teal",
  c: "amber",
  d: "violet",
  e: "rose",
  f: "green",
  highlight: "amber",
  good: "green",
  bad: "rose",
};

/** The house chrome on a light page. */
export const houseLight: ChromeTokens = {
  bg: "#faf9f6",
  surface: "#ffffff",
  ink: "#1b1a18",
  ink2: "#4f4c46",
  muted: "#6c6860",
  line: "#e6e2da",
  line2: "#d3cec4",
  accent: "#2b55c9",
  onAccent: "#ffffff",
  focus: "#2b55c9",
  ok: "#1d7a3c",
  warn: "#9a5b00",
  danger: "#b4233a",
  shadow: "0 1px 2px rgba(0,0,0,.05), 0 8px 28px rgba(0,0,0,.09)",
};

/** The house chrome on a dark page. */
export const houseDark: ChromeTokens = {
  bg: "#111214",
  surface: "#1a1b1e",
  ink: "#edebe6",
  ink2: "#c0bcb3",
  muted: "#9c988f",
  line: "#2a2c30",
  line2: "#3a3d42",
  accent: "#8fb0ff",
  onAccent: "#111214",
  focus: "#8fb0ff",
  ok: "#73d394",
  warn: "#f0bd5c",
  danger: "#ff8597",
  shadow: "0 1px 2px rgba(0,0,0,.4), 0 8px 28px rgba(0,0,0,.45)",
};

/** The blueprint slate of the machine page, for the cooler dark theme. */
export const houseSlate: ChromeTokens = {
  bg: "#0d141d",
  surface: "#16212e",
  ink: "#e8eef6",
  ink2: "#c3cfdd",
  muted: "#93a2b5",
  line: "#2a3a4e",
  line2: "#3a4d66",
  accent: "#7aa7ff",
  onAccent: "#0d141d",
  focus: "#7aa7ff",
  ok: "#5ad49a",
  warn: "#f2b155",
  danger: "#ff7aa8",
  shadow: "0 1px 2px rgba(0,0,0,.4), 0 8px 28px rgba(0,0,0,.45)",
};

/** Dark stage on the house dark ground: the 3Blue1Brown feel in the house's softer hues. */
export const stageTheme: Theme = {
  name: "stage",
  scheme: "dark",
  background: "#111214",
  surface: "#1a1b1e",
  ink: "#edebe6",
  muted: "#9c988f",
  hairline: "#2a2c30",
  grid: "rgba(237,235,230,.07)",
  axis: "#9c988f",
  accent: "#8fb0ff",
  hues: { blue: "#8fb0ff", teal: "#55cbbd", amber: "#f2a463", violet: "#b79dff", rose: "#ff8597", green: "#73d394" },
  roles,
  type,
  radii,
  lines,
  fills,
  motion,
  chrome: houseDark,
};

/** Warm light paper; its hues are the page-1 light values, so a hue name means the same object as on stage. */
export const paperTheme: Theme = {
  name: "paper",
  scheme: "light",
  background: "#faf9f6",
  surface: "#ffffff",
  ink: "#1b1a18",
  muted: "#6c6860",
  hairline: "#e6e2da",
  grid: "#e6e2da",
  axis: "#6c6860",
  accent: "#2b55c9",
  hues: { blue: "#2b55c9", teal: "#0b7369", amber: "#b0500c", violet: "#6a3fd0", rose: "#b4233a", green: "#1d7a3c" },
  roles,
  type,
  radii,
  lines,
  fills,
  motion,
  chrome: houseLight,
};

/** A cooler dark: the blueprint slate ground and hues. */
export const chalkTheme: Theme = {
  name: "chalk",
  scheme: "dark",
  background: "#0d141d",
  surface: "#16212e",
  ink: "#e8eef6",
  muted: "#93a2b5",
  hairline: "#2a3a4e",
  grid: "rgba(140,180,230,.07)",
  axis: "#93a2b5",
  accent: "#7aa7ff",
  hues: { blue: "#7aa7ff", teal: "#4fd1bf", amber: "#f2b155", violet: "#c29bff", rose: "#ff7aa8", green: "#5ad49a" },
  roles,
  type,
  radii,
  lines,
  fills,
  motion,
  chrome: houseSlate,
};

export const themes = { stage: stageTheme, paper: paperTheme, chalk: chalkTheme } as const;
export type ThemeName = keyof typeof themes;

/** A light and a dark theme; the player follows prefers-color-scheme between them. */
export interface ThemePair {
  readonly light: Theme;
  readonly dark: Theme;
}

export const DEFAULT_THEMES: ThemePair = { light: paperTheme, dark: stageTheme };

/** Any part of a theme, to change it. Nested groups merge key by key. */
export interface ThemeOverrides {
  readonly name?: string;
  readonly scheme?: "light" | "dark";
  readonly background?: string;
  readonly surface?: string;
  readonly ink?: string;
  readonly muted?: string;
  readonly hairline?: string;
  readonly grid?: string;
  readonly axis?: string;
  readonly accent?: string;
  readonly hues?: Partial<Record<HueName, string>>;
  readonly roles?: Partial<Record<HueRole, HueName>>;
  readonly type?: Partial<Omit<ThemeType, "size">> & { readonly size?: Partial<ThemeType["size"]> };
  readonly radii?: Partial<ThemeRadii>;
  readonly lines?: Partial<ThemeLines>;
  readonly fills?: Partial<ThemeFills>;
  readonly motion?: Partial<ThemeMotion>;
  readonly chrome?: Partial<ChromeTokens>;
}

/** A new theme: base with overrides laid over it. Neither input is changed. */
export function theme(base: Theme, overrides: ThemeOverrides = {}): Theme {
  const { hues, roles: r, type: t, radii: ra, lines: l, fills: f, motion: m, chrome: c, ...flat } = overrides;
  return {
    ...base,
    ...flat,
    hues: { ...base.hues, ...hues },
    roles: { ...base.roles, ...r },
    type: { ...base.type, ...t, size: { ...base.type.size, ...t?.size } },
    radii: { ...base.radii, ...ra },
    lines: { ...base.lines, ...l },
    fills: { ...base.fills, ...f },
    motion: { ...base.motion, ...m },
    chrome: { ...base.chrome, ...c },
  };
}

const HUE_NAMES: readonly string[] = ["blue", "teal", "amber", "violet", "rose", "green"];
const isHueName = (k: string): k is HueName => HUE_NAMES.includes(k);

/** The colour a role names on a theme. */
export function hueOf(t: Theme, role: ColorRole): string {
  switch (role) {
    case "ink":
    case "muted":
    case "axis":
    case "grid":
    case "hairline":
    case "accent":
    case "background":
    case "surface":
      return t[role];
    default:
      return isHueName(role) ? t.hues[role] : t.hues[t.roles[role]];
  }
}

/** The theme to show for a colour scheme. */
export function themeFor(pair: ThemePair, dark: boolean): Theme {
  return dark ? pair.dark : pair.light;
}

const parseHex = (c: string): readonly [number, number, number] | null => {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim());
  if (m === null || m[1] === undefined) return null;
  const h = m[1].length === 3 ? Array.from(m[1], (d) => d + d).join("") : m[1];
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
};

/** WCAG relative luminance of a #rgb or #rrggbb colour; NaN for anything else. */
export function relativeLuminance(color: string): number {
  const rgb = parseHex(color);
  if (rgb === null) return Number.NaN;
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio of two hex colours, 1..21; NaN when either is not hex. */
export function contrastRatio(a: string, b: string): number {
  const x = relativeLuminance(a);
  const y = relativeLuminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
