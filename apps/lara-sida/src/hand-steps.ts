/**
 * "My hand" as three steps reached from one calm start: train a letter, see variations, tune in
 * words. The step lives in the address's hash (#train, #variations, #tune; anything else is the
 * start), so the browser's Back goes up again. Pure: the page draws what these return.
 */
import { charFor, queueItem, type TrainerState } from "handstil/trainer";
import type { TrailStep } from "./shell.ts";

export const HAND_STEPS = ["train", "variations", "tune"] as const;
export type HandStep = "start" | (typeof HAND_STEPS)[number];

/** The start's own address: a hash, so going up never reloads the page. */
export const START_HASH = "#start";

export const STEP_LABEL: Readonly<Record<Exclude<HandStep, "start">, string>> = {
  train: "Train",
  variations: "Variations",
  tune: "Tune in words",
};

export function stepOf(hash: string): HandStep {
  const h = hash.replace(/^#/, "");
  return (HAND_STEPS as readonly string[]).includes(h) ? (h as HandStep) : "start";
}

/** The trail: the place alone at the start; "My hand", linking back to the start, then the step. */
export function handTrail(step: HandStep): readonly TrailStep[] {
  if (step === "start") return [{ label: "My hand" }];
  return [{ label: "My hand", href: START_HASH }, { label: STEP_LABEL[step] }];
}

/** The Train step's heading: the letter to write now, and how many times. */
export function trainHeading(key: string): string {
  if (key === "") return "Write a letter";
  const c = charFor(key);
  const what = /^[a-zA-Z]$/.test(key) ? "the letter " + c : /^[0-9]$/.test(key) ? "the digit " + c : c;
  return "Write " + what + ", " + WORD[BOXES] + " times";
}

// ---- the sets he trains, one at a time --------------------------------------------------------

/** How many boxes a letter is written in. */
export const BOXES = 5;
const WORD: Readonly<Record<number, string>> = { 1: "one", 2: "two", 3: "three", 4: "four", 5: "five" };

export type HandSet = "lower" | "upper" | "digit" | "symbol";
/** Small letters first, then capitals, digits and symbols (signs and Greek letters together). */
export const HAND_SETS: readonly { readonly id: HandSet; readonly name: string; readonly short: string; readonly noun: string }[] = [
  { id: "lower", name: "Small letters", short: "a–z", noun: "letters" },
  { id: "upper", name: "Capitals", short: "A–Z", noun: "capitals" },
  { id: "digit", name: "Digits", short: "0–9", noun: "digits" },
  { id: "symbol", name: "Symbols", short: "+ ∫ α", noun: "symbols" },
];

export function setOf(key: string): HandSet {
  const g = queueItem(key).group;
  return g === "sign" || g === "greek" ? "symbol" : g;
}

export const setName = (set: HandSet): string => HAND_SETS.find((s) => s.id === set)!.name;

type Progress = Pick<TrainerState, "queue" | "index" | "entries">;
/** A letter is trained once it is accepted, or as soon as its boxes are full: the count never waits for "Next". */
export const isTrained = (state: Progress, key: string): boolean => {
  const e = state.entries[key];
  return e !== undefined && (e.status === "accepted" || e.samples.length >= BOXES);
};
const trained = isTrained;

/** The keys of one set, in the queue's order. */
export const setKeys = (state: Progress, set: HandSet): readonly string[] => state.queue.filter((k) => setOf(k) === set);

/** The set to work on: the first, in order, with a letter not yet trained; the last when all are. */
export function setNow(state: Progress): HandSet {
  return HAND_SETS.find((s) => setKeys(state, s.id).some((k) => !trained(state, k)))?.id ?? "lower";
}

/** The next letter to train: the first untrained one of the set to work on, or "" when every letter is trained. */
export function nextToTrain(state: Progress): string {
  for (const s of HAND_SETS) {
    const k = setKeys(state, s.id).find((key) => !trained(state, key));
    if (k !== undefined) return k;
  }
  return "";
}

export interface StartOffer {
  /** One line: how far the set is. */
  readonly words: string;
  /** The one button. */
  readonly button: string;
  /** The letter the button opens, or "" when everything is trained. */
  readonly key: string;
}

/** The start's line and its one button: "Train your hand: 0 of 26 letters" and "Start with a". */
export function startOffer(state: Progress): StartOffer {
  const key = nextToTrain(state);
  if (key === "") return { words: "Every letter, digit and symbol is trained", button: "See your letters", key: state.queue[state.index] ?? "" };
  const set = setOf(key);
  const keys = setKeys(state, set);
  const done = keys.filter((k) => trained(state, k)).length;
  const info = HAND_SETS.find((s) => s.id === set)!;
  const words = (set === "lower" ? "Train your hand: " : info.name + ": ") + done + " of " + keys.length + " " + info.noun;
  const started = done > 0 || (state.entries[key]?.samples.length ?? 0) > 0;
  return { words, button: (started ? "Go on with " : "Start with ") + charFor(key), key };
}

/** The Train step's eyebrow: where the letter is in its set. */
export function trainEyebrow(state: Progress, key: string): string {
  const set = setOf(key);
  const keys = setKeys(state, set);
  return setName(set) + " · " + (keys.indexOf(key) + 1) + " of " + keys.length;
}

export type BoxKind = "filled" | "now" | "empty";

/** The boxes of one letter: its samples, then the box to write in, then the empty ones; at least five. */
export function boxesOf(samples: number): readonly BoxKind[] {
  const n = Math.max(BOXES, samples);
  return Array.from({ length: n }, (_, i): BoxKind => (i < samples ? "filled" : i === samples ? "now" : "empty"));
}

export interface TrainAction {
  /** The primary button's words. */
  readonly label: string;
  /** "keep": the writing in the box is kept; "next": the letter is trained and the next one opens; "done": back to the start. */
  readonly kind: "keep" | "next" | "done";
  /** The letter "next" opens. */
  readonly next: string;
}

/** The one primary action of the Train step. */
export function trainAction(state: Progress, key: string): TrainAction {
  const n = state.entries[key]?.samples.length ?? 0;
  if (n < BOXES) return { label: "Keep box " + (n + 1), kind: "keep", next: "" };
  const keys = setKeys(state, setOf(key));
  const after = keys.slice(keys.indexOf(key) + 1).find((k) => !trained(state, k)) ?? keys.find((k) => k !== key && !trained(state, k));
  if (after === undefined) return { label: "Done with " + setName(setOf(key)).toLowerCase(), kind: "done", next: "" };
  return { label: "Next: " + charFor(after), kind: "next", next: after };
}

// ---- Variations -----------------------------------------------------------------------------------

/** How many fresh writings the Variations step draws. */
export const VARIATIONS_SHOWN = 6;

export interface VariationsNote {
  /** True when the letter has a shape learned from his writing, so its variations are his. */
  readonly learned: boolean;
  /** One line when it has not: what is missing. */
  readonly words: string;
  /** The button that goes to write it. */
  readonly button: string;
}

/** Whether Variations can draw the letter from his writing, and if not, one line and one button saying why. */
export function variationsNote(state: Progress, key: string, fitAfter: number): VariationsNote {
  const e = state.entries[key];
  if (e?.status === "accepted" || e?.fitted !== undefined) return { learned: true, words: "", button: "" };
  const c = charFor(key);
  const n = e?.samples.length ?? 0;
  if (n === 0) return { learned: false, words: "You have not written " + c + " yet, so Lära has nothing of yours to vary.", button: "Write " + c };
  return { learned: false, words: "You have written " + c + " " + timesWord(n) + ". Lära needs " + fitAfter + " writings to learn its shape.", button: "Write it a few more times" };
}

const round2 = (v: number): string => String(Math.round(v * 100) / 100 + 0);

/** A variation multiplier as shown beside its slider ("×1.5") and as its spoken value. */
export function varyText(value: number): { readonly shown: string; readonly spoken: string } {
  return { shown: "×" + round2(value), spoken: value === 1 ? "as much as your hand" : round2(value) + " times your hand" };
}

/** A count in words: "1 time" never says "1 times". */
export const timesWord = (n: number): string => (n === 1 ? "once" : n === 2 ? "twice" : n + " times");

/** The page title for a step. */
export const handTitle = (step: HandStep): string => (step === "start" ? "My hand · Lära" : STEP_LABEL[step] + " · My hand · Lära");
