/**
 * Writing in the hand's walk, for the tutorial "Train your hand": the word the walk asks for, written in Lära's
 * built-in hand (handstil) on the walk's own lines, as pen strokes in the stage's points. The page draws the lines
 * and may turn the sheet; the strokes follow both, as a person's Pencil would.
 */
import { BUILTIN_HAND, write } from "../packages/handstil/src/index.ts";
import type { PenPoint } from "./handwriting.ts";
import type { Page } from "./pw.ts";

interface Geometry {
  readonly baseline: number;
  readonly xHeight: number;
  readonly size: number;
  readonly m: readonly [number, number, number, number, number, number];
  readonly text: string;
}

/** Runs in the page: the walk's lines in the sheet's units, how the sheet shows on the stage, and the prompt. */
function walkGeometry(): Geometry {
  const stage = document.querySelector(".walk-stage")!.getBoundingClientRect();
  const guides = document.querySelector("#walk .walk-guides") as SVGSVGElement;
  const base = Number(document.querySelector("#walk .walk-base")?.getAttribute("y1"));
  const x = Number(document.querySelector("#walk .walk-x")?.getAttribute("y1"));
  const vb = (guides.getAttribute("viewBox") ?? "0 0 0 0").split(" ").map(Number);
  const c = guides.getScreenCTM()!;
  return { baseline: base, xHeight: base - x, size: vb[2] ?? 0, m: [c.a, c.b, c.c, c.d, c.e - stage.left, c.f - stage.top], text: document.querySelector("#walk-text")?.textContent ?? "" };
}

/** The word the walk asks for now, written centred on its lines, as strokes on the stage. */
export async function promptStrokes(page: Page): Promise<PenPoint[][]> {
  const g = await page.evaluate(walkGeometry);
  if (g.text.trim() === "" || !(g.xHeight > 0)) throw new Error("the walk shows no word to write");
  const size = g.xHeight / BUILTIN_HAND.metrics.xHeight;
  const settings = { jitterScale: 0.4 };
  const probe = write(g.text, BUILTIN_HAND, { seed: 9, x: 0, y: g.baseline, size, settings });
  const right = Math.max(...probe.strokes.flatMap((s) => s.samples.map((q) => q.x)));
  const w = write(g.text, BUILTIN_HAND, { seed: 9, x: g.size / 2 - right / 2, y: g.baseline, size, settings });
  const [a, b, c, d, e, f] = g.m;
  return w.strokes
    .map((s) => s.samples.map((q) => ({ x: a * q.x + c * q.y + e, y: b * q.x + d * q.y + f, pressure: Math.max(0.15, Math.min(0.9, q.pressure)) })))
    .filter((s) => s.length > 0);
}

/** The word the walk asks for now. */
export const promptText = async (page: Page): Promise<string> => (await page.textContent("#walk-text")) ?? "";

/**
 * Runs in the page: the Pencil starts a short line on the stage; while it is down a palm lands on Next and lifts
 * (with the click a finger makes); then the Pencil goes on and lifts. Nothing but the line should come of it.
 */
export function palmOnNext(a: { penId: number; palmId: number }): void {
  const stage = document.querySelector(".walk-stage")!;
  const next = document.querySelector(".walk-next")!;
  const s = stage.getBoundingClientRect();
  const n = next.getBoundingClientRect();
  const pen = (type: string, x: number, y: number, buttons: number) =>
    stage.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: a.penId, pointerType: "pen", isPrimary: true, button: type === "pointermove" ? -1 : 0, buttons, pressure: buttons ? 0.5 : 0, width: 1, height: 1, clientX: s.left + x, clientY: s.top + y }));
  const palm = (type: string) =>
    next.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: a.palmId, pointerType: "touch", isPrimary: false, button: 0, buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : 0.5, width: 30, height: 30, clientX: n.left + n.width / 2, clientY: n.top + n.height / 2 }));
  const x0 = s.width * 0.42;
  const y0 = s.height * 0.62;
  pen("pointerdown", x0, y0, 1);
  palm("pointerdown");
  palm("pointerup");
  next.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, clientX: n.left + n.width / 2, clientY: n.top + n.height / 2 }));
  for (let i = 1; i <= 10; i++) pen("pointermove", x0 + i * 9, y0 - i * 2, 1);
  pen("pointerup", x0 + 90, y0 - 20, 0);
  // The kit waits past a palm's window from here before fingers land on purpose (kit.ts fingers).
  (window as unknown as { __tutPenUp: number }).__tutPenUp = performance.now();
}
