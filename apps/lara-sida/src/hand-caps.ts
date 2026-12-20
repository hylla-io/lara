/**
 * "I write in all caps": a person who writes every letter as a capital, a small letter being a
 * smaller capital. The choice is part of how the person writes (writing-settings.ts: one setting
 * for every device, with "Only on this device"); "hand.allCaps" here is its older copy on this
 * device, still read when nothing newer is kept. Reading such writing maps both sizes back to ordinary
 * text: a large capital reads as a capital, a small one as a small letter. Writing back "in my
 * hand" goes the other way (handstil's withScript): a capital is drawn large, a small letter as the
 * same shape smaller, unless the person trained a true small letter.
 *
 * The folding is applied where a reading becomes text: on the Mac (lara-server's converter, when
 * the convert asks with allCaps) and on the device (device-convert.ts's foldText).
 */
export { foldCaps, foldCapsFromInk, guessGuides, type ReadLetter } from "handstil";

export const ALL_CAPS_KEY = "hand.allCaps";

/** The little a page needs of localStorage. */
export interface PrefStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function readAllCaps(store: Pick<PrefStore, "getItem"> | null | undefined): boolean {
  try {
    return store?.getItem(ALL_CAPS_KEY) === "true";
  } catch {
    return false;
  }
}

export function writeAllCaps(store: PrefStore | null | undefined, on: boolean): void {
  try {
    store?.setItem(ALL_CAPS_KEY, on ? "true" : "false");
  } catch {
    // A device with no room keeps the choice in the hand's record only.
  }
}
