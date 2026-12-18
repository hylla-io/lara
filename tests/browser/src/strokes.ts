/**
 * Pen strokes as plain data, and the in-page function that plays one as Pointer Events on an
 * element. No CDP: the events are built with the PointerEvent constructor inside the page.
 */

export interface PenPoint {
  readonly x: number;
  readonly y: number;
  readonly pressure: number;
}

/** A straight stroke from one point to another in n steps, pressure rising then falling. */
export function penLine(from: readonly [number, number], to: readonly [number, number], n = 12): PenPoint[] {
  const out: PenPoint[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    out.push({ x: from[0] + (to[0] - from[0]) * t, y: from[1] + (to[1] - from[1]) * t, pressure: 0.25 + 0.5 * Math.sin(Math.PI * t) });
  }
  return out;
}

/** A closed loop through the corners of a rectangle, for the lasso. */
export function penLoop(x: number, y: number, w: number, h: number): PenPoint[] {
  const corners: [number, number][] = [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]];
  return corners.slice(1).flatMap((to, i) => penLine(corners[i]!, to, 6).slice(i === 0 ? 0 : 1));
}

/** A letter "l" about one ruled line tall, drawn top to bottom with a small lean. */
export function penLetter(x: number, y: number): PenPoint[] {
  return penLine([x, y], [x + 6, y + 30], 15);
}

export interface TimedPlayArgs extends PlayArgs {
  /** Milliseconds between points while drawing. */
  readonly stepMs: number;
  /** Milliseconds the pen stays down and still at the last point before it lifts. */
  readonly holdMs: number;
}

/**
 * Runs in the page: like playStroke, but on the page's clock, so a pause and a hold are real.
 * While holding, the pen sends a move at the same point every 50 ms, as a Pencil resting on the glass does.
 */
export async function playTimedStroke(args: TimedPlayArgs): Promise<void> {
  const target = document.querySelector(args.selector);
  if (!target) throw new Error("no " + args.selector);
  const origin = target.getBoundingClientRect();
  const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
  const fire = (type: string, p: PenPoint, buttons: number): void => {
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true, cancelable: true, composed: true, pointerId: args.pointerId, pointerType: args.pointerType, isPrimary: true,
        button: type === "pointermove" ? -1 : 0, buttons, pressure: buttons === 0 ? 0 : p.pressure, width: 1, height: 1,
        clientX: origin.left + p.x, clientY: origin.top + p.y,
      }),
    );
  };
  const [first, ...rest] = args.points;
  if (!first) return;
  fire("pointerdown", first, 1);
  for (const p of rest) {
    if (args.stepMs > 0) await wait(args.stepMs);
    fire("pointermove", p, 1);
  }
  const last = rest[rest.length - 1] ?? first;
  for (let t = 0; t < args.holdMs; t += 50) {
    await wait(50);
    fire("pointermove", last, 1);
  }
  fire("pointerup", last, 0);
}

export interface PlayArgs {
  readonly selector: string;
  readonly points: readonly PenPoint[];
  readonly pointerType: "pen" | "touch";
  readonly pointerId: number;
  /** How the stroke ends: a lift (the default), or the browser cancelling the pointer mid-stroke. */
  readonly end?: "pointerup" | "pointercancel";
}

/** Runs in the page: down, moves, up, in element coordinates. Kept free of outside names. */
export function playStroke(args: PlayArgs): void {
  const target = document.querySelector(args.selector);
  if (!target) throw new Error("no " + args.selector);
  const origin = target.getBoundingClientRect();
  const fire = (type: string, p: PenPoint, buttons: number): void => {
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        composed: true,
        pointerId: args.pointerId,
        pointerType: args.pointerType,
        isPrimary: true,
        button: type === "pointermove" ? -1 : 0,
        buttons,
        pressure: buttons === 0 ? 0 : p.pressure,
        tiltX: args.pointerType === "pen" ? 20 : 0,
        tiltY: args.pointerType === "pen" ? -10 : 0,
        width: 1,
        height: 1,
        clientX: origin.left + p.x,
        clientY: origin.top + p.y,
      }),
    );
  };
  const [first, ...rest] = args.points;
  if (!first) return;
  fire("pointerdown", first, 1);
  for (const p of rest) fire("pointermove", p, 1);
  fire(args.end ?? "pointerup", rest[rest.length - 1] ?? first, 0);
}

export interface ManyArgs {
  readonly selector: string;
  readonly strokes: readonly (readonly PenPoint[])[];
  readonly firstPointerId: number;
}

/** Runs in the page: many pen strokes one after another with no pause, each its own pointer. Kept free of outside names. */
export function playMany(args: ManyArgs): void {
  const target = document.querySelector(args.selector);
  if (!target) throw new Error("no " + args.selector);
  const origin = target.getBoundingClientRect();
  args.strokes.forEach((points, k) => {
    const fire = (type: string, p: PenPoint, buttons: number): void => {
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true, cancelable: true, composed: true, pointerId: args.firstPointerId + k, pointerType: "pen", isPrimary: true,
          button: type === "pointermove" ? -1 : 0, buttons, pressure: buttons === 0 ? 0 : p.pressure, width: 1, height: 1,
          clientX: origin.left + p.x, clientY: origin.top + p.y,
        }),
      );
    };
    const [first, ...rest] = points;
    if (!first) return;
    fire("pointerdown", first, 1);
    for (const p of rest) fire("pointermove", p, 1);
    fire("pointerup", rest[rest.length - 1] ?? first, 0);
  });
}
