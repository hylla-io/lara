/**
 * Fingers on the walk's surface, as on the notebook's page: one finger pans, two pinch to zoom and
 * twist to turn in one gesture (notebook-turn.ts), a two-finger tap undoes and a three-finger tap
 * redoes, and two fingers held still undo again and again until one lifts (gestures.ts, the
 * notebook's own rule). A palm (a finger that lands while the Pencil is down or just after, or one
 * as wide as a hand) never moves, undoes or draws (canvas-palm.ts). While the pen is in use one
 * finger alone waits, unless "one finger moves the page while writing" is on (the notebook's
 * device choice); two fingers always move the page. A finger draws only when "Draw with a finger"
 * is on, and then one finger writes and two move the page.
 */
import { PalmGuard, palmSized, touchRole } from "./canvas-palm.ts";
import { createTapRecogniser, type TapResult } from "./gestures.ts";
import { panBy } from "./hand-surface.ts";
import { type Pinch, pinchStep, type Point, settleAngle, type Sheet, type Size, startPinch, type ViewLike } from "./notebook-turn.ts";

export interface SurfaceTouch {
  readonly guard: PalmGuard;
  view(): ViewLike;
  setView(v: ViewLike): void;
  angle(): number;
  /** Turns the sheet, keeping the page under `at` (a stage point) where it is. */
  setAngle(a: number, at?: Point): void;
  sheet(): Sheet;
  stage(): Size;
  clampScale(s: number): number;
  fingersDraw(): boolean;
  oneFingerPans(): boolean;
  penInUseMs(): number;
  /** Undo or redo one step; `quiet` says nothing to a screen reader. True when something changed. */
  undo(quiet?: boolean): boolean;
  redo(quiet?: boolean): boolean;
  /** The small word at the top ("Undone", "Undone 3"); a screen reader hears `announce` instead. */
  toast(words: string): void;
  announce(words: string): void;
  /** Fingers began to move the page: a glide stops. */
  moving(): void;
  /** A gesture that moved the page ended: keep the zoom and the turn. */
  settled(): void;
}

export function attachSurfaceTouch(stage: HTMLElement, o: SurfaceTouch): () => void {
  const taps = createTapRecogniser();
  /** Fingers that are not palms, where each is on the stage. */
  const fingers = new Map<number, Point>();
  /** Of those, the ones that only wait (one finger while the pen is in use). */
  const held = new Set<number>();
  const palms = new Set<number>();
  /** Every touch the tap recogniser was told of, so it hears each one lift. */
  const fed = new Set<number>();
  let pinch: Pinch | null = null;
  let moved = false;
  let tapView: ViewLike | null = null;
  let tapAngle = 0;
  let holdSpent = false;
  let holdSteps = 0;
  let holdAction: "undo" | "redo" = "undo";
  let holdTimer: ReturnType<typeof setTimeout> | undefined;

  const at = (e: PointerEvent): Point => {
    const r = stage.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const pair = (): [Point, Point] | null => {
    const v = [...fingers.values()];
    return v.length === 2 ? [v[0]!, v[1]!] : null;
  };
  const restart = (): void => {
    const p = pair();
    pinch = p ? startPinch(p[0], p[1], o.view(), o.sheet(), o.stage()) : null;
  };

  function scheduleHold(): void {
    if (holdTimer !== undefined) clearTimeout(holdTimer);
    holdTimer = undefined;
    const due = taps.nextDeadline();
    if (due === undefined) return;
    holdTimer = setTimeout(() => {
      holdTimer = undefined;
      const step = taps.tick(performance.now());
      if (step === null || did(step)) scheduleHold();
    }, Math.max(0, due - performance.now()));
  }
  function holdEnded(): void {
    if (taps.holding || holdSteps === 0) return;
    o.announce((holdAction === "undo" ? "Undone " : "Redone ") + holdSteps + ".");
    holdSteps = 0;
  }
  /** A tap or a hold's step: the view goes back to where the fingers found it, then undo or redo. */
  function did(r: TapResult): boolean {
    const act = (quiet: boolean): boolean => (r.action === "undo" ? o.undo(quiet) : o.redo(quiet));
    const word = r.action === "undo" ? "Undone" : "Redone";
    if (r.hold !== undefined && r.hold > 1) {
      if (!holdSpent || !act(true)) return false;
      holdSteps++;
      o.toast(word + " " + holdSteps);
      return true;
    }
    pinch = null;
    if (o.angle() !== tapAngle) o.setAngle(tapAngle);
    if (tapView !== null) o.setView(tapView);
    if (r.hold !== undefined) {
      holdSpent = true;
      holdAction = r.action;
      holdSteps = 0;
      if (!act(true)) return false;
      holdSteps = 1;
      o.toast(word + " 1");
      return true;
    }
    const done = act(false);
    if (done) o.toast(word);
    return done;
  }

  const feed = (e: PointerEvent, kind: "down" | "move" | "up" | "cancel"): TapResult | null => {
    const r = taps.handle({ kind, pointerId: e.pointerId, pointerType: e.pointerType, x: e.clientX, y: e.clientY, time: e.timeStamp });
    scheduleHold();
    return r;
  };

  const down = (e: PointerEvent): void => {
    if (e.pointerType === "pen") {
      o.guard.penSeen(e.timeStamp);
      o.guard.penDown(e.pointerId);
      // Every finger on the glass is a palm now (the page may have told the guard first).
      for (const id of [...fingers.keys()])
        if (o.guard.isPalm(id)) {
          fingers.delete(id);
          held.delete(id);
          palms.add(id);
        }
      pinch = null;
      feed(e, "down");
      return;
    }
    if (e.pointerType !== "touch") return;
    const palm = o.guard.touchDown(e.pointerId, e.timeStamp) || palmSized(e.width, e.height);
    if (palm) {
      palms.add(e.pointerId);
      return;
    }
    if (fingers.size === 0) {
      tapView = o.view();
      tapAngle = o.angle();
      holdSpent = false;
      moved = false;
    }
    feed(e, "down");
    fed.add(e.pointerId);
    if (fingers.size >= 2) {
      // A third finger is a tap's, never a stroke: the pen capture does not see it.
      e.stopImmediatePropagation();
      return;
    }
    const role = touchRole({ penInUse: o.guard.penInUse(e.timeStamp, o.penInUseMs()), oneFingerPans: o.oneFingerPans(), palmSized: false, fingers: fingers.size });
    fingers.set(e.pointerId, at(e));
    if (role === "held") held.add(e.pointerId);
    if (fingers.size === 2) {
      held.clear();
      restart();
    }
  };

  const move = (e: PointerEvent): void => {
    if (e.pointerType === "pen") {
      o.guard.penSeen(e.timeStamp);
      if (e.buttons !== 0) feed(e, "move");
      return;
    }
    if (e.pointerType !== "touch" || palms.has(e.pointerId) || !fingers.has(e.pointerId)) return;
    feed(e, "move");
    const before = fingers.get(e.pointerId)!;
    const now = at(e);
    fingers.set(e.pointerId, now);
    if (holdSpent || taps.holding) return;
    const p = pair();
    if (p && pinch) {
      const step = pinchStep(pinch, p[0], p[1], o.stage(), o.clampScale);
      pinch = step.pinch;
      if (!moved) o.moving();
      moved = true;
      if (step.angle !== o.angle()) o.setAngle(step.angle);
      o.setView(step.view);
      return;
    }
    if (fingers.size !== 1 || held.has(e.pointerId) || o.fingersDraw()) return;
    if (!moved) o.moving();
    moved = true;
    o.setView(panBy(o.view(), now.x - before.x, now.y - before.y, o.angle()));
  };

  const up = (e: PointerEvent, kind: "up" | "cancel"): void => {
    if (e.pointerType === "pen") {
      o.guard.penUp(e.pointerId, e.timeStamp);
      feed(e, kind);
      return;
    }
    if (e.pointerType !== "touch") return;
    o.guard.touchUp(e.pointerId);
    if (palms.delete(e.pointerId)) return;
    const r = fed.delete(e.pointerId) ? feed(e, kind) : null;
    if (!fingers.has(e.pointerId)) {
      if (r) did(r);
      holdEnded();
      return;
    }
    const wasPinch = pinch !== null;
    fingers.delete(e.pointerId);
    held.delete(e.pointerId);
    if (r) did(r);
    holdEnded();
    if (wasPinch) {
      pinch = null;
      const settled = settleAngle(o.angle());
      if (settled !== o.angle()) o.setAngle(settled);
    }
    if (fingers.size === 0 && moved && !holdSpent && r === null) {
      moved = false;
      o.settled();
    }
  };

  const onUp = (e: PointerEvent): void => up(e, "up");
  const onCancel = (e: PointerEvent): void => up(e, "cancel");
  stage.addEventListener("pointerdown", down, true);
  stage.addEventListener("pointermove", move, true);
  stage.addEventListener("pointerup", onUp, true);
  stage.addEventListener("pointercancel", onCancel, true);
  return () => {
    if (holdTimer !== undefined) clearTimeout(holdTimer);
    stage.removeEventListener("pointerdown", down, true);
    stage.removeEventListener("pointermove", move, true);
    stage.removeEventListener("pointerup", onUp, true);
    stage.removeEventListener("pointercancel", onCancel, true);
  };
}
