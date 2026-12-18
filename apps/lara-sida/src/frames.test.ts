import { expect, test } from "bun:test";
import { type FrameClock, singleFrameScheduler } from "./frames.ts";

/** A hand-driven frame clock: frame() runs what was asked for before it. */
function fakeClock(): FrameClock & { frame(t: number): void; waiting(): number } {
  let next = 1;
  let queue = new Map<number, (t: number) => void>();
  return {
    request(cb) {
      queue.set(next, cb);
      return next++;
    },
    cancel(id) {
      queue.delete(id);
    },
    frame(t) {
      const now = queue;
      queue = new Map();
      for (const cb of now.values()) cb(t);
    },
    waiting: () => queue.size,
  };
}

/** paj's loop shape: the view listener and the loop both ask for the next frame. */
function pajLoop(scheduler: { request(cb: (t: number) => void): number }): { runs: () => number } {
  let runs = 0;
  const loop = (): void => {
    runs += 1;
    scheduler.request(loop);
    scheduler.request(loop);
  };
  scheduler.request(loop);
  return { runs: () => runs };
}

test("a loop that asks twice per frame runs once per frame", () => {
  const clock = fakeClock();
  const loop = pajLoop(singleFrameScheduler(clock));
  for (let t = 0; t < 10; t++) clock.frame(t * 16);
  expect(loop.runs()).toBe(10);
  expect(clock.waiting()).toBe(1);
});

test("with the plain clock the same loop doubles each frame", () => {
  const clock = fakeClock();
  const loop = pajLoop(clock);
  for (let t = 0; t < 10; t++) clock.frame(t * 16);
  expect(loop.runs()).toBe(1023);
});

test("a cancelled frame does not run, and the callback may ask again", () => {
  const clock = fakeClock();
  const s = singleFrameScheduler(clock);
  let runs = 0;
  const cb = (): void => void (runs += 1);
  const id = s.request(cb);
  s.cancel(id);
  clock.frame(0);
  expect(runs).toBe(0);
  s.request(cb);
  clock.frame(16);
  expect(runs).toBe(1);
});
