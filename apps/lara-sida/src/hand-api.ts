/**
 * The hand's contract with lara-server, as plain data: the stored hand and the trainer's
 * progress (GET and PUT /api/hand), a photo traced into letters (POST /api/hand/trace) and an
 * agent's proposed adjustments, asked about the hand the page holds (POST /api/hand/advise). Parsers keep what they can read; a
 * missing endpoint (404) or a server without a reader (503) is a normal answer the page degrades on.
 */
import { type Adjustment, fromTraced, type Hand, HandError, type TracedLetter, TRACED_LIMITS, validateHand } from "handstil";
import { joinProgress, splitProgress, TRAINER_LIMITS, type TrainerSample } from "handstil/trainer";
import { type Stroke, validateStroke } from "linje";
import { serverError, serverMessage } from "./server-words.ts";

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

/**
 * The progress without the hand inside it. The hand always travels and is kept beside the
 * progress, so keeping it inside too would send and store it twice (handstil's splitProgress).
 * Text that does not split is kept as it is.
 */
export function progressApart(progress: string): string {
  try {
    return splitProgress(progress).progress;
  } catch {
    return progress;
  }
}

/** The progress with the hand put back where the trainer reads it; text that already holds a hand, or does not join, is kept as it is. */
export function progressJoined(progress: string, hand: Hand | null): string {
  let o: unknown;
  try {
    o = JSON.parse(progress);
  } catch {
    return progress;
  }
  if (hand === null || !isObj(o) || Object.hasOwn(o, "hand")) return progress;
  try {
    return joinProgress({ hand: JSON.stringify(hand), progress });
  } catch {
    return progress;
  }
}

/** GET /api/hand: { hand, progress }, the progress joined with the hand kept beside it. */
export function parseStoredHand(value: unknown): StoredHand {
  const o = isObj(value) ? value : {};
  const hand = handOf(o.hand);
  const progress = progressOf(o.progress);
  return { hand, progress: progress === null ? null : progressJoined(progress, hand) };
}

/** PUT /api/hand: { hand, progress? }, the progress as the object it holds, without a second copy of the hand. */
export function handPutBody(hand: Hand, progress?: string | null): string {
  let p: unknown;
  if (progress) {
    try {
      p = JSON.parse(progressApart(progress)) as unknown;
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

/** Where a writing sits on the photo, when the server says: its paths and box in fractions of the image. */
export interface PhotoPlace {
  readonly paths: readonly (readonly (readonly [number, number])[])[];
  readonly box: FracBox;
}

/** One traced writing of a character, as a sample in the trainer's guide-box units. */
export interface TracedWriting {
  readonly char: string;
  readonly sample: TrainerSample;
  /** Only an older server says where the writing is on the photo. */
  readonly place?: PhotoPlace;
}

/** A writing the tracing left out, with the reason in plain words; `index` counts from 0. */
export interface LeftOut {
  readonly char?: string;
  readonly index: number;
  readonly reason: string;
}

export interface Trace {
  readonly writings: readonly TracedWriting[];
  readonly leftOut: readonly LeftOut[];
}

const unit = (v: unknown): v is number => finite(v) && v >= -0.5 && v <= 1.5;
const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const MAX_LETTERS = 400;
const MAX_WRITINGS = 400;
const MAX_POINTS = 2000;
const MAX_REASON = 200;

const charOf = (v: unknown): string | undefined => (typeof v === "string" && v !== "" && Array.from(v).length <= 8 ? v : undefined);
const line = (s: string): string => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > MAX_REASON ? t.slice(0, MAX_REASON - 1) + "…" : t;
};

/** A cleaned sample from a current server, checked as the trainer would check it; undefined when it does not hold. */
function cleanSample(v: unknown): TrainerSample | undefined {
  if (!isObj(v) || !Array.isArray(v.strokes) || v.strokes.length === 0 || v.strokes.length > TRAINER_LIMITS.strokes) return undefined;
  if (!finite(v.baseline) || !finite(v.xHeight) || v.xHeight <= 0) return undefined;
  try {
    for (const s of v.strokes) validateStroke(s as Stroke);
  } catch {
    return undefined;
  }
  // Every writing this route sends was traced off a photo, and the trainer records that.
  return { strokes: v.strokes as Stroke[], baseline: v.baseline, xHeight: v.xHeight, source: "photo" };
}

/** A letter's box on the photo, in fractions of the image, inside it; undefined when it does not read. */
function photoBox(v: unknown): PhotoPlace["box"] | undefined {
  const in01 = (n: unknown): n is number => finite(n) && n >= 0 && n <= 1;
  if (!isObj(v) || !in01(v.x) || !in01(v.y) || !finite(v.w) || !finite(v.h) || v.w <= 0 || v.h <= 0 || v.x + v.w > 1 + 1e-9 || v.y + v.h > 1 + 1e-9) return undefined;
  return { x: v.x, y: v.y, w: v.w, h: v.h };
}

/** An older server's writing: paths and a box in fractions of the image. */
function oldPlace(v: unknown): PhotoPlace | undefined {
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

/** handstil's tracing input for an older server's writing, its numbers kept inside the image. */
function tracedInput(char: string, place: PhotoPlace): TracedLetter {
  const x = clamp01(place.box.x);
  const y = clamp01(place.box.y);
  return {
    char,
    box: { x, y, width: Math.max(1e-6, Math.min(place.box.w, 1 - x)), height: Math.max(1e-6, Math.min(place.box.h, 1 - y)) },
    strokes: place.paths.slice(0, TRACED_LIMITS.strokes).map((p) => p.map(([px, py]) => ({ x: clamp01(px), y: clamp01(py) }))),
  };
}

/** handstil's reason for a letter, without its count in a list the person never saw. */
const ownReason = (problem: string): string => line(problem.replace(/^Letter \d+(: |, )/, ""));

const isIndex = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

/**
 * The server's answer: { samples: [{ index, char, sample }], left: [{ index, char, problem }] },
 * handstil's TracedSample list and the letters fromTraced left out with its reasons. `index` is
 * the letter's place in the traced list, so the reasons name the letter the person sees counted.
 */
function currentTrace(value: Obj): Trace {
  const writings: TracedWriting[] = [];
  const leftOut: LeftOut[] = [];
  const samples = Array.isArray(value.samples) ? value.samples.slice(0, MAX_WRITINGS) : [];
  for (const s of samples) {
    if (!isObj(s) || !isIndex(s.index)) continue;
    const char = charOf(s.char);
    const sample = cleanSample(s.sample);
    // Where the letter is on the photo, when the server says: its box, for the letter's crop and its frame on the photo.
    const box = photoBox(s.box);
    if (char !== undefined && sample !== undefined) writings.push({ char, sample, ...(box === undefined ? {} : { place: { paths: [], box } }) });
    else leftOut.push({ ...(char === undefined ? {} : { char }), index: s.index, reason: "This writing could not be read." });
  }
  const left = Array.isArray(value.left) ? value.left.slice(0, MAX_LETTERS) : [];
  for (const l of left) {
    if (!isObj(l) || !isIndex(l.index) || typeof l.problem !== "string" || l.problem.trim() === "") continue;
    const char = charOf(l.char);
    leftOut.push({ ...(char === undefined ? {} : { char }), index: l.index, reason: ownReason(l.problem) });
  }
  leftOut.sort((a, b) => a.index - b.index);
  return { writings, leftOut };
}

/**
 * POST /api/hand/trace. The current server's answer is { samples, left } (see currentTrace). Two
 * older shapes are still read: { letters: [{ char, samples: [trainer sample] }], leftOut: [{ char?,
 * index, reason }] }, and the oldest, { letters: [{ char, samples: [{ paths, box }] }] } in
 * fractions of the image; those paths go through fromTraced here, with the photo's size, so every
 * server gives the trainer the same kind of sample. A writing that does not read is left out with
 * its reason.
 */
export function parseTrace(value: unknown, imageSize: { readonly width: number; readonly height: number }): Trace {
  if (isObj(value) && (Array.isArray(value.samples) || Array.isArray(value.left))) return currentTrace(value);
  const writings: (TracedWriting | undefined)[] = [];
  const leftOut: LeftOut[] = [];
  const old: { at: number; char: string; place: PhotoPlace }[] = [];
  const list = isObj(value) && Array.isArray(value.letters) ? value.letters.slice(0, MAX_LETTERS) : [];
  for (const l of list) {
    const char = isObj(l) ? charOf(l.char) : undefined;
    if (!isObj(l) || char === undefined || !Array.isArray(l.samples)) continue;
    for (const s of l.samples) {
      if (writings.length >= MAX_WRITINGS) break;
      const at = writings.length;
      const sample = cleanSample(s);
      const place = sample === undefined ? oldPlace(s) : undefined;
      writings.push(sample === undefined ? undefined : { char, sample });
      if (place !== undefined) old.push({ at, char, place });
      else if (sample === undefined) leftOut.push({ char, index: at, reason: "This writing could not be read." });
    }
  }
  if (old.length > 0) {
    try {
      const out = fromTraced(old.map((o) => tracedInput(o.char, o.place)), { imageSize });
      for (const s of out.samples) {
        const o = old[s.index]!;
        writings[o.at] = { char: o.char, sample: s.sample, place: o.place };
      }
      for (const p of out.problems) leftOut.push({ char: old[p.index]!.char, index: old[p.index]!.at, reason: ownReason(p.problem) });
    } catch (e) {
      if (!(e instanceof HandError)) throw e;
      for (const o of old) leftOut.push({ char: o.char, index: o.at, reason: "The tracing was too large to use. Try a photo with fewer letters." });
    }
  }
  const given = isObj(value) && Array.isArray(value.leftOut) ? value.leftOut.slice(0, MAX_LETTERS) : [];
  for (const g of given) {
    if (!isObj(g) || !Number.isSafeInteger(g.index) || (g.index as number) < 0 || typeof g.reason !== "string" || g.reason.trim() === "") continue;
    const char = charOf(g.char);
    leftOut.push({ ...(char === undefined ? {} : { char }), index: g.index as number, reason: line(g.reason) });
  }
  leftOut.sort((a, b) => a.index - b.index);
  return { writings: writings.filter((w): w is TracedWriting => w !== undefined), leftOut };
}

/** The trace request; `expect` is left out when the person typed nothing. */
export function traceBody(options: { readonly mediaType: string; readonly data: string; readonly expect: string }): string {
  const expect = options.expect.trim();
  return JSON.stringify({ image: { mediaType: options.mediaType, data: options.data }, ...(expect === "" ? {} : { expect }) });
}

// ---- advice ---------------------------------------------------------------------------------------

/** One proposed adjustment and the agent's reason for it. */
export interface Proposal {
  readonly adjustment: Adjustment;
  readonly why: string;
}

export interface Advice {
  readonly proposals: readonly Proposal[];
  readonly explain: string;
}

const MAX_WHY = 300;

/** POST /api/hand/advise: { adjustments: [{ glyph?, setting, change, why }], explain }. Only those fields are kept. */
export function parseAdvice(value: unknown): Advice | undefined {
  if (!isObj(value) || !Array.isArray(value.adjustments)) return undefined;
  const proposals = value.adjustments.slice(0, 50).flatMap((a): Proposal[] => {
    if (!isObj(a) || typeof a.setting !== "string" || !finite(a.change)) return [];
    if (a.glyph !== undefined && typeof a.glyph !== "string") return [];
    const adjustment: Adjustment = { ...(typeof a.glyph === "string" ? { glyph: a.glyph } : {}), setting: a.setting.slice(0, 64), change: a.change };
    const why = typeof a.why === "string" ? a.why.replace(/\s+/g, " ").trim().slice(0, MAX_WHY) : "";
    return [{ adjustment, why }];
  });
  return { proposals, explain: typeof value.explain === "string" ? value.explain.slice(0, 2000) : "" };
}

/** The advise request: what the person said and the hand as the page holds it now, so the agent sees no older copy. */
export function adviseBody(say: string, hand: Hand): string {
  return JSON.stringify({ say: say.trim().slice(0, 2000), hand });
}

/** A plain sentence for a hand request that failed, with the server's own message when it sent one. */
export function handFailure(status: number | null, body: unknown, what: "load" | "save" | "trace" | "advise", options: { readonly deviceFull?: boolean } = {}): string {
  const copy = options.deviceFull ? " This device's storage is full too, so the change is kept only in this open page until it saves." : " A copy is kept on this device.";
  if (status === null) return what === "save" ? "Not saved: Lära on your Mac cannot be reached." + copy : "Lära on your Mac cannot be reached right now.";
  const code = serverError(body);
  if (status === 404 && what === "advise" && code === "no-hand") return "There is no hand to change yet: write a few letters first.";
  if (status === 404) {
    if (what === "trace") return "Lära on your Mac cannot read photos of handwriting yet.";
    if (what === "advise") return "Lära on your Mac cannot propose changes to a hand yet.";
    return what === "save" ? "Lära on your Mac does not keep a hand yet." + copy : "Lära on your Mac does not keep a hand yet.";
  }
  if (status === 503) return "The reader on your Mac is not switched on yet, so this cannot be done right now.";
  if (status === 402) return "The spending limit for the reader is reached. Nothing was charged for this.";
  if (status === 502) return "The reader did not give a usable answer. Try again.";
  const said = serverMessage(body);
  const full = options.deviceFull ? copy : "";
  if (status === 413 && what === "save") return "Not saved: the hand and its samples are too large to keep. Remove some samples, then it saves again." + full;
  if (status === 413 && what === "trace") return "The photo is too large to send. Try a smaller photo.";
  if (status === 422 && what === "save") return "Not saved: Lära on your Mac says the hand is not valid" + (said ? " (" + said + ")." : ".") + full;
  return (what === "save" ? "Not saved" : "That did not work") + (said ? " (Lära on your Mac said: " + said + ")." : ". Try again in a moment.") + full;
}
