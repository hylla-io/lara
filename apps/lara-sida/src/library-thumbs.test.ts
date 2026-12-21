import { expect, test } from "bun:test";
import type { Stroke } from "linje";
import type { Region } from "./canvas-api.ts";
import { base64Bytes, canvasPainter, createThumbs, makeThumb, MIN_WORLD, type Painter, paintThumb, pictureBlobs, readableLatex, resultLines, resultSize, SETTLE_MS, sigKey, TALL_FIT, THUMB_HEIGHT, THUMB_LINE_PX, THUMB_TEXT_PX, THUMB_WIDTH, type ThumbSnapshot, thumbPlan, thumbSignature } from "./library-thumbs.ts";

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
  /** How each send ends, oldest first; kept when none is given. */
  const ends: Promise<boolean>[] = [];
  const thumbs = createThumbs({
    setTimer: c.setTimer,
    clearTimer: c.clearTimer,
    kept: { get: (k) => kept.get(k) ?? null, set: (k, v) => void kept.set(k, v) },
    make: (page, s, leaving) => {
      made.push([page, leaving, s.strokes.length]);
      return ends.shift() ?? Promise.resolve(true);
    },
  });
  return { c, kept, made, ends, thumbs };
}

test("edits that settle draw one preview, SETTLE_MS after the last; the same page again draws nothing", async () => {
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
  await Bun.sleep(0);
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

test("a preview sent as the page is left counts as drawn only once it is kept: one that is lost is drawn on the next visit", async () => {
  const s = setup();
  const page = snap();
  let end!: (kept: boolean) => void;
  s.ends.push(new Promise((r) => (end = r)));
  s.thumbs.pageLeft("p1", () => page);
  // pagehide and visibilitychange both say it is left: one send.
  s.thumbs.pageLeft("p1", () => page);
  expect(s.made.length).toBe(1);
  // Not answered: a next visit, reading what this device kept, does not take it for done.
  expect(s.kept.get(sigKey("p1"))).not.toBe(thumbSignature(page));
  end(false);
  await Bun.sleep(0);
  s.thumbs.settled("p1", () => page);
  s.c.advance(SETTLE_MS);
  await Bun.sleep(0);
  expect(s.made.length).toBe(2);
  expect(s.kept.get(sigKey("p1"))).toBe(thumbSignature(page));
});

test("an older preview's late answer does not stand for the newer one on its way", async () => {
  const s = setup();
  const older = snap();
  const newer = snap({ paper: "#26282e" });
  let endOld!: (kept: boolean) => void;
  let endNew!: (kept: boolean) => void;
  s.ends.push(new Promise((r) => (endOld = r)), new Promise((r) => (endNew = r)));
  s.thumbs.pageLeft("p1", () => older);
  s.thumbs.pageLeft("p1", () => newer);
  endOld(true);
  await Bun.sleep(0);
  expect(s.kept.get(sigKey("p1"))).toBe("");
  endNew(true);
  await Bun.sleep(0);
  expect(s.kept.get(sigKey("p1"))).toBe(thumbSignature(newer));
});

test("a note deleted for good while its preview was on its way: the answer keeps no signature of it here", async () => {
  const s = setup();
  let end!: (kept: boolean) => void;
  s.ends.push(new Promise((r) => (end = r)));
  s.thumbs.pageLeft("p1", () => snap());
  // What this device kept of the note goes (purged-notes.ts forgetLocal).
  s.kept.delete(sigKey("p1"));
  end(true);
  await Bun.sleep(0);
  expect(s.kept.has(sigKey("p1"))).toBe(false);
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


// ---- real ink at card size -------------------------------------------------------------------------

/** A tile shows the preview about this wide on an iPad and a phone (CSS px): library.css's grid at 1180 and 390. */
const TILE_CSS = 170;
/** Handwriting: words of letters about 28 units high, lines 60 apart, written across a 1180-wide iPad page. */
function handwriting(lines: number, right = 1100): Stroke[] {
  const out: Stroke[] = [];
  for (let l = 0; l < lines; l++) {
    for (let x = 60; x + 40 <= right; x += 52) {
      out.push({
        meta: { id: "w" + l + "-" + x, tool: "pen", color: "currentColor", baseWidth: 2.6, seed: 1, device: "pencil" },
        samples: Array.from({ length: 10 }, (_, i) => ({ x: x + i * 4, y: 120 + l * 60 + (i % 2 === 0 ? 0 : 28), t: i * 8, pressure: 0.5 })),
      });
    }
  }
  return out;
}
/** How tall a thing of so many canvas units shows on a tile, in CSS px. */
const onTile = (units: number, scale: number): number => (units * scale * TILE_CSS) / THUMB_WIDTH;

test("the plan fits the written part: a few lines in a corner fill the tile; a full page of handwriting stays readable", () => {
  // Three short lines in the top left: the view is MIN_WORLD wide, so the letters are not tiny dots.
  const corner = thumbPlan(snap({ strokes: handwriting(3, 420) }));
  expect(corner.scale).toBeCloseTo(THUMB_WIDTH / MIN_WORLD);
  expect(onTile(28, corner.scale)).toBeGreaterThanOrEqual(7.5);
  // Six lines across the whole page: its width, and the letters still about 4 CSS px high, the lines apart.
  const page = thumbPlan(snap({ strokes: handwriting(6) }));
  expect(page.scale).toBeGreaterThan(THUMB_WIDTH / 1200);
  expect(onTile(28, page.scale)).toBeGreaterThanOrEqual(3.8);
  expect(onTile(60, page.scale)).toBeGreaterThanOrEqual(8);
});

test("a tall column of ink is fitted in height, but never past TALL_FIT times its width: a long page shows its top", () => {
  const column = (n: number): Stroke[] => Array.from({ length: n }, (_, i) => stroke("c" + i, 100, 100 + i * 60));
  const tall = (s: Stroke[]): number => {
    const ys = s.flatMap((st) => st.samples.map((p) => p.y));
    return ((Math.max(...ys) - Math.min(...ys) + 2 * 24) * THUMB_WIDTH) / THUMB_HEIGHT;
  };
  // 7 lines: their height fits within MIN_WORLD.
  expect(tall(column(7))).toBeLessThan(MIN_WORLD);
  expect(thumbPlan(snap({ strokes: column(7) })).scale).toBeCloseTo(THUMB_WIDTH / MIN_WORLD);
  // 9 lines: the view grows to show them all.
  expect(tall(column(9))).toBeGreaterThan(MIN_WORLD);
  expect(tall(column(9))).toBeLessThan(MIN_WORLD * TALL_FIT);
  expect(THUMB_WIDTH / thumbPlan(snap({ strokes: column(9) })).scale).toBeCloseTo(tall(column(9)));
  const long = thumbPlan(snap({ strokes: column(80) }));
  expect(THUMB_WIDTH / long.scale).toBeCloseTo(MIN_WORLD * TALL_FIT);
  expect(long.y).toBe(100 - 24 + Math.min(0, ...column(1)[0]!.samples.map((p) => p.y - 100)));
});

test("ink keeps a weight that reads at card size: every line is at least THUMB_LINE_PX image pixels, about 2 CSS px", () => {
  const widths: number[] = [];
  const g = {
    setTransform: () => {},
    fill: () => {},
    stroke() {
      widths.push(this.lineWidth);
    },
    lineWidth: 0,
    globalAlpha: 1,
    fillStyle: "",
    strokeStyle: "",
    lineJoin: "",
    lineCap: "",
  };
  const OldPath = (globalThis as { Path2D?: unknown }).Path2D;
  (globalThis as { Path2D?: unknown }).Path2D = class {};
  try {
    const plan = thumbPlan(snap({ strokes: handwriting(6) }));
    const p = canvasPainter(g as unknown as CanvasRenderingContext2D);
    p.view(plan.scale, plan.x, plan.y);
    p.path("M0 0L10 10", "#1d2a4a", 1);
    widths.forEach((w) => expect(w * plan.scale).toBeCloseTo(THUMB_LINE_PX));
    expect(widths.length).toBe(1);
    expect((THUMB_LINE_PX * TILE_CSS) / THUMB_WIDTH).toBeGreaterThanOrEqual(1.75);
  } finally {
    (globalThis as { Path2D?: unknown }).Path2D = OldPath;
  }
});

test("converted words are never smaller than THUMB_TEXT_PX in the picture, however wide the view", () => {
  const r = region("r", [], { rect: { x: 60, y: 100, w: 380, h: 30 } });
  for (const scale of [0.8, 0.39, 0.15]) expect(resultSize(r, 1, scale) * scale).toBeGreaterThanOrEqual(THUMB_TEXT_PX - 1e-9);
  // In a tall box the page's own size stands.
  expect(resultSize(region("r", [], { rect: { x: 0, y: 0, w: 300, h: 44 } }), 1, 0.8)).toBeCloseTo(Math.max(44 / 1.3, THUMB_TEXT_PX / 0.8));
});
