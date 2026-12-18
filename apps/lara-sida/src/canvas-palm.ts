/**
 * Palms, as plain data. A hand writing with the Pencil rests on the glass: any finger that is
 * down when the Pencil lands, lands while it is down, or lands within a short time after it lifts
 * is a palm. A palm is ignored until it lifts: it never pans, never draws and never undoes. And
 * once a pen has been seen on this page, a two-finger tap does not undo at all: undo stays on the
 * menu, the keyboard and the Pencil's double tap.
 */

/** How long after the Pencil lifts a landing finger is still the writing hand. */
export const PALM_AFTER_MS = 500;

/** How long after the last pen reading the pen counts as in use: one finger then does not move the page. */
export const PEN_IN_USE_MS = 8000;

/**
 * A contact this wide or tall, in CSS pixels, is the side of a hand, not a fingertip: a fingertip
 * reads about 10 to 25 pixels across where the browser gives a size at all (it gives 1 where it
 * gives none), a resting palm far more.
 */
export const PALM_CONTACT_PX = 45;

/** Whether a touch's contact is the size of a palm; false where the browser gives no size. */
export function palmSized(width: number | undefined, height: number | undefined): boolean {
  const w = typeof width === "number" && Number.isFinite(width) ? width : 0;
  const h = typeof height === "number" && Number.isFinite(height) ? height : 0;
  return Math.max(w, h) >= PALM_CONTACT_PX;
}

/**
 * What a finger that would move the page does. A palm-sized contact is a palm. While the pen is in
 * use (seen in the last PEN_IN_USE_MS), one finger alone only waits ("held"): a hand resting long
 * after a lift must not throw the page; a second finger joins it and the two pan and pinch. The
 * setting "one finger moves the page while writing" (off by default) gives one finger back the pan.
 */
export function touchRole(o: {
  readonly penInUse: boolean;
  readonly oneFingerPans: boolean;
  readonly palmSized: boolean;
  /** Fingers already on the glass that are not palms, held ones included. */
  readonly fingers: number;
}): "palm" | "held" | "pan" {
  if (o.palmSized) return "palm";
  if (o.penInUse && !o.oneFingerPans && o.fingers === 0) return "held";
  return "pan";
}

export class PalmGuard {
  readonly #after: number;
  readonly #pens = new Set<number>();
  readonly #touches = new Set<number>();
  readonly #palms = new Set<number>();
  #penUpAt = -Infinity;
  #penSeenAt = -Infinity;
  #penThisSession = false;

  constructor(afterMs = PALM_AFTER_MS) {
    this.#after = afterMs;
  }

  /** The Pencil touched down: every finger on the glass becomes a palm. Gives their ids. */
  penDown(id: number): number[] {
    this.#pens.add(id);
    this.#penThisSession = true;
    const turned = [...this.#touches].filter((t) => !this.#palms.has(t));
    for (const t of turned) this.#palms.add(t);
    return turned;
  }

  penUp(id: number, time: number): void {
    if (this.#pens.delete(id)) this.#penUpAt = time;
  }

  /** A pen reading of any kind (hover too) shows a pen is in use; `time` on the events' clock. */
  penSeen(time?: number): void {
    this.#penThisSession = true;
    if (time !== undefined && time > this.#penSeenAt) this.#penSeenAt = time;
  }

  /** Whether the pen is down, or was seen within `ms` of `now`. */
  penInUse(now: number, ms = PEN_IN_USE_MS): boolean {
    return this.#pens.size > 0 || now - this.#penSeenAt < ms;
  }

  /** A finger landed: is it a palm? */
  touchDown(id: number, time: number): boolean {
    this.#touches.add(id);
    const palm = this.#pens.size > 0 || time - this.#penUpAt < this.#after;
    if (palm) this.#palms.add(id);
    return palm;
  }

  touchUp(id: number): void {
    this.#touches.delete(id);
    this.#palms.delete(id);
  }

  isPalm(id: number): boolean {
    return this.#palms.has(id);
  }

  get penDownNow(): boolean {
    return this.#pens.size > 0;
  }

  /** Two- and three-finger taps undo and redo only on a page where no pen has been seen. */
  get tapsUndo(): boolean {
    return !this.#penThisSession;
  }
}
