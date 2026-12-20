/**
 * The voice of an explainer, as plain data: what the server says about the chosen voice for a scene, the words the
 * page shows for it, and the scene paj plays when a narration is made. The page's part is explainer-voice-view.ts;
 * the server's is lara-server's narration-route.ts (CONTRACT.md, "Narration").
 */
import { type NarrationResult, type Scene, withNarration, withNarrationParts } from "@hylla-io/paj";

export const API_EXPLAINER_VOICE = "/api/explainer-voice";
export const API_EXPLAINER_VOICES = "/api/explainer-voice/voices";
export const API_EXPLAINER_CHOOSE = "/api/explainer-voice/choose";
export const API_EXPLAINER_NEW = "/api/explainer-voice/new";
export const API_MAKE = "/api/narration/make";
export const API_SAMPLE = "/api/narration/sample";
export const API_JOB = "/api/narration/";
/** Where made clips and scene files are served; a narration's file names are joined to it. */
export const CLIP_BASE = "/api/narration/clip/";

export interface VoiceName {
  readonly id: string;
  readonly name: string;
}

/** A made narration: paj's withNarration reads audio and clips. */
export interface NarrationWire extends NarrationResult {
  readonly id: string;
}

export type VoiceState =
  | { readonly setUp: false; readonly voice: VoiceName; readonly message: string }
  | {
      readonly setUp: true;
      readonly voice: VoiceName;
      readonly narration: NarrationWire | null;
      readonly estimateUsd: number;
      readonly where: string;
      /** A voice was made for an earlier version of this explainer; the new sentences cost a cent or more. */
      readonly older?: boolean;
      /** The server is bringing the voice up to date now: the narration job's id and sentence count. */
      readonly updating?: { readonly id: string; readonly total: number };
    };

/** The voice a new explainer is made with, as the making view shows it. */
export type NewVoice =
  | { readonly setUp: false; readonly voice: VoiceName; readonly message: string }
  | { readonly setUp: true; readonly voice: VoiceName; readonly on: boolean; readonly aboutUsd: number; readonly where: string; readonly sentences: readonly string[] };

export interface VoiceRow {
  readonly voice: string;
  readonly name: string;
  readonly about: string;
  readonly filter: string;
  readonly sceneUsd: number;
  readonly sampleUsd: number;
}

export interface VoiceList {
  readonly chosen: string;
  readonly sampleText: string;
  readonly rows: readonly VoiceRow[];
  readonly chips: readonly { readonly key: string; readonly label: string; readonly count: number }[];
}

/** One sentence's progress while a narration is made. */
export interface MakeJob {
  readonly state: "making" | "done" | "failed";
  readonly total: number;
  readonly progress: readonly unknown[];
  /** What the making cost, from its receipt, once done. */
  readonly chargedUsd?: number;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isName = (v: unknown): v is VoiceName => isObj(v) && typeof v.id === "string" && typeof v.name === "string";

export function readState(body: unknown): VoiceState | null {
  if (!isObj(body) || !isName(body.voice)) return null;
  if (body.setUp === false) return typeof body.message === "string" ? { setUp: false, voice: body.voice, message: body.message } : null;
  if (body.setUp !== true || typeof body.estimateUsd !== "number" || typeof body.where !== "string") return null;
  const n = body.narration;
  const narration = isObj(n) && typeof n.id === "string" && Array.isArray(n.clips) && isObj(n.audio) ? (n as unknown as NarrationWire) : null;
  if (n !== null && narration === null) return null;
  const u = body.updating;
  const updating = isObj(u) && typeof u.id === "string" && typeof u.total === "number" ? { id: u.id, total: u.total } : null;
  return { setUp: true, voice: body.voice, narration, estimateUsd: body.estimateUsd, where: body.where, ...(body.older === true ? { older: true } : {}), ...(updating === null ? {} : { updating }) };
}

export function readNewVoice(body: unknown): NewVoice | null {
  if (!isObj(body) || !isName(body.voice)) return null;
  if (body.setUp === false) return typeof body.message === "string" ? { setUp: false, voice: body.voice, message: body.message } : null;
  if (body.setUp !== true || typeof body.on !== "boolean" || typeof body.aboutUsd !== "number" || typeof body.where !== "string") return null;
  const sentences = Array.isArray(body.sentences) ? body.sentences.filter((s): s is string => typeof s === "string" && s.trim() !== "") : [];
  if (sentences.length === 0) return null;
  return { setUp: true, voice: body.voice, on: body.on, aboutUsd: body.aboutUsd, where: body.where, sentences };
}

export function readList(body: unknown): VoiceList | null {
  if (!isObj(body) || typeof body.chosen !== "string" || typeof body.sampleText !== "string" || !Array.isArray(body.rows) || !Array.isArray(body.chips)) return null;
  const rows = body.rows.filter(
    (r): r is VoiceRow => isObj(r) && typeof r.voice === "string" && typeof r.name === "string" && typeof r.about === "string" && typeof r.filter === "string" && typeof r.sceneUsd === "number" && typeof r.sampleUsd === "number",
  );
  const chips = body.chips.filter((c): c is VoiceList["chips"][number] => isObj(c) && typeof c.key === "string" && typeof c.label === "string" && typeof c.count === "number");
  return { chosen: body.chosen, sampleText: body.sampleText, rows, chips };
}

export function readJob(body: unknown): MakeJob | null {
  if (!isObj(body) || (body.state !== "making" && body.state !== "done" && body.state !== "failed") || typeof body.total !== "number" || !Array.isArray(body.progress)) return null;
  const made = body.made;
  const receipt = isObj(made) && isObj(made.receipt) ? made.receipt : null;
  const charged = receipt !== null && typeof receipt.chargedUsd === "number" ? receipt.chargedUsd : null;
  return { state: body.state, total: body.total, progress: body.progress, ...(charged === null ? {} : { chargedUsd: charged }) };
}

/** A price as a person reads it at a glance: "free", "under a cent", or dollars and cents ("$0.12"); never four decimals. */
export function priceText(usd: number): string {
  if (!(usd > 0)) return "free";
  if (usd < 0.01) return "under a cent";
  return "$" + usd.toFixed(2);
}

/** A price said before anything is made, at a glance: "about $0.12"; "under a cent"; "free". */
export function aboutPrice(usd: number): string {
  if (!(usd > 0)) return "free";
  if (usd < 0.01) return "under a cent";
  return "about $" + usd.toFixed(2);
}

/** The switch on the making view: a new explainer is made with this voice. */
export const newVoiceLabel = (name: string, usd: number): string => "With voice: " + name + " · " + aboutPrice(usd);
/** The making view without a key: the explainer is made, silent, and the line says why. */
export const NEW_NOT_SET_UP = "Voice is not set up on your Mac yet, so the explainer is made without one.";
/** Under the player, said once on a device: the explainer plays with captions only. */
export const VOICE_NOT_SET_UP = "Captions only: voice is not set up on your Mac yet.";

/** The caption area's line for an explainer with no voice yet; the Add voice button stands beside it. */
export const NO_VOICE_YET = "No voice yet.";
/** The line for a voice made before the explainer changed, when the new sentences cost a cent or more. */
export const OLDER_VOICE = "The voice was made for an earlier version.";
export const updateLabel = (name: string, usd: number): string => "Update voice: " + name + ", " + priceText(usd);
export const VOICE_UPDATED = "Voice updated.";
/** Said once, right after a voice was made: what it cost. */
export const voiceMadeWords = (usd: number | undefined): string => (usd === undefined ? "Voice made." : usd > 0 ? "Voice made for " + priceText(usd) + "." : "Voice made, at no cost.");

/** The one button under a scene with no narration yet. */
export const addLabel = (name: string, usd: number): string => "Add voice: " + name + ", " + priceText(usd);

/** The line under a scene whose narration is made. */
export const voiceLine = (name: string): string => "Voice: " + name;

export function progressWords(job: MakeJob): string {
  if (job.state === "done") return "Voice made.";
  if (job.state === "failed") return MAKE_FAILED;
  return "Making the voice: " + Math.min(job.progress.length, job.total) + " of " + job.total;
}

/** How the line starts while the server brings a made voice up to date. */
export const UPDATING_PREFIX = "Updating the voice: ";

/** The same progress while the server brings a made voice up to date. */
export function updatingWords(job: MakeJob): string {
  if (job.state === "done") return VOICE_UPDATED;
  if (job.state === "failed") return MAKE_FAILED;
  return UPDATING_PREFIX + Math.min(job.progress.length, job.total) + " of " + job.total;
}

export const MAKE_FAILED = "The voice could not be made just now. Try again later.";
export const NO_ANSWER = "The server did not answer. Try again in a moment.";

/** A refused make or sample in plain words. */
export function refusalWords(status: number | null, body: unknown): string {
  if (status === null) return NO_ANSWER;
  if (status === 402) return "Today's spending limit for voices is reached. Try again tomorrow.";
  if (status === 409) return "The price changed. Look at the new price, then press again.";
  if (status === 400 && isObj(body) && body.reason === "missing-key") return "Voice is not set up on your Mac yet.";
  return MAKE_FAILED;
}

/**
 * An explainer's step scenes with the narration made for the whole explainer, each step playing its own part of the
 * one file (paj withNarrationParts), so the voice lines up with the step shown; null when it does not fit.
 */
export function narratedSteps(steps: readonly Scene[], narration: NarrationResult): Scene[] | null {
  try {
    return withNarrationParts(steps, narration, { base: CLIP_BASE });
  } catch {
    return null;
  }
}

/** The scene with its made narration, or null when the narration does not fit it (other words, a missing file). */
export function narratedScene(scene: Scene, narration: NarrationResult): Scene | null {
  try {
    return withNarration(scene, narration, { base: CLIP_BASE });
  } catch {
    return null;
  }
}

/** True when a row with this filter value is shown under the chip. */
export const shownUnder = (filter: string, key: string): boolean => key === "all" || (" " + filter + " ").includes(" " + key + " ");
