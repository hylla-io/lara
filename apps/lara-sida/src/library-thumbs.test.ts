import { expect, test } from "bun:test";
import type { Stroke } from "linje";
import type { Region } from "./canvas-api.ts";
import { base64Bytes, createThumbs, makeThumb, MIN_WORLD, type Painter, paintThumb, pictureBlobs, readableLatex, resultLines, SETTLE_MS, sigKey, type ThumbSnapshot, thumbPlan, thumbSignature } from "./library-thumbs.ts";

const stroke = (id: string, x: number, y: number, color = "currentColor"): Stroke => ({
  meta: { id, tool: "pen", color, baseWidth: 2.6, seed: 3, device: "pencil" },
  samples: Array.from({ length: 12 }, (_, i) => ({ x: x + i * 4, y: y + Math.sin(i), t: i * 8, pressure: 0.5 })),
});
const region = (id: string, strokeIds: string[], o: Partial<Region> = {}): Region => ({ id, page: "p1", rect: { x: 100, y: 100, w: 300, h: 80 }, state: "ink", strokeIds, created: 1, changed: 1, ...o });
const snap = (o: Partial<ThumbSnapshot> = {}): ThumbSnapshot => ({ strokes: [stroke("a", 100, 100), stroke("b", 400, 300)], regions: [], paper: null, ink: (c) => (c === "currentColor" ? "#1d2a4a" : c), ...o });

/** A fake clock: timers run when the test says the time has come. */
function clock() {
  let now = 0;
  let next = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    setTimer: (fn: () => void, ms: number) => {
      const id = next++;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimer: (id: unknown) => void timers.delete(id as number),
    advance(ms: number) {
      now += ms;
      for (const [id, t] of [...timers]) {
        if (t.at <= now) {
          timers.delete(id);
          t.fn();
        }
      }
    },
    get pending() {
      return timers.size;
    },
  };
}

function setup() {
  const c = clock();
  const kept = new Map<string, string>();
  const made: [string, boolean, number][] = [];
  const thumbs = createThumbs({
    setTimer: c.setTimer,
    clearTimer: c.clearTimer,
    kept: { get: (k) => kept.get(k) ?? null, set: (k, v) => void kept.set(k, v) },
    make: (page, s, leaving) => void made.push([page, leaving, s.strokes.length]),
  });
  return { c, kept, made, thumbs };
}

test("edits that settle draw one preview, SETTLE_MS after the last; the same page again draws nothing", () => {
  const s = setup();
  let page = snap();
  s.thumbs.settled("p1", () => page);
  s.c.advance(SETTLE_MS - 1);
  page = snap({ strokes: [...page.strokes, stroke("c", 50, 500)] });
  s.thumbs.settled("p1", () => page);
  s.c.advance(SETTLE_MS - 1);
  expect(s.made).toEqual([]);
  s.c.advance(1);
  expect(s.made).toEqual([["p1", false, 3]]);
  expect(s.kept.get(sigKey("p1"))).toBe(thumbSignature(page));
  s.thumbs.settled("p1", () => page);
  s.c.advance(SETTLE_MS);
  s.thumbs.pageLeft("p1", () => page);
  expect(s.made.length).toBe(1);
});

test("leaving before the edits settled draws at once, for the leaving page; the timer is dropped", () => {
  const s = setup();
  const page = snap();
  s.thumbs.settled("p1", () => page);
  s.thumbs.pageLeft("p1", () => page);
  expect(s.made).toEqual([["p1", true, 2]]);
  expect(s.c.pending).toBe(0);
});

test("a page still loading (empty) is never drawn over its preview; one emptied by hand is", () => {
  const s = setup();
  s.kept.set(sigKey("p1"), "an older drawing");
  const empty = snap({ strokes: [] });
  s.thumbs.settled("p1", () => empty);
  s.thumbs.pageLeft("p1", () => empty);
  s.c.advance(SETTLE_MS);
  expect(s.made).toEqual([]);
  const full = snap();
  s.thumbs.settled("p1", () => full);
  s.c.advance(SETTLE_MS);
  s.thumbs.pageLeft("p1", () => empty);
  expect(s.made.map((m) => m[2])).toEqual([2, 0]);
});

test("a page whose signature this device drew before is not drawn again on a new visit", () => {
  const s = setup();
  const page = snap();
  s.kept.set(sigKey("p1"), thumbSignature(page));
  s.thumbs.settled("p1", () => page);
  s.c.advance(SETTLE_MS);
  s.thumbs.pageLeft("p1", () => page);
  expect(s.made).toEqual([]);
});

test("the signature changes with the ink, the sections and the paper, not with nothing", () => {
  const a = snap();
  expect(thumbSignature(a)).toBe(thumbSignature(snap()));
  expect(thumbSignature(a)).not.toBe(thumbSignature(snap({ paper: "#26282e" })));
  expect(thumbSignature(a)).not.toBe(thumbSignature(snap({ strokes: [stroke("a", 101, 100), stroke("b", 400, 300)] })));
  expect(thumbSignature(a)).not.toBe(thumbSignature(snap({ regions: [region("r", ["a"], { state: "converted", changed: 9 })] })));
});

test("the plan looks at the top of the ink at its width, never narrower than MIN_WORLD; auto paper is drawn on white", () => {
  const p = thumbPlan(snap());
  expect(p.x).toBe(100 - 24);
  expect(p.y).toBeLessThan(100);
  expect(p.scale).toBeCloseTo(480 / MIN_WORLD);
  expect([p.background, p.paper]).toEqual(["#ffffff", "auto"]);
  const wide = thumbPlan(snap({ strokes: [stroke("a", 0, 0), stroke("b", 3000, 0)], paper: "#26282E" }));
  expect(wide.scale).toBeCloseTo(480 / (3044 + 48));
  expect([wide.background, wide.paper]).toEqual(["#26282e", "#26282e"]);
  expect(thumbPlan(snap({ strokes: [] })).x).toBe(-24);
});

test("painting: the paper, each stroke not under a shown result in a colour that stands out, then the result's words in place", () => {
  const calls: string[] = [];
  const painter: Painter = {
    view: (k) => void calls.push("view " + k.toFixed(3)),
    rect: (_x, _y, w, _h, c) => void calls.push("rect " + Math.round(w) + " " + c),
    path: (_d, c) => void calls.push("path " + c),
    text: (l, _x, _y, _s, c) => void calls.push("text " + l + " " + c),
    picture: () => void calls.push("picture"),
    marks: (l, d, c) => void calls.push("marks " + l.length + " " + d.length + " " + c),
  };
  const s = snap({
    strokes: [stroke("a", 100, 100), stroke("b", 400, 300, "#ffffff"), stroke("c", 120, 120)],
    regions: [region("r", ["a", "c"], { state: "converted", result: { kind: "latex", latex: "x^{2}+\\frac{1}{2}=y" } })],
    paper: null,
  });
  paintThumb(s, thumbPlan(s), painter);
  expect(calls[0]).toBe("view 1.000");
  expect(calls[1]).toBe("rect 480 #ffffff");
  // b is white ink: on white paper it is shown dark enough to see.
  expect(calls.filter((c) => c.startsWith("path"))).toEqual(["path #000000"]);
  expect(calls.slice(-2)).toEqual(["rect 300 #ffffff", "text x²+1/2=y #1d2a4a"]);
  // Shown as ink: the strokes are drawn and the words are not.
  const ink: string[] = [];
  paintThumb({ ...s, regions: [region("r", ["a"], { state: "converted", show: "ink", result: { kind: "text", text: "hi" } })] }, thumbPlan(s), { ...painter, path: () => void ink.push("p"), text: () => void ink.push("t") });
  expect(ink).toEqual(["p", "p", "p"]);
});

test("the preview shows what the page shows: the ruling, this device's show choice, Both under the ink, a kept picture's ink", () => {
  const calls: string[] = [];
  const painter: Painter = {
    view: () => undefined,
    rect: () => undefined,
    path: () => void calls.push("path"),
    text: (l) => void calls.push("text " + l),
    picture: () => undefined,
    marks: (l, d, c) => void calls.push("marks " + (l.length > 0 ? "lines" : "") + (d.length > 0 ? "dots" : "") + " " + c),
  };
  const conv = region("r", ["a"], { state: "converted", result: { kind: "text", text: "hi" } });
  // Lines on dark paper: pale rules, drawn before the ink.
  const lined = snap({ regions: [], paper: "#26282e", pattern: "lines" });
  paintThumb(lined, thumbPlan(lined), painter);
  expect(calls[0]).toBe("marks lines rgba(255,255,255,.55)");
  // Plain paper: no ruling.
  calls.length = 0;
  paintThumb(snap(), thumbPlan(snap()), painter);
  expect(calls.some((c) => c.startsWith("marks"))).toBe(false);
  // Kept as the result (the default): a's ink hidden, the words shown.
  calls.length = 0;
  paintThumb(snap({ regions: [conv] }), thumbPlan(snap()), painter);
  expect(calls).toEqual(["path", "text hi"]);
  // This device shows that section as ink: both strokes, no words.
  calls.length = 0;
  paintThumb(snap({ regions: [conv], show: () => "ink" }), thumbPlan(snap()), painter);
  expect(calls).toEqual(["path", "path"]);
  // Both: the ink and the words under it.
  calls.length = 0;
  paintThumb(snap({ regions: [conv], show: () => "both" }), thumbPlan(snap()), painter);
  expect(calls).toEqual(["path", "path", "text hi"]);
  // A kept picture: its ink is what the page shows.
  calls.length = 0;
  paintThumb(snap({ regions: [region("r", ["a"], { state: "converted", result: { kind: "image" } })] }), thumbPlan(snap()), painter);
  expect(calls).toEqual(["path", "path"]);
  // The signature changes with the ruling and with the show choice, so the preview is drawn again.
  expect(thumbSignature(snap({ pattern: "grid" }))).not.toBe(thumbSignature(snap()));
  expect(thumbSignature(snap({ regions: [conv], show: () => "ink" }))).not.toBe(thumbSignature(snap({ regions: [conv] })));
});

test("results as plain lines; LaTeX made readable", () => {
  expect(resultLines({ kind: "text", text: "one\ntwo\n\n" })).toEqual(["one", "two"]);
  expect(resultLines({ kind: "latex", latex: "a=b \\\\ c=d" })).toEqual(["a=b", "c=d"]);
  expect(resultLines({ kind: "graph", graph: { nodes: [{ id: "1", label: "A" }, { id: "2", label: "B" }], edges: [] } })).toEqual(["A · B"]);
  expect(resultLines({ kind: "image" })).toEqual([]);
  expect(readableLatex("\\frac{a+1}{b} \\le \\sqrt{x} \\cdot \\pi")).toBe("(a+1)/b ≤ √(x) · π");
  expect(readableLatex("e^{i\\pi} x^n y^{ab}")).toBe("e^iπ xⁿ y^ab");
  expect(base64Bytes("AAAA")).toBe(3);
  expect(base64Bytes("AAA=")).toBe(2);
});

// ---- a section kept as a picture whose ink was purged ----

const kept = (o: Partial<Region> = {}): Region => region("pic", ["gone1", "gone2"], { rect: { x: 50, y: 60, w: 200, h: 100 }, state: "converted", result: { kind: "image" }, image: { blob: "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc", width: 400, height: 200 }, inkRemoved: { days: 30 }, ...o });
const loaded = { tag: "decoded" } as unknown as CanvasImageSource;

test("a picture section with no ink left draws its stored picture in its box; one not loaded is skipped and not counted", () => {
  const calls: string[] = [];
  const painter: Painter = {
    view: () => undefined,
    rect: () => undefined,
    path: () => void calls.push("path"),
    text: () => void calls.push("text"),
    marks: () => undefined,
    picture: (img, x, y, w, h) => void calls.push("picture " + (img === loaded) + " " + [x, y, w, h].join(",")),
  };
  const asked: string[] = [];
  const base = snap({ strokes: [stroke("a", 100, 100)], regions: [kept()] });
  const withPic = { ...base, pictures: (b: string) => (asked.push(b), loaded) };
  paintThumb(withPic, thumbPlan(withPic), painter);
  expect(calls).toEqual(["path", "picture true 50,60,200,100"]);
  expect(asked).toEqual(["cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"]);
  expect(pictureBlobs(base)).toEqual(["cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"]);
  // Not loaded yet, or no way given: nothing drawn, and the signature differs from the loaded one.
  calls.length = 0;
  const notYet = { ...base, pictures: () => null };
  paintThumb(notYet, thumbPlan(notYet), painter);
  paintThumb(base, thumbPlan(base), painter);
  expect(calls).toEqual(["path", "path"]);
  expect(thumbSignature(notYet)).not.toBe(thumbSignature(withPic));
  expect(thumbSignature(base)).toBe(thumbSignature(notYet));
  // Both: the picture just under the box. Shown as ink: none.
  calls.length = 0;
  paintThumb({ ...withPic, regions: [kept({ show: "both" })] }, thumbPlan(withPic), painter);
  expect(calls).toEqual(["path", "picture true 50,168,200,100"]);
  calls.length = 0;
  paintThumb({ ...withPic, regions: [kept({ show: "ink" })] }, thumbPlan(withPic), painter);
  expect(calls).toEqual(["path"]);
});

test("a picture whose own ink is still on the page is not drawn from the store (its ink is the picture); other pages' signatures are unchanged", () => {
  const own = snap({ strokes: [stroke("s1", 60, 70)], regions: [region("pic", ["s1"], { rect: { x: 50, y: 60, w: 200, h: 100 }, state: "converted", result: { kind: "image" }, image: { blob: "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc", width: 400, height: 200 } })], pictures: () => loaded });
  expect(pictureBlobs(own)).toEqual([]);
  const plain = snap();
  expect(thumbSignature(plain)).toBe(thumbSignature({ ...plain, pictures: () => loaded }));
  expect(thumbSignature(own).split(".").length).toBe(thumbSignature(plain).split(".").length);
});

test("makeThumb draws the stored picture onto the canvas when loaded", () => {
  const drawn: unknown[][] = [];
  const fakeCanvas = (): HTMLCanvasElement => {
    const g = new Proxy({} as Record<string, unknown>, {
      get: (t, k) => (k === "drawImage" ? (...a: unknown[]) => void drawn.push(a) : k in t ? t[k as string] : () => undefined),
      set: (t, k, v) => ((t[k as string] = v), true),
    });
    return { width: 0, height: 0, getContext: () => g, toDataURL: () => "data:image/png;base64,AAAA" } as unknown as HTMLCanvasElement;
  };
  const base = snap({ strokes: [], regions: [kept()] });
  expect(makeThumb({ ...base, pictures: () => null }, fakeCanvas)).not.toBeNull();
  expect(drawn).toEqual([]);
  expect(makeThumb({ ...base, pictures: () => loaded }, fakeCanvas)?.strokes).toBe(0);
  expect(drawn).toEqual([[loaded, 50, 60, 200, 100]]);
});
