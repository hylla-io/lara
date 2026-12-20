/**
 * Hold-to-clean-up in a writing run (ink-page.ts gives linje's capture core the strokes just written):
 * a straight stroke held still right after writing beside it is writing, and is cleaned up only on a
 * long hold; the same stroke drawn alone snaps at the normal hold.
 */
import { describe, expect, test } from "bun:test";
import { createCaptureCore, createRecentStrokes, type PenEvent, type PointerRecord } from "linje/pen";
import { canvasSnap } from "./snap-policy.ts";

const style = () => ({ tool: "pen" as const, color: "#000", baseWidth: 3, snap: true });

function line(core: ReturnType<typeof createCaptureCore>, id: number, x0: number, t0: number, holdMs: number): PenEvent[] {
  const out: PenEvent[] = [];
  const rec = (kind: PointerRecord["kind"], x: number, t: number): PointerRecord => ({ kind, pointerId: id, pointerType: "pen", x, y: 300, screenX: x, screenY: 300, timeStamp: t, pressure: 0.5, button: 0, buttons: kind === "up" ? 0 : 1 });
  out.push(...core.handleAll(rec("down", x0, t0)));
  let t = t0;
  for (let i = 1; i <= 20; i++) out.push(...core.handleAll(rec("move", x0 + i * 6, (t += 8))));
  const end = x0 + 120;
  for (let held = 0; held < holdMs; held += 50) {
    out.push(...core.handleAll(rec("move", end, (t += 50))));
    out.push(...core.tickAll(t));
  }
  out.push(...core.handleAll(rec("up", end, (t += 8))));
  return out;
}

const snapped = (events: readonly PenEvent[]): boolean => events.some((e) => e.type === "snap");

describe("hold to clean up in a writing run", () => {
  test("alone, a straight line held still is cleaned up at the normal hold", () => {
    const core = createCaptureCore({ style, seed: 1, snap: canvasSnap(() => 1), makeId: () => "s" + Math.random() });
    expect(snapped(line(core, 1, 100, 1000, 700))).toBe(true);
  });

  test("right after writing beside it, the same hold leaves it as written; a long hold still cleans it up", () => {
    const recent = createRecentStrokes();
    const core = createCaptureCore({ style, seed: 1, snap: canvasSnap(() => 1), makeId: () => "s" + Math.random(), context: recent });
    const first = line(core, 1, 100, 1000, 0);
    const end = first.find((e) => e.type === "end");
    if (end?.type === "end") recent.note(end.stroke, 1200);
    expect(snapped(line(core, 2, 240, 1400, 700))).toBe(false);
    const third = line(core, 3, 380, 2400, 0);
    const e3 = third.find((e) => e.type === "end");
    if (e3?.type === "end") recent.note(e3.stroke, 2600);
    expect(snapped(line(core, 4, 520, 2700, 1600))).toBe(true);
  });
});
