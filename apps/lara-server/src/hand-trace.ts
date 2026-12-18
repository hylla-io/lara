/**
 * Tracing: a vision model reads a photo or a tablet drawing of handwritten characters and gives,
 * for each character in reading order, its box and its pen path as polylines through the middle
 * of the stroke. Coordinates are fractions of the image. The reply is checked and capped here,
 * then cleaned (points kept inside the image, repeats dropped) and grouped by character, so the
 * trainer can take each one as a sample of that letter.
 */
import type { Model } from "blicka";
import { askChecked, type Checked, isFiniteNumber } from "./agent-call.ts";
import { isRecord } from "lara-delat";

export const TRACE_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
/** The base64 of an image of at most about 4.5 MB. */
export const MAX_TRACE_IMAGE_BASE64 = 6 * 1024 * 1024;
export const MAX_EXPECT = 400;
export const TRACE_LIMITS = { chars: 200, pathsPerChar: 8, pointsPerPath: 120, points: 12_000 } as const;
/** How far outside the image a coordinate may fall before the reply counts as malformed. */
const SLACK = 0.02;

export type TracePoint = readonly [number, number];

export interface TraceSample {
  readonly paths: readonly (readonly TracePoint[])[];
  readonly box: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
}

export interface TracedLetter {
  readonly char: string;
  readonly samples: readonly TraceSample[];
}

const num = { type: "number" } as const;

export const TRACE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["chars"],
  properties: {
    chars: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["char", "box", "paths"],
        properties: {
          char: { type: "string" },
          box: { type: "object", additionalProperties: false, required: ["x", "y", "w", "h"], properties: { x: num, y: num, w: num, h: num } },
          paths: { type: "array", items: { type: "array", items: { type: "array", items: num } } },
        },
      },
    },
  },
} as const;

export const TRACE_SYSTEM = [
  "You trace handwriting for a handwriting trainer. The person wrote characters by hand, on paper (a photo) or on a tablet (a drawing),",
  "so that a program can learn the shape of their hand. You report geometry only. You never judge, correct or complete the writing.",
  "Answer with JSON in the given schema and nothing else.",
].join(" ");

export function traceTask(expect: string | null): string {
  const lines = [
    "These are handwritten characters. For each character, in reading order (left to right, then the next line down), give:",
    "- char: the one character it is (a letter, digit or symbol), exactly as written, upper or lower case kept.",
    "- box: its bounding box around the ink, as x, y, w, h.",
    "- paths: its pen path, as one or more polylines. Each polyline is one pen-down movement: a list of [x, y] points that follows the middle of the stroke, in the order and direction a hand would write it.",
    "",
    "Coordinates: fractions of the image, from 0 to 1. x grows to the right, y grows downward; [0, 0] is the top-left corner of the image.",
    "Polylines:",
    "- Follow the centre line of the ink, not its edges. Do not outline the stroke.",
    "- Start where the pen would touch down and end where it would lift. A letter such as t or x has two pen-down movements; i and j have a separate dot.",
    "- Use enough points to keep the shape: more on curves, fewer on straight parts; about 8 to 40 points for a stroke, at most " + TRACE_LIMITS.pointsPerPath + ".",
    "- At most " + TRACE_LIMITS.pathsPerChar + " polylines for one character, and at most " + TRACE_LIMITS.chars + " characters.",
    "Leave out ruled lines, margins, smudges, crossed-out writing and anything that is not a character. If a character cannot be made out, leave it out rather than guess.",
  ];
  if (expect !== null) {
    lines.push("", "The person says the image holds these characters, in this order (spaces only separate them): " + JSON.stringify(expect), "Use this to name each character. If the image shows fewer, give only those you can see.");
  }
  return lines.join("\n");
}

const isChar = (v: unknown): v is string => typeof v === "string" && [...v].length === 1 && v.trim() !== "";
const inRange = (v: number): boolean => v >= -SLACK && v <= 1 + SLACK;
const clamp01 = (v: number): number => Math.round(Math.min(1, Math.max(0, v)) * 10_000) / 10_000;

/** Checks a tracing reply and cleans it; a reply over any limit or out of the image is refused. */
export function checkTrace(reply: unknown, expect: string | null): Checked<TracedLetter[]> {
  const problems: string[] = [];
  if (!isRecord(reply) || !Array.isArray(reply.chars)) return { ok: false, problems: ["the reply must be an object with a chars list"] };
  if (reply.chars.length > TRACE_LIMITS.chars) return { ok: false, problems: ["at most " + TRACE_LIMITS.chars + " characters"] };
  let total = 0;
  const found: { char: string; sample: TraceSample }[] = [];
  reply.chars.forEach((c: unknown, i: number) => {
    const at = "chars[" + i + "]";
    if (!isRecord(c)) return problems.push(at + " must be an object");
    if (!isChar(c.char)) problems.push(at + ".char must be exactly one character");
    const b = c.box;
    if (!isRecord(b) || ![b.x, b.y, b.w, b.h].every(isFiniteNumber)) return problems.push(at + ".box must have numbers x, y, w and h");
    const [x, y, w, h] = [b.x, b.y, b.w, b.h] as number[];
    if (!(w! > 0 && h! > 0) || !inRange(x!) || !inRange(y!) || !inRange(x! + w!) || !inRange(y! + h!)) problems.push(at + ".box must lie inside the image, with w and h above 0");
    if (!Array.isArray(c.paths) || c.paths.length === 0 || c.paths.length > TRACE_LIMITS.pathsPerChar) {
      return problems.push(at + ".paths must hold 1 to " + TRACE_LIMITS.pathsPerChar + " polylines");
    }
    const paths: TracePoint[][] = [];
    c.paths.forEach((path: unknown, j: number) => {
      const pat = at + ".paths[" + j + "]";
      if (!Array.isArray(path) || path.length < 2 || path.length > TRACE_LIMITS.pointsPerPath) return problems.push(pat + " must hold 2 to " + TRACE_LIMITS.pointsPerPath + " points");
      total += path.length;
      const pts: TracePoint[] = [];
      for (const p of path as unknown[]) {
        if (!Array.isArray(p) || p.length !== 2 || !isFiniteNumber(p[0]) || !isFiniteNumber(p[1])) return problems.push(pat + " must be a list of [x, y] number pairs");
        if (!inRange(p[0]) || !inRange(p[1])) return problems.push(pat + " has a point outside the image (0 to 1)");
        const q: TracePoint = [clamp01(p[0]), clamp01(p[1])];
        const last = pts.at(-1);
        if (!last || last[0] !== q[0] || last[1] !== q[1]) pts.push(q);
      }
      if (pts.length >= 2) paths.push(pts);
    });
    if (problems.length === 0 && paths.length === 0) problems.push(at + " has no polyline with two different points");
    if (problems.length === 0) found.push({ char: c.char as string, sample: { paths, box: { x: clamp01(x!), y: clamp01(y!), w: clamp01(w!), h: clamp01(h!) } } });
  });
  if (total > TRACE_LIMITS.points) problems.push("at most " + TRACE_LIMITS.points + " points in all");
  if (problems.length === 0 && expect !== null) {
    const want = [...expect.replace(/\s+/g, "")];
    const got = found.map((f) => f.char);
    if (got.length > want.length || got.some((ch, k) => ch !== want[k])) problems.push("the characters should follow the person's list " + JSON.stringify(want.join("")) + " in order; you gave " + JSON.stringify(got.join("")));
  }
  if (problems.length > 0) return { ok: false, problems };
  const letters = new Map<string, TraceSample[]>();
  for (const f of found) letters.set(f.char, [...(letters.get(f.char) ?? []), f.sample]);
  return { ok: true, value: [...letters].map(([char, samples]) => ({ char, samples })) };
}

export interface TraceInput {
  readonly image: { readonly mediaType: string; readonly data: string };
  readonly expect: string | null;
}

export async function traceHand(model: Model, input: TraceInput): Promise<TracedLetter[]> {
  let rounds = 0;
  return askChecked({
    model,
    system: TRACE_SYSTEM,
    first: { role: "user", parts: [{ type: "image", mediaType: input.image.mediaType, data: input.image.data }, { type: "text", text: traceTask(input.expect) }] },
    schema: TRACE_SCHEMA,
    name: "handstil_trace",
    tag: "lara-hand-trace",
    maxOutputTokens: 32_000,
    // The person's list names the characters; a reply that still differs after the repair is
    // kept, since the photo may simply hold fewer or other characters than they said.
    check: (reply) => checkTrace(reply, rounds++ === 0 ? input.expect : null),
  });
}
