/**
 * Letters traced from a photo, waiting for the person: each writing is already a trainer sample in
 * the guide box's units (hand-api.ts reads either server's answer into that), and only the ones the
 * person accepts go into the trainer.
 */
import { SYMBOL_ALIASES } from "handstil";
import type { TrainerSample } from "handstil/trainer";
import type { LeftOut, PhotoPlace, TracedWriting } from "./hand-api.ts";

export type Decision = "undecided" | "accepted" | "rejected";

export interface TraceItem {
  readonly id: string;
  readonly char: string;
  /** The trainer's key for the character, or undefined when the trainer does not ask for it. */
  readonly key: string | undefined;
  readonly sample: TrainerSample;
  readonly place?: PhotoPlace;
  readonly decision: Decision;
}

/** The trainer's key for a character: itself, or the symbol name it stands for. */
export function keyForChar(char: string, queue: readonly string[]): string | undefined {
  if (queue.includes(char)) return char;
  const alias = SYMBOL_ALIASES[char];
  return alias !== undefined && queue.includes(alias) ? alias : undefined;
}

/** Every traced writing as an item waiting for a decision. */
export function traceItems(writings: readonly TracedWriting[], queue: readonly string[]): TraceItem[] {
  return writings.map((w, i) => ({
    id: "t" + i,
    char: w.char,
    key: keyForChar(w.char, queue),
    sample: w.sample,
    ...(w.place === undefined ? {} : { place: w.place }),
    decision: "undecided" as const,
  }));
}

/** The items with one decided; a writing the trainer does not ask for cannot be accepted. */
export function decide(items: readonly TraceItem[], id: string, decision: Decision): TraceItem[] {
  return items.map((it) => (it.id === id && !(decision === "accepted" && it.key === undefined) ? { ...it, decision } : it));
}

/** The accepted writings as samples for their trainer keys, in the photo's order. */
export function acceptedSamples(items: readonly TraceItem[]): { key: string; sample: TrainerSample }[] {
  return items.flatMap((it) => (it.decision === "accepted" && it.key !== undefined ? [{ key: it.key, sample: it.sample }] : []));
}

/** An SVG path of a writing's place in the photo's pixels, for the overlay. */
export function overlayPath(place: PhotoPlace, size: { readonly width: number; readonly height: number }): string {
  const f = (v: number): string => String(Math.round(v * 10) / 10);
  return place.paths.map((p) => p.map(([x, y], i) => (i === 0 ? "M" : "L") + f(x * size.width) + " " + f(y * size.height)).join("")).join("");
}

/** "3 accepted, 1 rejected, 2 to decide." */
export function decisionSummary(items: readonly TraceItem[]): string {
  const n = (d: Decision): number => items.filter((i) => i.decision === d).length;
  return n("accepted") + " accepted, " + n("rejected") + " rejected, " + n("undecided") + " to decide.";
}

/** One left-out writing in words: "Writing 4, “g”: its height could not be measured." */
export function leftOutWords(l: LeftOut): string {
  return "Writing " + (l.index + 1) + (l.char === undefined ? "" : ", “" + l.char + "”") + ": " + l.reason;
}

/** What a finished tracing says, once: how many were found and how many were left out. */
export function traceResult(found: number, leftOut: number): string {
  if (found === 0 && leftOut === 0) return "No letters were found on this photo.";
  const parts = [found === 0 ? "No letters could be used." : "Found " + found + (found === 1 ? " letter" : " letters") + ". Accept or reject each one below."];
  if (leftOut > 0) parts.push(leftOut + (leftOut === 1 ? " writing was" : " writings were") + " left out; the reasons are listed.");
  return parts.join(" ");
}

/** The one line said after adding: how many went into the trainer, and why any did not. */
export function addedWords(added: number, note: string): string {
  return "Added " + added + (added === 1 ? " sample" : " samples") + " to the trainer." + (note ? " " + note : "");
}
