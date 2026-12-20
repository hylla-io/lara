/**
 * "My hand" as places reached from one calm start, by the address's hash, so Back goes up again:
 * the start (#start), the guided walk (#walk, full screen), the hand fitted so far (#hand, and one
 * letter of it at #hand/<key>), "Try it" (#try) and the pen (#pen). Pure: the page draws what
 * these return.
 */
import { charOfKey } from "./hand-walk.ts";
import type { TrailStep } from "./shell.ts";

export const HAND_PLACES = ["walk", "hand", "try", "pen"] as const;
export type HandPlace = "start" | (typeof HAND_PLACES)[number];

export interface HandRoute {
  readonly place: HandPlace;
  /** On #hand/<key>, the letter open. */
  readonly key: string | null;
}

export const START_HASH = "#start";

export const PLACE_LABEL: Readonly<Record<Exclude<HandPlace, "start">, string>> = {
  walk: "Train",
  hand: "Letters",
  try: "Try it",
  pen: "Pen and tip",
};

export function routeOf(hash: string): HandRoute {
  const h = hash.replace(/^#/, "");
  const [head, ...rest] = h.split("/");
  if (head === "hand" && rest.length > 0) {
    let key = "";
    try {
      key = decodeURIComponent(rest.join("/"));
    } catch {
      key = "";
    }
    return { place: "hand", key: key !== "" && key.length <= 32 ? key : null };
  }
  return (HAND_PLACES as readonly string[]).includes(head ?? "") ? { place: head as HandPlace, key: null } : { place: "start", key: null };
}

export const glyphHash = (key: string): string => "#hand/" + encodeURIComponent(key);

/** The trail: "My hand" alone at the start; then the place, then the letter. */
export function handTrail(route: HandRoute): readonly TrailStep[] {
  if (route.place === "start") return [{ label: "My hand" }];
  if (route.place === "hand" && route.key !== null) return [{ label: "My hand", href: START_HASH }, { label: PLACE_LABEL.hand, href: "#hand" }, { label: keyLabel(route.key) }];
  return [{ label: "My hand", href: START_HASH }, { label: PLACE_LABEL[route.place] }];
}

export function handTitle(route: HandRoute): string {
  if (route.place === "start") return "My hand · Lära";
  if (route.place === "hand" && route.key !== null) return keyLabel(route.key) + " · My hand · Lära";
  return PLACE_LABEL[route.place] + " · My hand · Lära";
}

/** A letter's name as the person reads it: "a", "∫ in maths". */
export function keyLabel(key: string): string {
  const c = charOfKey(key);
  return c.role === "math" ? c.char + " in maths" : c.char;
}

/** The start's primary action and its one line. */
export function startOffer(o: { readonly done: number; readonly total: number; readonly letters: number }): { readonly button: string; readonly gist: string } {
  const gist = o.letters === 0 ? "Nothing written yet" : o.letters + (o.letters === 1 ? " shape" : " shapes") + " from your writing";
  if (o.done === 0) return { button: "Start training", gist };
  if (o.done >= o.total) return { button: "Train some more", gist };
  return { button: "Continue training", gist: gist + " · " + o.done + " of " + o.total + " done" };
}

const shapes = (n: number): string => n + (n === 1 ? " shape" : " shapes");

/** Start over's one question, asked before the whole hand is cleared (its Undo stands for a while after). */
export const restartQuestion = (n: number): string => "Clear all " + shapes(n) + " you trained?";

/** The note after the whole hand was cleared, beside its Undo. */
export const clearedWords = (n: number): string => "Cleared " + shapes(n) + ".";

/** How long the Undo after clearing the whole hand stands, as in the Library. */
export const CLEAR_UNDO_MS = 8000;

/** The words for the walk's progress, for a screen reader: "3 of 34". */
export const progressWords = (done: number, total: number): string => Math.min(done + 1, total) + " of " + total;

/** Who fitted a shape from the person's writing, wherever a fitted shape is credited: plain Lära. */
export const FITTED_BY = "Lära";

/**
 * The lede of Letters, where the fitted shapes are first shown: the one place handstil is named (as "Lära (handstil)");
 * every other screen, a letter's own page too, says plain Lära.
 */
export const LETTERS_LEDE = "The shapes Lära (handstil) fitted from your writing. Open one to change it.";

/**
 * The words under one letter's figure. With one writing the fitted shape is that writing, so the
 * dark line covers the grey one: the words say so, and never promise a grey line that cannot show.
 */
export function figureKeyWords(writings: number): string {
  if (writings <= 0) return "Dark line: the fitted shape.";
  if (writings === 1) return "Dark line: your one writing, as fitted.";
  return "Thin grey lines: your " + writings + " writings. Dark line: the fitted shape.";
}
