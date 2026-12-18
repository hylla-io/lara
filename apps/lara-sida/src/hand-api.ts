/**
 * The hand's contract with lara-server, as plain data: the stored hand and the trainer's
 * progress (GET and PUT /api/hand), a photo traced into letters (POST /api/hand/trace) and an
 * agent's proposed adjustments (POST /api/hand/advise). Parsers keep what they can read; a
 * missing endpoint (404) or a server without a reader (503) is a normal answer the page degrades on.
 */
import { type Adjustment, type Hand, validateHand } from "handstil";
import { serverMessage } from "./server-words.ts";

export const API_HAND = "/api/hand";
export const API_HAND_TRACE = "/api/hand/trace";
export const API_HAND_ADVISE = "/api/hand/advise";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** The hand as stored: the hand itself and the trainer's progress as JSON text, each or both absent. */
export interface StoredHand {
  readonly hand: Hand | null;
  readonly progress: string | null;
}

/** A hand from JSON data, or null when handstil's validator refuses it. */
export function handOf(value: unknown): Hand | null {
  if (!isObj(value)) return null;
  try {
    return validateHand(value);
  } catch {
    return null;
  }
}

/** Progress is sent as an object; text is read too. Null when it is neither. */
function progressOf(value: unknown): string | null {
  if (typeof value === "string" && value !== "") return value;
  return isObj(value) ? JSON.stringify(value) : null;
}

/** GET /api/hand: { hand, progress }. */
export function parseStoredHand(value: unknown): StoredHand {
  const o = isObj(value) ? value : {};
  return { hand: handOf(o.hand), progress: progressOf(o.progress) };
}

/** PUT /api/hand: { hand, progress? }, the progress as the object it holds. */
export function handPutBody(hand: Hand, progress?: string | null): string {
  let p: unknown;
  if (progress) {
    try {
      p = JSON.parse(progress) as unknown;
    } catch {
      p = undefined;
    }
  }
  return JSON.stringify(p === undefined ? { hand } : { hand, progress: p });
}

// ---- tracing ------------------------------------------------------------------------------------

/** A box in fractions of the image, top left origin. */
export interface FracBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** One traced writing of a character: its paths and box, in fractions of the image. */
export interface TracedSample {
  readonly paths: readonly (readonly (readonly [number, number])[])[];
  readonly box: FracBox;
}

export interface TracedLetter {
  readonly char: string;
  readonly samples: readonly TracedSample[];
}

const unit = (v: unknown): v is number => finite(v) && v >= -0.5 && v <= 1.5;
const MAX_LETTERS = 400;
const MAX_POINTS = 2000;

function parseSample(v: unknown): TracedSample | undefined {
  if (!isObj(v) || !isObj(v.box) || !Array.isArray(v.paths)) return undefined;
  const b = v.box;
  if (!unit(b.x) || !unit(b.y) || !finite(b.w) || !finite(b.h) || b.w <= 0 || b.h <= 0) return undefined;
  const paths = v.paths.flatMap((p) => {
    if (!Array.isArray(p)) return [];
    const pts = p.flatMap((q) => (Array.isArray(q) && unit(q[0]) && unit(q[1]) ? [[q[0], q[1]] as const] : [])).slice(0, MAX_POINTS);
    return pts.length >= 2 ? [pts] : [];
  });
  return paths.length === 0 ? undefined : { paths, box: { x: b.x, y: b.y, w: b.w, h: b.h } };
}

/** POST /api/hand/trace: { letters: [{ char, samples: [{ paths, box }] }] }. */
export function parseTrace(value: unknown): TracedLetter[] {
  const list = isObj(value) && Array.isArray(value.letters) ? value.letters.slice(0, MAX_LETTERS) : [];
  return list.flatMap((l) => {
    if (!isObj(l) || typeof l.char !== "string" || l.char === "" || Array.from(l.char).length > 8 || !Array.isArray(l.samples)) return [];
    const samples = l.samples.map(parseSample).filter((s): s is TracedSample => s !== undefined);
    return samples.length === 0 ? [] : [{ char: l.char, samples }];
  });
}

/** The trace request; `expect` is left out when the person typed nothing. */
export function traceBody(options: { readonly mediaType: string; readonly data: string; readonly expect: string }): string {
  const expect = options.expect.trim();
  return JSON.stringify({ image: { mediaType: options.mediaType, data: options.data }, ...(expect === "" ? {} : { expect }) });
}

// ---- advice ---------------------------------------------------------------------------------------

export interface Advice {
  readonly adjustments: readonly Adjustment[];
  readonly explain: string;
}

/** POST /api/hand/advise: { adjustments, explain }. Only the adjustment's own three fields are kept. */
export function parseAdvice(value: unknown): Advice | undefined {
  if (!isObj(value) || !Array.isArray(value.adjustments)) return undefined;
  const adjustments = value.adjustments.slice(0, 50).flatMap((a): Adjustment[] => {
    if (!isObj(a) || typeof a.setting !== "string" || !finite(a.change)) return [];
    if (a.glyph !== undefined && typeof a.glyph !== "string") return [];
    return [{ ...(typeof a.glyph === "string" ? { glyph: a.glyph } : {}), setting: a.setting.slice(0, 64), change: a.change }];
  });
  return { adjustments, explain: typeof value.explain === "string" ? value.explain.slice(0, 2000) : "" };
}

export function adviseBody(say: string): string {
  return JSON.stringify({ say: say.trim().slice(0, 2000) });
}

/** A plain sentence for a hand request that failed, with the server's own message when it sent one. */
export function handFailure(status: number | null, body: unknown, what: "load" | "save" | "trace" | "advise"): string {
  if (status === null) return what === "save" ? "Not saved: the server cannot be reached. A copy is kept on this device." : "The server cannot be reached right now.";
  if (status === 404) {
    if (what === "trace") return "This server cannot read photos of handwriting yet.";
    if (what === "advise") return "This server has no agent to ask yet.";
    return what === "save" ? "This server does not keep a hand yet. A copy is kept on this device." : "This server does not keep a hand yet.";
  }
  if (status === 503) return "No reader is set up on this server, so this cannot be done right now.";
  if (status === 402) return "The spending limit for the reader is reached. Nothing was charged for this.";
  if (status === 502) return "The reader did not give a usable answer. Try again.";
  const said = serverMessage(body);
  if (status === 422 && what === "save") return "Not saved: the server says the hand is not valid" + (said ? " (" + said + ")." : ".");
  return (what === "save" ? "Not saved" : "That did not work") + " (the server answered " + status + (said ? ": " + said : "") + ").";
}
