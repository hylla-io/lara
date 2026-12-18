/** The form of a Hand: plain, versioned JSON a person and an agent refine together. */

export const HAND_FORMAT = "handstil.hand" as const;
export const HAND_FORMAT_VERSION = 1 as const;

/**
 * One point of a glyph's pen path, in em units: x grows right, y grows down, the baseline is
 * y = 0, so the x-height sits at y = -metrics.xHeight.
 */
export interface GlyphPoint {
  readonly x: number;
  readonly y: number;
  /** Pressure 0..1; 0.55 when absent. */
  readonly p?: number;
  /** A sharp corner: smoothing stops and starts again here. */
  readonly c?: true;
  /** Spread of the samples at this point, in em, as fit measured it. */
  readonly s?: number;
}

/** One pen-down movement. */
export type GlyphPath = readonly GlyphPoint[];

/** Jitter amounts. Starts, ends, curvature and gaps are in em; width and pressure are fractions. */
export interface JitterAmounts {
  /** How far a stroke's start wanders. */
  readonly starts: number;
  /** How far a stroke's end wanders. */
  readonly ends: number;
  /** How far the middle of a stroke bows off its ideal line. */
  readonly curvature: number;
  /** Share by which a letter's width grows or shrinks. */
  readonly width: number;
  /** How far the gap between letters grows or shrinks. */
  readonly gaps: number;
  /** Share by which pressure rises or falls. */
  readonly pressure: number;
}

export interface Glyph {
  readonly paths: readonly GlyphPath[];
  /** Distance the pen moves on after this glyph, in em. */
  readonly advance: number;
  /** Where a joining line arrives, for joined writing; the first path should start here. */
  readonly entry?: { readonly x: number; readonly y: number };
  /** Where a joining line leaves; the last path should end here. */
  readonly exit?: { readonly x: number; readonly y: number };
  /** A bracket or sign a math layout may stretch upright. */
  readonly stretchy?: true;
  /** Jitter this glyph measured from real samples; it replaces the hand's amounts it names. */
  readonly jitter?: Partial<Pick<JitterAmounts, "starts" | "ends" | "curvature">>;
}

export interface HandMetrics {
  /** Height of a lowercase x above the baseline, in em. */
  readonly xHeight: number;
  readonly capHeight: number;
  /** Highest ink above the baseline, for line boxes. */
  readonly ascent: number;
  /** Lowest ink below the baseline, as a positive number. */
  readonly descent: number;
}

/** The pen or pencil, as the person holds it. */
export interface ToolProfile {
  readonly kind: "pen" | "pencil";
  /** Line width at neutral pressure, in em. */
  readonly width: number;
  /** Angle of the barrel to the paper in degrees: 90 upright, lower lies flatter. */
  readonly handAngle: number;
  /** Direction the barrel points, in degrees. */
  readonly azimuth: number;
  /** How hard the hand presses, 0..1; 0.5 is neutral. */
  readonly pressure: number;
  /** Ink left in a pen, 0..1; a dry pen draws thinner, fainter and grainier. */
  readonly inkLevel: number;
  /** Sharpness of a pencil lead, 0..1; a blunt lead draws wider. */
  readonly leadSharpness: number;
  /** Any CSS colour. */
  readonly color: string;
}

export interface HandSettings {
  /** Forward lean of the letters, in degrees. */
  readonly slant: number;
  /** Output units per em. */
  readonly size: number;
  /** Extra space between letters, in em. */
  readonly letterGap: number;
  /** Width of a space, in em. */
  readonly wordGap: number;
  /** Distance between baselines, in em. */
  readonly lineHeight: number;
  /** How far the baseline drifts up and down along a line, in em. */
  readonly baselineWander: number;
  /** Join letters where one's exit meets the next one's entry. */
  readonly joined: boolean;
  /** Pen speed while drawing, in em per second. */
  readonly speed: number;
  /** Pause between pen lifts, in milliseconds. */
  readonly liftMs: number;
  readonly jitter: JitterAmounts;
  /** One knob over every jitter amount: 0 writes the ideal, 1 as tuned, 2 twice as loose. */
  readonly jitterScale: number;
  /** Name of a tool in the hand's tools, or of a preset. */
  readonly tool: string;
}

export interface Hand {
  readonly format: typeof HAND_FORMAT;
  readonly version: typeof HAND_FORMAT_VERSION;
  readonly name: string;
  readonly metrics: HandMetrics;
  readonly settings: HandSettings;
  /** Variants per key. A key is one character, or a symbol name such as "integral". */
  readonly glyphs: Readonly<Record<string, readonly Glyph[]>>;
  readonly tools?: Readonly<Record<string, ToolProfile>>;
}

export const DEFAULT_PRESSURE = 0.55;

export const DEFAULT_SETTINGS: HandSettings = {
  slant: 6,
  size: 48,
  letterGap: 0.04,
  wordGap: 0.34,
  lineHeight: 1.5,
  baselineWander: 0.02,
  joined: false,
  speed: 6,
  liftMs: 110,
  jitter: { starts: 0.015, ends: 0.015, curvature: 0.012, width: 0.04, gaps: 0.03, pressure: 0.12 },
  jitterScale: 1,
  tool: "pen",
};

export const DEFAULT_METRICS: HandMetrics = { xHeight: 0.5, capHeight: 0.7, ascent: 0.8, descent: 0.28 };

export const TOOL_PRESETS: Readonly<Record<string, ToolProfile>> = {
  pen: { kind: "pen", width: 0.045, handAngle: 60, azimuth: 225, pressure: 0.5, inkLevel: 1, leadSharpness: 1, color: "#1d2a4d" },
  pencil: { kind: "pencil", width: 0.04, handAngle: 55, azimuth: 225, pressure: 0.5, inkLevel: 1, leadSharpness: 0.7, color: "#3a3a3a" },
};

/** A hand or glyph that cannot be used; `path` names the field, for example `glyphs.a[0].advance`. */
export class HandError extends Error {
  readonly path: string;
  constructor(options: { path: string; problem: string }) {
    super(`handstil: ${options.path}: ${options.problem}`);
    this.name = "HandError";
    this.path = options.path;
  }
}
