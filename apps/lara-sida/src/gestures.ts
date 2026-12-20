/**
 * Multi-finger taps as data, as in Procreate: two fingers = undo, three = redo. Fed plain pointer
 * records, so it is tested without a browser. A tap is void when a finger moves too far, the tap
 * lasts too long, its fingers do not all land within a short spread, a finger lands after one has
 * lifted, the browser cancels a pointer, or the Pencil touched the glass during it or just before
 * (a resting palm must not undo). The page feeds the Pencil's contacts only, never its hover, so
 * a Pencil held above the glass does not void a tap. Repeated taps repeat.
 */

export type TapAction = "undo" | "redo";

export interface TapRule {
  readonly maxDurationMs: number;
  readonly maxMovePx: number;
  /** Every finger of a tap lands within this of the first. */
  readonly maxSpreadMs: number;
  /** A tap that starts this soon after any pen reading is ignored. */
  readonly penGraceMs: number;
  /** Finger count to action; counts not listed do nothing. */
  readonly actions: Readonly<Partial<Record<number, TapAction>>>;
}

export const defaultTapRule: TapRule = {
  maxDurationMs: 350,
  maxMovePx: 14,
  maxSpreadMs: 250,
  penGraceMs: 300,
  actions: { 2: "undo", 3: "redo" },
};

export interface TapInput {
  readonly kind: "down" | "move" | "up" | "cancel";
  readonly pointerId: number;
  readonly pointerType: string;
  readonly x: number;
  readonly y: number;
  /** Milliseconds on any clock that only moves forward. */
  readonly time: number;
}

export interface TapResult {
  readonly fingers: number;
  readonly action: TapAction;
}

export interface TapRecogniser {
  /** Returns a result on the lift of the last finger of a valid tap, else null. */
  handle(input: TapInput): TapResult | null;
}

interface Session {
  readonly start: number;
  readonly fingers: Map<number, { readonly x: number; readonly y: number }>;
  most: number;
  void: boolean;
  /** A finger has lifted: one landing now starts no part of this tap. */
  lifting: boolean;
}

export function createTapRecogniser(rule: Partial<TapRule> = {}): TapRecogniser {
  const r: TapRule = { ...defaultTapRule, ...rule };
  let session: Session | null = null;
  let lastPenAt: number | null = null;

  const handle = (input: TapInput): TapResult | null => {
    if (input.pointerType !== "touch") {
      if (input.pointerType === "pen") lastPenAt = input.time;
      if (session) session.void = true;
      return null;
    }
    if (input.kind === "down") {
      if (!session) {
        const nearPen = lastPenAt !== null && input.time - lastPenAt <= r.penGraceMs;
        session = { start: input.time, fingers: new Map(), most: 0, void: nearPen, lifting: false };
      } else if (session.lifting || input.time - session.start > r.maxSpreadMs) session.void = true;
      session.fingers.set(input.pointerId, { x: input.x, y: input.y });
      session.most = Math.max(session.most, session.fingers.size);
      return null;
    }
    if (!session) return null;
    const from = session.fingers.get(input.pointerId);
    if (!from) return null;
    if (input.kind === "cancel" || Math.hypot(input.x - from.x, input.y - from.y) > r.maxMovePx) {
      session.void = true;
    }
    if (input.kind === "move") return null;
    session.fingers.delete(input.pointerId);
    session.lifting = true;
    if (session.fingers.size > 0) return null;
    const done = session;
    session = null;
    if (done.void || input.time - done.start > r.maxDurationMs) return null;
    const action = r.actions[done.most];
    return action ? { fingers: done.most, action } : null;
  };
  return { handle };
}
