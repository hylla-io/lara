import { expect, test } from "bun:test";
import { MAX_OVERLAYS, OVERLAYS_EVENT, parseOverlays, watchHostOverlays } from "./host-overlays.ts";

/** A window-like scope: events, and a host whose overlays() answers what the test sets. */
function scopeWith(host: unknown): EventTarget & { appletHost?: unknown } {
  const t = new EventTarget() as EventTarget & { appletHost?: unknown };
  if (host !== undefined) t.appletHost = host;
  return t;
}
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

test("the host's rects are checked: finite, with an area, at most 32", () => {
  expect(parseOverlays(null)).toEqual([]);
  expect(parseOverlays({ x: 1 })).toEqual([]);
  expect(parseOverlays([{ x: 1, y: 2, w: 44, h: 44 }, { x: 0, y: 0, w: 0, h: 10 }, { x: Number.NaN, y: 0, w: 5, h: 5 }, { x: "1", y: 0, w: 5, h: 5 }, null, { x: -5, y: -5, w: 10, h: 10 }])).toEqual([
    { x: 1, y: 2, w: 44, h: 44 },
    { x: -5, y: -5, w: 10, h: 10 },
  ]);
  expect(parseOverlays(Array.from({ length: 50 }, () => ({ x: 0, y: 0, w: 1, h: 1 }))).length).toBe(MAX_OVERLAYS);
});

test("a host without overlays(): nothing is kept out, nothing listened to", async () => {
  for (const host of [undefined, null, {}, { overlays: 3 }, { request: () => 1 }]) {
    const s = scopeWith(host);
    const w = watchHostOverlays(s);
    expect(w.offered).toBe(false);
    await flush();
    expect(w.rects()).toEqual([]);
  }
});

test("a host with overlays(): asked at start, again on overlayschange and on resize; a detail array is used as it is", async () => {
  let now: unknown = [{ x: 1100, y: 740, w: 56, h: 56 }];
  let calls = 0;
  const s = scopeWith({
    overlays() {
      calls++;
      return Promise.resolve(now);
    },
  });
  const w = watchHostOverlays(s);
  expect(w.offered).toBe(true);
  await flush();
  expect(w.rects()).toEqual([{ x: 1100, y: 740, w: 56, h: 56 }]);
  now = [];
  s.dispatchEvent(new Event(OVERLAYS_EVENT));
  await flush();
  expect(w.rects()).toEqual([]);
  now = [{ x: 0, y: 0, w: 10, h: 10 }];
  s.dispatchEvent(new Event("resize"));
  await flush();
  expect(w.rects()).toEqual([{ x: 0, y: 0, w: 10, h: 10 }]);
  const before = calls;
  s.dispatchEvent(new CustomEvent(OVERLAYS_EVENT, { detail: [{ x: 5, y: 5, w: 20, h: 20 }] }));
  expect(w.rects()).toEqual([{ x: 5, y: 5, w: 20, h: 20 }]);
  expect(calls).toBe(before);
  w.stop();
  s.dispatchEvent(new Event(OVERLAYS_EVENT));
  await flush();
  expect(calls).toBe(before);
});

test("the newest answer wins, and a refusal keeps the last one", async () => {
  const waits: ((v: unknown) => void)[] = [];
  let refuse = false;
  const s = scopeWith({
    overlays: () => (refuse ? Promise.reject(new Error("no")) : new Promise((r) => waits.push(r))),
  });
  const w = watchHostOverlays(s);
  s.dispatchEvent(new Event(OVERLAYS_EVENT));
  waits[1]!([{ x: 2, y: 2, w: 2, h: 2 }]);
  await flush();
  waits[0]!([{ x: 1, y: 1, w: 1, h: 1 }]);
  await flush();
  expect(w.rects()).toEqual([{ x: 2, y: 2, w: 2, h: 2 }]);
  refuse = true;
  await w.refresh();
  expect(w.rects()).toEqual([{ x: 2, y: 2, w: 2, h: 2 }]);
});
