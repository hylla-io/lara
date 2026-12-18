/** Reading and writing a Hand as JSON, with every field checked. */
import {
  type Glyph,
  type GlyphPath,
  type GlyphPoint,
  type Hand,
  HAND_FORMAT,
  HAND_FORMAT_VERSION,
  HandError,
  type HandMetrics,
  type HandSettings,
  type JitterAmounts,
  type ToolProfile,
} from "./form.ts";

/** Bounds on the work a hostile file can cause. */
export const LIMITS = { glyphKeys: 4096, variants: 16, paths: 32, points: 2000 } as const;

type Obj = Record<string, unknown>;

function fail(path: string, problem: string): never {
  throw new HandError({ path, problem });
}

function obj(v: unknown, path: string): Obj {
  if (typeof v !== "object" || v === null || Array.isArray(v)) fail(path, "must be an object");
  return v as Obj;
}

function num(v: unknown, path: string, min: number, max: number): number {
  if (typeof v !== "number" || !Number.isFinite(v)) fail(path, "must be a finite number");
  if (v < min || v > max) fail(path, `must be between ${min} and ${max}, got ${v}`);
  return v;
}

function str(v: unknown, path: string, maxLength = 128): string {
  if (typeof v !== "string" || v.length === 0 || v.length > maxLength) {
    fail(path, `must be a string of 1 to ${maxLength} characters`);
  }
  return v;
}

function arr(v: unknown, path: string, min: number, max: number): readonly unknown[] {
  if (!Array.isArray(v)) fail(path, "must be an array");
  if (v.length < min || v.length > max) fail(path, `must hold ${min} to ${max} items`);
  return v;
}

function point(v: unknown, path: string): GlyphPoint {
  const o = obj(v, path);
  const out: { x: number; y: number; p?: number; c?: true; s?: number } = {
    x: num(o.x, `${path}.x`, -10, 10),
    y: num(o.y, `${path}.y`, -10, 10),
  };
  if (o.p !== undefined) out.p = num(o.p, `${path}.p`, 0, 1);
  if (o.c !== undefined) {
    if (o.c !== true) fail(`${path}.c`, "must be true when present");
    out.c = true;
  }
  if (o.s !== undefined) out.s = num(o.s, `${path}.s`, 0, 10);
  return out;
}

function xy(v: unknown, path: string): { x: number; y: number } {
  const o = obj(v, path);
  return { x: num(o.x, `${path}.x`, -10, 10), y: num(o.y, `${path}.y`, -10, 10) };
}

/** Checks one glyph; throws HandError on the first fault. */
export function validateGlyph(v: unknown, path = "glyph"): Glyph {
  const o = obj(v, path);
  const paths: GlyphPath[] = arr(o.paths, `${path}.paths`, 1, LIMITS.paths).map((p, i) =>
    arr(p, `${path}.paths[${i}]`, 1, LIMITS.points).map((q, j) => point(q, `${path}.paths[${i}][${j}]`)),
  );
  const glyph: {
    paths: GlyphPath[];
    advance: number;
    entry?: { x: number; y: number };
    exit?: { x: number; y: number };
    stretchy?: true;
    jitter?: Partial<Pick<JitterAmounts, "starts" | "ends" | "curvature">>;
  } = { paths, advance: num(o.advance, `${path}.advance`, 0.001, 10) };
  if (o.entry !== undefined) glyph.entry = xy(o.entry, `${path}.entry`);
  if (o.exit !== undefined) glyph.exit = xy(o.exit, `${path}.exit`);
  if (o.stretchy !== undefined) {
    if (o.stretchy !== true) fail(`${path}.stretchy`, "must be true when present");
    glyph.stretchy = true;
  }
  if (o.jitter !== undefined) {
    const j = obj(o.jitter, `${path}.jitter`);
    const out: { starts?: number; ends?: number; curvature?: number } = {};
    for (const k of ["starts", "ends", "curvature"] as const) {
      if (j[k] !== undefined) out[k] = num(j[k], `${path}.jitter.${k}`, 0, 1);
    }
    glyph.jitter = out;
  }
  return glyph;
}

function jitter(v: unknown, path: string): JitterAmounts {
  const o = obj(v, path);
  return {
    starts: num(o.starts, `${path}.starts`, 0, 1),
    ends: num(o.ends, `${path}.ends`, 0, 1),
    curvature: num(o.curvature, `${path}.curvature`, 0, 1),
    width: num(o.width, `${path}.width`, 0, 1),
    gaps: num(o.gaps, `${path}.gaps`, 0, 1),
    pressure: num(o.pressure, `${path}.pressure`, 0, 1),
  };
}

/** Checks hand settings; throws HandError on the first fault. */
export function validateSettings(v: unknown, path = "settings"): HandSettings {
  const o = obj(v, path);
  if (typeof o.joined !== "boolean") fail(`${path}.joined`, "must be true or false");
  return {
    slant: num(o.slant, `${path}.slant`, -45, 45),
    size: num(o.size, `${path}.size`, 0.01, 10000),
    letterGap: num(o.letterGap, `${path}.letterGap`, -1, 2),
    wordGap: num(o.wordGap, `${path}.wordGap`, 0, 5),
    lineHeight: num(o.lineHeight, `${path}.lineHeight`, 0.1, 10),
    baselineWander: num(o.baselineWander, `${path}.baselineWander`, 0, 1),
    joined: o.joined,
    speed: num(o.speed, `${path}.speed`, 0.01, 1000),
    liftMs: num(o.liftMs, `${path}.liftMs`, 0, 10000),
    jitter: jitter(o.jitter, `${path}.jitter`),
    jitterScale: num(o.jitterScale, `${path}.jitterScale`, 0, 10),
    tool: str(o.tool, `${path}.tool`, 64),
  };
}

/** Checks a tool profile; throws HandError on the first fault. */
export function validateTool(v: unknown, path = "tool"): ToolProfile {
  const o = obj(v, path);
  if (o.kind !== "pen" && o.kind !== "pencil") fail(`${path}.kind`, "must be pen or pencil");
  return {
    kind: o.kind,
    width: num(o.width, `${path}.width`, 0.001, 1),
    handAngle: num(o.handAngle, `${path}.handAngle`, 1, 90),
    azimuth: num(o.azimuth, `${path}.azimuth`, 0, 360),
    pressure: num(o.pressure, `${path}.pressure`, 0, 1),
    inkLevel: num(o.inkLevel, `${path}.inkLevel`, 0, 1),
    leadSharpness: num(o.leadSharpness, `${path}.leadSharpness`, 0, 1),
    color: str(o.color, `${path}.color`, 64),
  };
}

function metrics(v: unknown, path: string): HandMetrics {
  const o = obj(v, path);
  return {
    xHeight: num(o.xHeight, `${path}.xHeight`, 0.01, 5),
    capHeight: num(o.capHeight, `${path}.capHeight`, 0.01, 5),
    ascent: num(o.ascent, `${path}.ascent`, 0.01, 5),
    descent: num(o.descent, `${path}.descent`, 0, 5),
  };
}

/** Checks a whole hand from parsed JSON; throws HandError on the first fault. */
export function validateHand(v: unknown): Hand {
  const o = obj(v, "hand");
  if (o.format !== HAND_FORMAT) fail("format", `must be "${HAND_FORMAT}"`);
  if (o.version !== HAND_FORMAT_VERSION) fail("version", `this build reads version ${HAND_FORMAT_VERSION} only`);
  const g = obj(o.glyphs, "glyphs");
  const keys = Object.keys(g);
  if (keys.length > LIMITS.glyphKeys) fail("glyphs", `more than ${LIMITS.glyphKeys} keys`);
  const glyphs: Record<string, readonly Glyph[]> = {};
  for (const key of keys) {
    str(key, `glyphs key "${key.slice(0, 16)}"`, 32);
    glyphs[key] = arr(g[key], `glyphs.${key}`, 1, LIMITS.variants).map((x, i) => validateGlyph(x, `glyphs.${key}[${i}]`));
  }
  const hand: { -readonly [K in keyof Hand]: Hand[K] } = {
    format: HAND_FORMAT,
    version: HAND_FORMAT_VERSION,
    name: str(o.name, "name"),
    metrics: metrics(o.metrics, "metrics"),
    settings: validateSettings(o.settings),
    glyphs,
  };
  if (o.tools !== undefined) {
    const t = obj(o.tools, "tools");
    const tools: Record<string, ToolProfile> = {};
    for (const k of Object.keys(t).slice(0, 65)) tools[k] = validateTool(t[k], `tools.${k}`);
    if (Object.keys(t).length > 64) fail("tools", "more than 64 tools");
    hand.tools = tools;
  }
  return hand;
}

/** The hand as JSON text. */
export function handToJson(hand: Hand): string {
  return JSON.stringify(hand);
}

/** A hand from JSON text; throws HandError on bad JSON or a bad field. */
export function handFromJson(text: string): Hand {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    fail("hand", "is not valid JSON");
  }
  return validateHand(parsed);
}
