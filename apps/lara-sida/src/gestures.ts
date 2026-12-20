/**
 * Multi-finger taps as data, as in Procreate: two fingers = undo, three = redo. Fed plain pointer
 * records, so it is tested without a browser. A tap is void when a finger moves too far, the tap
 * lasts too long, its fingers do not all land within a short spread, a finger lands after one has
 * lifted, the browser cancels a pointer, or the Pencil touched the glass during it or just before
 * (a resting palm must not undo). The page feeds the Pencil's contacts only, never its hover, so
 * a Pencil held above the glass does not void a tap. Repeated taps repeat.
 *
 * A touch and hold repeats, as in Procreate: the same fingers down and still for holdMs undo (or
 * redo) once, then again and again, slowly at first and faster (holdInterval), until a finger
 * lifts. Nothing asks to confirm. A finger that moves past maxMovePx before the hold starts makes
 * it a pan, zoom or turn instead; once the hold has started, the fingers' moves change nothing and
 * the lift that ends it is not a tap. The hold needs a clock: the page asks nextDeadline() and
 * calls tick() then, as the pen core's hold does.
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
  /** The fingers down and still this long, after the last one landed, start a hold. */
  readonly holdMs: number;
  /** The wait before the hold's second step, and the shortest wait it speeds up to. */
  readonly repeatSlowMs: number;
  readonly repeatFastMs: number;
}

export const defaultTapRule: TapRule = {
  maxDurationMs: 350,
  maxMovePx: 14,
  maxSpreadMs: 250,
  penGraceMs: 300,
  actions: { 2: "undo", 3: "redo" },
  holdMs: 500,
  repeatSlowMs: 250,
  repeatFastMs: 80,
};

/** The wait after a hold's step `step` (1 = the first) before the next: slow, then faster, never under the fast limit. */
export function holdInterval(step: number, rule: Pick<TapRule, "repeatSlowMs" | "repeatFastMs"> = defaultTapRule): number {
  const n = Math.max(1, Math.floor(step));
  return Math.max(rule.repeatFastMs, Math.round(rule.repeatSlowMs * 0.8 ** (n - 1)));
}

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
  /** Set for a hold's step: 1 for the first, then 2, 3, … . Absent for a tap. */
  readonly hold?: number;
}

export interface TapRecogniser {
  /** Returns a result on the lift of the last finger of a valid tap, else null. A lift never returns a hold's step. */
  handle(input: TapInput): TapResult | null;
  /** When tick() may next have a hold's step, on the input's clock; undefined when none is due. */
  nextDeadline(): number | undefined;
  /** A hold's step when one is due by `time`, else null. */
  tick(time: number): TapResult | null;
  /** A hold is going on: its fingers are still down after its first step. */
  readonly holding: boolean;
}

interface Session {
  readonly start: number;
  readonly fingers: Map<number, { readonly x: number; readonly y: number }>;
  most: number;
  void: boolean;
  /** A finger has lifted: one landing now starts no part of this tap. */
  lifting: boolean;
  /** When the last finger landed. */
  lastDown: number;
  /** Steps a hold has made (0: no hold), and when the next is due. */
  held: number;
  nextAt: number;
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
        session = { start: input.time, fingers: new Map(), most: 0, void: nearPen, lifting: false, lastDown: input.time, held: 0, nextAt: 0 };
      } else if (session.lifting || session.held > 0 || input.time - session.start > r.maxSpreadMs) session.void = true;
      session.lastDown = input.time;
      session.fingers.set(input.pointerId, { x: input.x, y: input.y });
      session.most = Math.max(session.most, session.fingers.size);
      return null;
    }
    if (!session) return null;
    const from = session.fingers.get(input.pointerId);
    if (!from) return null;
    // Once a hold has started, a finger's drift changes nothing: only a lift ends it.
    if (input.kind === "cancel" || (session.held === 0 && Math.hypot(input.x - from.x, input.y - from.y) > r.maxMovePx)) {
      session.void = true;
    }
    if (input.kind === "move") return null;
    session.fingers.delete(input.pointerId);
    session.lifting = true;
    if (session.fingers.size > 0) return null;
    const done = session;
    session = null;
    if (done.void || done.held > 0 || input.time - done.start > r.maxDurationMs) return null;
    const action = r.actions[done.most];
    return action ? { fingers: done.most, action } : null;
  };

  const nextDeadline = (): number | undefined => {
    const s = session;
    if (s === null || s.void || s.lifting || r.actions[s.fingers.size] === undefined) return undefined;
    return s.held > 0 ? s.nextAt : s.lastDown + r.holdMs;
  };

  const tick = (time: number): TapResult | null => {
    const due = nextDeadline();
    const s = session;
    if (due === undefined || s === null || time < due) return null;
    const action = r.actions[s.fingers.size]!;
    s.held += 1;
    s.nextAt = due + holdInterval(s.held, r);
    // A clock that woke very late makes one step, not a burst.
    if (s.nextAt < time) s.nextAt = time + r.repeatFastMs;
    return { fingers: s.fingers.size, action, hold: s.held };
  };

  return {
    handle,
    nextDeadline,
    tick,
    get holding() {
      return session !== null && session.held > 0 && !session.void && !session.lifting;
    },
  };
}
