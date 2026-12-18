/**
 * A hand as small plain data for a standalone script, and back. Lossless: every number is kept
 * exactly as written, so the script draws what the library draws.
 */
import { type Glyph, type GlyphPath, type GlyphPoint, HAND_FORMAT, HAND_FORMAT_VERSION, type Hand, type ShapeMode } from "../form.ts";

/** One glyph: advance, paths as text, and the rest only when present. */
export type PackedGlyph = readonly [advance: number, paths: string, more?: PackedMore];

export interface PackedMore {
  /** Entry and exit. */
  readonly e?: readonly [number, number];
  readonly x?: readonly [number, number];
  readonly v?: Glyph["variation"];
  /** Modes: standard deviation and steps as text. */
  readonly m?: readonly (readonly [number, string])[];
  readonly s?: 1;
}

export interface PackedHand {
  readonly name: string;
  readonly metrics: Hand["metrics"];
  readonly settings: Hand["settings"];
  readonly tools?: Hand["tools"];
  readonly glyphs: Readonly<Record<string, readonly PackedGlyph[]>>;
}

/** Shortest exact text for a number: "0.5" becomes ".5", and -0 stays -0. */
function num(n: number): string {
  if (Object.is(n, -0)) return "-0";
  const s = String(n);
  return s.startsWith("0.") ? s.slice(1) : s.startsWith("-0.") ? `-${s.slice(2)}` : s;
}

/** Points as "x,y,p,s" with empty fields for absent ones and trailing ones dropped, "!" for a corner. */
function packPoint(q: GlyphPoint): string {
  const f = [num(q.x), num(q.y), q.p === undefined ? "" : num(q.p), q.s === undefined ? "" : num(q.s)];
  while (f.length > 2 && f[f.length - 1] === "") f.pop();
  return f.join(",") + (q.c ? "!" : "");
}

function packPaths(paths: readonly (readonly GlyphPoint[])[]): string {
  return paths.map((p) => p.map(packPoint).join(" ")).join("|");
}

export function unpackPaths(text: string): GlyphPath[] {
  return text.split("|").map((part) =>
    part === ""
      ? []
      : part.split(" ").map((token): GlyphPoint => {
          const corner = token.endsWith("!");
          const [x, y, p, s] = (corner ? token.slice(0, -1) : token).split(",");
          return {
            x: Number(x),
            y: Number(y),
            ...(p !== undefined && p !== "" ? { p: Number(p) } : {}),
            ...(corner ? { c: true as const } : {}),
            ...(s !== undefined && s !== "" ? { s: Number(s) } : {}),
          };
        }),
  );
}

export function packGlyph(g: Glyph): PackedGlyph {
  const more: PackedMore = {
    ...(g.entry ? { e: [g.entry.x, g.entry.y] as const } : {}),
    ...(g.exit ? { x: [g.exit.x, g.exit.y] as const } : {}),
    ...(g.variation ? { v: g.variation } : {}),
    ...(g.modes ? { m: g.modes.map((m) => [m.sd, packPaths(m.paths)] as const) } : {}),
    ...(g.stretchy ? { s: 1 as const } : {}),
  };
  return Object.keys(more).length > 0 ? [g.advance, packPaths(g.paths), more] : [g.advance, packPaths(g.paths)];
}

export function unpackGlyph(p: PackedGlyph): Glyph {
  const [advance, paths, more] = p;
  const modes: ShapeMode[] | undefined = more?.m?.map(([sd, steps]) => ({ sd, paths: unpackPaths(steps).map((path) => path.map((q) => ({ x: q.x, y: q.y }))) }));
  return {
    paths: unpackPaths(paths),
    advance,
    ...(more?.e ? { entry: { x: more.e[0], y: more.e[1] } } : {}),
    ...(more?.x ? { exit: { x: more.x[0], y: more.x[1] } } : {}),
    ...(more?.s ? { stretchy: true as const } : {}),
    ...(more?.v ? { variation: more.v } : {}),
    ...(modes ? { modes } : {}),
  };
}

export function packHand(hand: Hand): PackedHand {
  return {
    name: hand.name,
    metrics: hand.metrics,
    settings: hand.settings,
    ...(hand.tools ? { tools: hand.tools } : {}),
    glyphs: Object.fromEntries(Object.entries(hand.glyphs).map(([k, v]) => [k, v.map(packGlyph)])),
  };
}

export function unpackHand(p: PackedHand): Hand {
  return {
    format: HAND_FORMAT,
    version: HAND_FORMAT_VERSION,
    name: p.name,
    metrics: p.metrics,
    settings: p.settings,
    glyphs: Object.fromEntries(Object.entries(p.glyphs).map(([k, v]) => [k, v.map(unpackGlyph)])),
    ...(p.tools ? { tools: p.tools } : {}),
  };
}
