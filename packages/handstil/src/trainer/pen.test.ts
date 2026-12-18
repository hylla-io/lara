import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createCaptureCore, type PenEvent, type PointerRecord } from "linje/pen";
import { TRAINER_PEN } from "./pen.ts";

const style = () => ({ tool: "pen" as const, color: "black", baseWidth: 3 });

/** The stem of an "l" written slowly, at about 27 points a second with a small wobble, then held still at its foot for a second. */
function slowHeld(): PointerRecord[] {
  const at = (i: number) => ({ x: 50 + (i % 3) * 0.4, y: 10 + 4 * i });
  const moves = Array.from({ length: 24 }, (_, i): PointerRecord => ({ kind: "move", pointerType: "pen", pointerId: 1, timeStamp: 150 * (i + 1), ...at(i + 1), pressure: 0.4, buttons: 1 }));
  const last = moves[moves.length - 1]!;
  return [
    { kind: "down", pointerType: "pen", pointerId: 1, timeStamp: 0, ...at(0), pressure: 0.4, buttons: 1 },
    ...moves,
    { ...last, timeStamp: last.timeStamp + 1000 },
    { ...last, kind: "up", timeStamp: last.timeStamp + 1010, buttons: 0 },
  ];
}

function run(options: object): PenEvent[] {
  const core = createCaptureCore({ style, seed: 1, ...options });
  const events: PenEvent[] = [];
  for (const r of slowHeld()) {
    events.push(...core.tick(r.timeStamp), ...core.handle(r));
  }
  return events;
}

test("a slow stroke held at the end is stored as written: the trainer turns hold-to-clean-up off", () => {
  const events = run(TRAINER_PEN);
  expect(events.some((e) => e.type === "snap")).toBe(false);
  const end = events.find((e) => e.type === "end");
  if (end?.type !== "end") throw new Error("no end");
  const written = slowHeld().filter((r) => r.kind !== "up");
  expect(end.stroke.samples.map((s) => [s.x, s.y])).toEqual(written.map((r) => [r.x, r.y]));
  expect("shape" in end.stroke && end.stroke.shape !== undefined).toBe(false);
});

test("with hold-to-clean-up on, the same stroke would be reshaped, so the trainer's option is what keeps it", () => {
  expect(run({ snap: { enabled: true, minSize: 16 } }).some((e) => e.type === "snap")).toBe(true);
});

test("the trainer's pad passes the option to the pen", () => {
  const dom = readFileSync(join(import.meta.dir, "dom.ts"), "utf8");
  expect(dom).toMatch(/attachPen\(pad, \{\s*\.\.\.TRAINER_PEN,/);
});
