/**
 * Smooth playback, measured. The demo looked choppy on an iPad; these tests pin what was found:
 * - the math animations were eased twice (a scene eased p, then morph and writeOn eased it again), which left
 *   long flat starts and ends where nothing moved, then a rush;
 * - steps ended well before the next began, so the picture stood still for up to 1.7 s while the voice went on;
 * - the scrubber's aria-valuetext was rewritten on every frame, changed or not;
 * - frame steps were summed as floats, so the same moment could draw differently at 60 and at 120 frames a second.
 */
import { expect, test } from "bun:test";
import { completingSquareScene } from "./demo/completing-square.ts";
import { unitCircleScene } from "./demo/unit-circle.ts";
import { mountPlayer, type FrameScheduler } from "./mount.ts";
import { render, sceneDuration, type Scene } from "./scene.ts";
import { createSvgDomRenderer } from "./svg-dom.ts";
import { shapeToNode } from "./svg-node.ts";
import { FakeDocument, FakeMediaQuery, type FakeElement } from "./testing/fake-dom.ts";
import { linear, seg } from "./time.ts";

const manual = () => {
  const queue = new Map<number, (t: number) => void>();
  let id = 0;
  const scheduler: FrameScheduler = {
    request: (cb) => {
      id += 1;
      queue.set(id, cb);
      return id;
    },
    cancel: (i) => void queue.delete(i),
  };
  const frame = (t: number): void => {
    const cbs = [...queue.values()];
    queue.clear();
    for (const cb of cbs) cb(t);
  };
  return { scheduler, frame };
};

const mountScene = (scenes: readonly Scene[]) => {
  const doc = new FakeDocument();
  const host = doc.createElement("div");
  const s = manual();
  const m = mountPlayer(host as unknown as HTMLElement, {
    scenes,
    scheduler: s.scheduler,
    matchMedia: () => new FakeMediaQuery(false) as unknown as MediaQueryList,
  });
  const root = host.children[0] as FakeElement;
  const stage = root.find((e) => e.tagName === "G") as FakeElement;
  return { doc, m, s, stage, root };
};

test("an unchanged frame writes nothing to the DOM", () => {
  const doc = new FakeDocument();
  const g = doc.createElementNS("http://www.w3.org/2000/svg", "g");
  const dom = createSvgDomRenderer({ container: g as unknown as Element, document: doc as unknown as Document });
  const shapes = render(completingSquareScene, 0.55);
  dom.update(shapes);
  doc.takeCounts();
  dom.update(render(completingSquareScene, 0.55));
  expect(doc.takeCounts()).toEqual({ attr: 0, text: 0, tree: 0 });
});

test("while playing, the chrome is written only when what it shows changes", () => {
  const { m, s, root } = mountScene([unitCircleScene]);
  const scrub = root.find((e) => e.getAttribute("aria-label") === "Position in scene") as FakeElement;
  const status = root.find((e) => e.getAttribute("class") === "paj-status") as FakeElement;
  const captions = root.find((e) => e.getAttribute("class") === "paj-captions") as FakeElement;
  const spans = [...(captions.find((e) => e.tagName === "P") as FakeElement).children];
  m.player.seek(0);
  m.player.play();
  s.frame(0);
  const before = { scrub: scrub.writes, status: status.writes };
  for (let i = 1; i <= 120; i += 1) s.frame((i * 1000) / 60);
  // Two seconds of a 25 second scene move the percent shown about 8 times, so about 8 aria-valuetext
  // writes, where every frame wrote one before.
  const percents = Math.ceil((2 / sceneDuration(unitCircleScene)) * 100) + 1;
  expect(scrub.writes - before.scrub).toBeLessThanOrEqual(percents);
  expect(status.writes - before.status).toBe(0);
  // The caption spans are the same objects: a sentence change restyles, never rebuilds.
  expect([...(captions.find((e) => e.tagName === "P") as FakeElement).children]).toEqual(spans);
});

/** The stage after playing to each sample time, with frames at the given rate. */
const sampleAt = (scenes: readonly Scene[], fps: number, times: readonly number[]): string[] => {
  const { m, s, stage } = mountScene(scenes);
  m.player.seek(0);
  m.player.play();
  const t0 = 1000;
  s.frame(t0);
  const out: string[] = [];
  let i = 0;
  for (const t of times) {
    while ((i + 1) / fps <= t + 1e-9) {
      i += 1;
      s.frame(t0 + (i * 1000) / fps);
    }
    out.push(String(m.player.view().clock) + " " + stage.serialize());
  }
  return out;
};

test("a 2 second scene gives the same picture at the same times at 60 and at 120 frames a second", () => {
  const moving: Scene = {
    title: "Two seconds",
    duration: { kind: "seconds", seconds: 2 },
    draw(pen, p) {
      const q = seg(p, 0, 1, linear);
      pen.line([-2, 0], [2, 1], { fraction: seg(p, 0.1, 0.7, pen.ease), color: pen.hue("a") });
      pen.dot([-2 + 4 * q, Math.sin(6 * q)], { color: pen.hue("b"), radius: 4 + 4 * q });
      pen.text([0, -1.5], "t", { opacity: seg(p, 0.3, 0.6, pen.ease) });
      pen.path([[-2, -1], [-2 + 4 * q, -1 + q]], { color: pen.hue("highlight") });
    },
  };
  const times = [0.25, 0.5, 1, 1.5, 1.95];
  const at60 = sampleAt([moving], 60, times);
  const at120 = sampleAt([moving], 120, times);
  expect(at60[0]?.startsWith("0.25 ")).toBe(true);
  expect(at120).toEqual(at60);
});

test("both demo scenes give the same picture at the same times at 60 and at 120 frames a second", () => {
  for (const scene of [unitCircleScene, completingSquareScene]) {
    const d = sceneDuration(scene);
    // Eleven moments across the whole scene, each on a frame of both rates, so both have drawn that moment.
    const times = Array.from({ length: 11 }, (_, i) => Math.round(((i + 0.37) / 11) * d * 60) / 60);
    const at60 = sampleAt([scene], 60, times);
    const at120 = sampleAt([scene], 120, times);
    expect(at60.length).toBe(times.length);
    // Each sample has a drawn picture, and the pictures change through the scene.
    expect(at60.every((s) => s.includes("<"))).toBe(true);
    expect(new Set(at60.map((s) => s.slice(s.indexOf(" ") + 1))).size).toBeGreaterThan(5);
    expect([scene.title, at120]).toEqual([scene.title, at60]);
  }
});

/** Seconds of the longest stretch, between the first and the last change, in which no drawn value changes. */
const longestStill = (scene: Scene): number => {
  const d = sceneDuration(scene);
  const n = Math.round(d * 60);
  let prev = "";
  let run = 0;
  const runs: number[] = [];
  for (let i = 0; i <= n; i += 1) {
    const now = JSON.stringify(render(scene, i / n).map((s) => [s.key, shapeToNode(s)]));
    if (i > 0 && now === prev) run += 1;
    else {
      runs.push(run);
      run = 0;
    }
    prev = now;
  }
  // The stretch after the last change is the scene's end hold, not a stall.
  return Math.max(...runs.slice(1)) / 60;
};

test("the demo scenes never stand still for long while they play", () => {
  // Before the fix: 0.72 s in the unit circle and 1.7 s in completing the square.
  expect(longestStill(unitCircleScene)).toBeLessThan(0.5);
  expect(longestStill(completingSquareScene)).toBeLessThan(0.5);
});

test("shapes come in softly: nothing that is not math pops in at full strength", () => {
  for (const scene of [unitCircleScene, completingSquareScene]) {
    const n = Math.round(sceneDuration(scene) * 60);
    const seen = new Set<string>();
    const pops: string[] = [];
    for (let i = 0; i <= n; i += 1) {
      for (const s of render(scene, i / n)) {
        if (seen.has(s.key)) continue;
        seen.add(s.key);
        // Formula items change keys between steps while looking the same; they are drawn in place.
        if (!s.key.startsWith("square") && s.opacity > 0.5) pops.push(scene.title + " " + s.key + " " + s.opacity.toFixed(2));
      }
    }
    expect(pops).toEqual([]);
  }
});
