/**
 * "In my hand" for a text section on the canvas, as data: the two sliders' choices kept per
 * region on this device, the text a hand writes (math in its plain reading, highlight marks out),
 * and which spelling it is written in. "As written" is the reader's first reading, kept on this
 * device when the person first corrects it; "corrected" is the text as it stands now.
 */
import { handText } from "./hand.ts";
import { textRuns } from "./canvas-text.ts";

export type Spelling = "as-written" | "corrected";

export interface HandChoice {
  /** 0 is as loose as the person's own samples, 1 their ideal letters. */
  readonly clean: number;
  readonly spelling: Spelling;
}

export const DEFAULT_HAND_CHOICE: HandChoice = { clean: 0.5, spelling: "corrected" };
export const HAND_CHOICE_KEY = "lara-canvas-hand";
export const AS_READ_KEY = "lara-canvas-as-read";
const MAX_KEPT = 500;
const MAX_TEXT = 20_000;

const record = (text: string | null): Record<string, unknown> => {
  if (text === null) return {};
  try {
    const v: unknown = JSON.parse(text);
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

export function parseHandChoices(text: string | null): Record<string, HandChoice> {
  const out: Record<string, HandChoice> = {};
  for (const [id, v] of Object.entries(record(text))) {
    if (typeof v !== "object" || v === null) continue;
    const { clean, spelling } = v as { clean?: unknown; spelling?: unknown };
    if (typeof clean !== "number" || !(clean >= 0 && clean <= 1)) continue;
    if (spelling !== "as-written" && spelling !== "corrected") continue;
    out[id] = { clean, spelling };
  }
  return out;
}

export function parseAsRead(text: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [id, v] of Object.entries(record(text))) if (typeof v === "string" && v.length <= MAX_TEXT) out[id] = v;
  return out;
}

/** Keeps the reader's first text of a region; later corrections do not replace it. The oldest go past the cap. */
export function rememberAsRead(kept: Readonly<Record<string, string>>, id: string, text: string): Record<string, string> {
  if (id in kept || text.length > MAX_TEXT) return { ...kept };
  const entries = [...Object.entries(kept), [id, text] as const];
  return Object.fromEntries(entries.slice(Math.max(0, entries.length - MAX_KEPT)));
}

/** A new reading by the reader starts again from its own words. */
export function forgetAsRead(kept: Readonly<Record<string, string>>, id: string): Record<string, string> {
  const { [id]: _gone, ...rest } = kept;
  return rest;
}

/** The spelling slider is offered only where there is a correction to choose between. */
export const spellingOffered = (current: string, asRead: string | undefined): boolean => asRead !== undefined && asRead !== current;

/** The text to write: as first read, or as it stands; as it stands when nothing else was kept. */
export function handSource(current: string, asRead: string | undefined, spelling: Spelling): string {
  return spelling === "as-written" && asRead !== undefined ? asRead : current;
}

/** What a hand writes: math between $ signs in its plain reading, highlight marks taken out. */
export function writableText(text: string): string {
  return textRuns(text)
    .map((r) => (r.math ? handText({ latex: r.text }) : r.text))
    .join("");
}

/**
 * How clean the hand writes: 0 is the hand as fitted to the samples, 1 the ideal letters with no
 * jitter, and between the two the jitter shrinks evenly.
 */
export function cleanSettings(settings: { readonly jitterScale: number }, clean: number): { readonly jitterScale: number } {
  const c = Number.isFinite(clean) ? Math.max(0, Math.min(1, clean)) : 0;
  return { jitterScale: Math.max(0, settings.jitterScale * (1 - c)) };
}

export function cleanWords(clean: number): string {
  const c = Math.max(0, Math.min(1, Number.isFinite(clean) ? clean : 0));
  if (c === 0) return "As loose as your samples";
  if (c === 1) return "Your ideal letters";
  return Math.round(c * 100) + "% of the way to your ideal letters";
}

export const spellingWords = (s: Spelling): string => (s === "as-written" ? "As written" : "Corrected");
