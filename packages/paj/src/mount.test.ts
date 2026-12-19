import { expect, test } from "bun:test";
import { chipScrollLeft, keyAction, mountPlayer, type FocusKind, type FrameScheduler, type KeyAction } from "./mount.ts";
import type { Narrator } from "./narrator.ts";
import type { Scene } from "./scene.ts";
import { FakeDocument, FakeMediaQuery, type FakeElement } from "./testing/fake-dom.ts";
import { MIN_TARGET_PX, playerStyles } from "./styles.ts";
import { manim } from "./palette.ts";
import { chalkTheme, paperTheme, stageTheme } from "./theme.ts";
import { createAutoNarrator, type TrackRequest } from "./narrator.ts";
import { NO_NARRATION_NOTE } from "./mount.ts";

test("keyAction as a table", () => {
  const cases: Array<[string, FocusKind, KeyAction | null]> = [
    [" ", "other", "toggle"],
    [" ", "button", null],
    ["Home", "button", "first"],
    ["End", "button", "last"],
    [" ", "range", null],
    ["ArrowRight", "other", "next"],
    ["ArrowRight", "button", "next"],
    ["ArrowRight", "range", null],
    ["ArrowLeft", "other", "prev"],
    ["Home", "other", "first"],
    ["End", "other", "last"],
    ["x", "other", null],
  ];
  for (const [key, focus, want] of cases) expect([key, focus, keyAction(key, focus)]).toEqual([key, focus, want]);
});

test("styles give 44 px targets and a visible focus ring", () => {
  const css = playerStyles(manim);
  expect(MIN_TARGET_PX).toBe(44);
  expect(css).toContain("min-height:44px");
  expect(css).toContain(":focus-visible{outline:3px solid " + manim.accent);
  expect(css).toContain("prefers-reduced-motion");
});

const scenes: Scene[] = [
  { title: "One <b>", narration: ["Alpha beta.", "Gamma delta."], draw: (pen, p) => pen.dot([0, 0], { opacity: p }) },
  { title: "Two", narration: ["Epsilon."], draw: (pen) => pen.line([0, 0], [1, 1]) },
];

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
  const frame = (t: number) => {
    const cbs = [...queue.values()];
    queue.clear();
    for (const cb of cbs) cb(t);
  };
  return { scheduler, frame, pending: () => queue.size };
};

const mount = (opts: { reduced?: FakeMediaQuery; narrator?: Narrator; extra?: Partial<Parameters<typeof mountPlayer>[1]> } = {}) => {
  const doc = new FakeDocument();
  const host = doc.createElement("div");
  const s = manual();
  const query = opts.reduced ?? new FakeMediaQuery(false);
  const m = mountPlayer(host as unknown as HTMLElement, {
    scenes,
    scheduler: s.scheduler,
    matchMedia: () => query as unknown as MediaQueryList,
    ...(opts.narrator === undefined ? {} : { narrator: opts.narrator }),
    ...opts.extra,
  });
  const root = host.children[0] as FakeElement;
  const byLabel = (label: string) => root.find((e) => e.getAttribute("aria-label") === label) as FakeElement;
  return { host, root, m, s, byLabel, query };
};

test("mounts named controls, chips and captions, and draws the poster frame", () => {
  const { root, byLabel } = mount();
  expect(root.getAttribute("aria-label")).toBe("Animation player");
  for (const l of ["Previous scene", "Play", "Next scene", "Position in scene", "Scenes"]) expect([l, byLabel(l) !== null]).toEqual([l, true]);
  const svg = root.find((e) => e.tagName === "SVG") as FakeElement;
  expect(svg.getAttribute("role")).toBe("img");
  // The picture is not a control, so it is not in the tab order.
  expect(svg.getAttribute("tabindex")).toBe(null);
  expect(svg.find((e) => e.tagName === "CIRCLE")?.getAttribute("opacity")).toBe("1.000");
  expect(svg.find((e) => e.tagName === "TITLE")?.textContent).toBe("One <b>: Gamma delta.");
  const caption = root.find((e) => e.getAttribute("class") === "paj-captions") as FakeElement;
  expect(caption.getAttribute("aria-live")).toBe(null);
  const announcer = root.find((e) => e.getAttribute("class") === "paj-sr") as FakeElement;
  expect(announcer.getAttribute("aria-live")).toBe("polite");
  expect(announcer.textContent).toBe("");
  expect(caption.textContent).toContain("1. One <b>");
  const chip = root.find((e) => e.getAttribute("data-scene") === "0") as FakeElement;
  expect(chip.getAttribute("aria-current")).toBe("step");
});

test("play runs frames from the scheduler; pause stops them", () => {
  const { byLabel, s, m } = mount();
  const play = byLabel("Play");
  play.dispatch("click");
  expect(byLabel("Pause")).toBe(play);
  expect(s.pending()).toBe(1);
  s.frame(0);
  s.frame(100);
  expect(m.player.view().clock).toBeCloseTo(0.1, 9);
  play.dispatch("click");
  s.frame(200);
  expect(s.pending()).toBe(0);
  expect(play.getAttribute("aria-label")).toBe("Play");
});

test("keyboard and chips change scene; the scrubber seeks", () => {
  const { root, byLabel, m } = mount();
  const next = byLabel("Next scene");
  const right = next.dispatch("keydown", { key: "ArrowRight" });
  expect(right.defaultPrevented).toBe(true);
  expect(m.player.view().sceneIndex).toBe(1);
  next.dispatch("keydown", { key: "Home" });
  expect(m.player.view().sceneIndex).toBe(0);
  next.dispatch("keydown", { key: "End" });
  expect(m.player.view().sceneIndex).toBe(1);
  next.dispatch("keydown", { key: "Home" });
  // Space on a button is the button's own; the mount leaves it alone.
  expect(byLabel("Play").dispatch("keydown", { key: " " }).defaultPrevented).toBe(false);
  byLabel("Play").dispatch("click");
  expect(m.player.view().playing).toBe(true);
  const scrub = byLabel("Position in scene");
  scrub.value = "500";
  scrub.dispatch("input");
  expect(m.player.view().progress).toBeCloseTo(0.5, 9);
  expect(scrub.dispatch("keydown", { key: "ArrowRight" }).defaultPrevented).toBe(false);
  const chip = root.find((e) => e.getAttribute("data-scene") === "1") as FakeElement;
  chip.dispatch("click");
  expect(m.player.view().sceneIndex).toBe(1);
  expect(chip.getAttribute("aria-current")).toBe("step");
});

test("the system's reduced-motion setting is followed, also when it changes", () => {
  const { m, query } = mount({ reduced: new FakeMediaQuery(true) });
  m.player.play();
  expect(m.player.view().frame).toBe(1);
  query.change(false);
  expect(m.player.view().reducedMotion).toBe(false);
});

test("captions are not announced when a voice reads them", () => {
  const { root } = mount({ narrator: { gates: true, speak: () => ({ cancel() {} }) } });
  expect(root.find((e) => e.getAttribute("class") === "paj-sr")?.getAttribute("aria-live")).toBe("off");
});

test("the live region gets only the new sentence; the visible captions are updated in place", () => {
  const { root, m } = mount();
  const announcer = root.find((e) => e.getAttribute("class") === "paj-sr") as FakeElement;
  const caption = root.find((e) => e.getAttribute("class") === "paj-captions") as FakeElement;
  const text = caption.find((e) => e.tagName === "P") as FakeElement;
  const spansBefore = [...text.children];
  expect(spansBefore.map((s) => s.textContent)).toEqual(["Alpha beta. ", "Gamma delta. "]);
  m.player.seek(0.1);
  expect(announcer.textContent).toBe("Alpha beta.");
  m.player.seek(0.9);
  expect(announcer.textContent).toBe("Gamma delta.");
  // Same span objects: nothing in the captions was rebuilt for a sentence change.
  expect(text.children).toEqual(spansBefore);
  expect(text.children[0]).toBe(spansBefore[0]!);
  expect(spansBefore.map((s) => s.getAttribute("aria-current"))).toEqual([null, "true"]);
  m.player.next();
  expect(announcer.textContent).toBe("Epsilon.");
  expect(text.children.map((s) => s.textContent)).toEqual(["Epsilon. "]);
});

test("destroy removes everything and stops listening", () => {
  const { host, root, m, s, query } = mount();
  m.player.play();
  m.destroy();
  expect(host.children).toEqual([]);
  expect(s.pending()).toBe(0);
  expect(root.listenerCount()).toBe(0);
  expect(query.listenerCount()).toBe(0);
});

test("exactly one frame is pending at any time, through play, pause, seek, scene change and unmount", () => {
  const live = new Set<object>();
  const narrator: Narrator = {
    gates: true,
    speak: () => {
      const handle = { cancel: () => void live.delete(handle) };
      live.add(handle);
      return handle;
    },
  };
  const { m, s } = mount({ narrator });
  let most = 0;
  let t = 0;
  const tick = (): void => {
    t += 16;
    s.frame(t);
    most = Math.max(most, s.pending());
  };
  m.player.play();
  for (let i = 0; i < 40; i += 1) tick();
  expect(s.pending()).toBe(1);
  m.player.pause();
  expect(s.pending()).toBe(0);
  for (let i = 0; i < 10; i += 1) tick();
  m.player.play();
  expect(s.pending()).toBe(1);
  for (let i = 0; i < 40; i += 1) tick();
  m.player.seek(0.5);
  expect(s.pending()).toBe(1);
  for (let i = 0; i < 40; i += 1) tick();
  m.player.next();
  expect(m.player.view().sceneIndex).toBe(1);
  for (let i = 0; i < 40; i += 1) tick();
  m.player.goTo(0);
  for (let i = 0; i < 30; i += 1) tick();
  expect(most).toBe(1);
  expect(s.pending()).toBe(m.player.view().playing ? 1 : 0);
  expect(live.size).toBeGreaterThan(0);
  m.destroy();
  expect(s.pending()).toBe(0);
  expect(live.size).toBe(0);
});

test("a frame after a pause does not count the paused time", () => {
  const { m, s } = mount();
  m.player.seek(0);
  m.player.play();
  s.frame(0);
  s.frame(50);
  m.player.pause();
  m.player.play();
  s.frame(5000);
  s.frame(5050);
  expect(m.player.view().clock).toBeCloseTo(0.1, 9);
});

const mountWith = (options: { narrator?: Narrator; dark?: FakeMediaQuery; theme?: typeof stageTheme; muted?: boolean; scenes?: Scene[]; caption?: (s: string) => readonly Node[]; noteUnmade?: boolean }) => {
  const doc = new FakeDocument();
  const host = doc.createElement("div");
  const s = manual();
  const reduced = new FakeMediaQuery(false);
  const dark = options.dark ?? new FakeMediaQuery(false);
  const m = mountPlayer(host as unknown as HTMLElement, {
    scenes: options.scenes ?? scenes,
    scheduler: s.scheduler,
    matchMedia: (q) => (q.includes("color-scheme") ? dark : reduced) as unknown as MediaQueryList,
    ...(options.narrator === undefined ? {} : { narrator: options.narrator }),
    ...(options.theme === undefined ? {} : { theme: options.theme }),
    ...(options.muted === undefined ? {} : { muted: options.muted }),
    ...(options.caption === undefined ? {} : { caption: options.caption }),
    ...(options.noteUnmade === undefined ? {} : { noteUnmade: options.noteUnmade }),
  });
  const root = host.children[0] as FakeElement;
  const byClass = (c: string) => root.find((e) => e.getAttribute("class") === c) as FakeElement;
  const byLabel = (label: string) => root.find((e) => e.getAttribute("aria-label") === label) as FakeElement;
  return { root, m, s, byClass, byLabel, dark };
};

test("the theme follows prefers-color-scheme, and its changes, between paper and stage", () => {
  const { root, byClass, dark } = mountWith({ dark: new FakeMediaQuery(true) });
  const style = root.find((e) => e.tagName === "STYLE") as FakeElement;
  expect(root.getAttribute("data-theme")).toBe("stage");
  expect(style.textContent).toContain("background:" + stageTheme.background);
  const svg = root.find((e) => e.tagName === "SVG") as FakeElement;
  expect(svg.find((e) => e.tagName === "CIRCLE")?.getAttribute("fill")).toBe(stageTheme.ink);
  dark.change(false);
  expect(root.getAttribute("data-theme")).toBe("paper");
  expect(style.textContent).toContain("background:" + paperTheme.background);
  expect(svg.find((e) => e.tagName === "CIRCLE")?.getAttribute("fill")).toBe(paperTheme.ink);
  expect(byClass("paj-status")).not.toBe(null);
});

test("a single theme is kept whatever the colour scheme", () => {
  const { root, dark } = mountWith({ theme: chalkTheme, dark: new FakeMediaQuery(true) });
  expect(root.getAttribute("data-theme")).toBe("chalk");
  dark.change(false);
  expect(root.getAttribute("data-theme")).toBe("chalk");
  expect(dark.listenerCount()).toBe(0);
});

test("with no voice on the page, the status says only that no narration was made, and captions are announced", () => {
  // The default narrator here is silent: this test process has no Audio and no speechSynthesis.
  const { byClass } = mountWith({});
  expect(byClass("paj-status").textContent).toBe(NO_NARRATION_NOTE);
  expect(byClass("paj-status").hidden).toBe(false);
  expect(byClass("paj-status").getAttribute("data-sound")).toBe("off");
  expect(byClass("paj-sr").getAttribute("aria-live")).toBe("polite");
});

test("the Play button's own click starts the sound, at once; the Sound button turns it off and on", () => {
  const asked: TrackRequest[] = [];
  let duringClick = false;
  let startedInClick = false;
  const narrator: Narrator = {
    gates: true,
    speak: () => ({ cancel() {} }),
    track(req) {
      asked.push(req);
      if (duringClick) startedInClick = true;
      return { cancel() {}, time: () => null };
    },
  };
  const voiced: Scene[] = [{ title: "V", narration: { sentences: ["Hello there."], audio: { src: "v.mp3", marks: [{ sentence: 0, start: 0, end: 1 }] } }, draw() {} }];
  const { byLabel, byClass, m } = mountWith({ narrator, scenes: voiced });
  expect(asked.length).toBe(0);
  const play = byLabel("Play");
  duringClick = true;
  play.dispatch("click");
  duringClick = false;
  expect(startedInClick).toBe(true);
  expect(byClass("paj-status").getAttribute("data-sound")).toBe("on");
  expect(byClass("paj-sr").getAttribute("aria-live")).toBe("off");
  // While all is well the status says nothing: no line that changes nothing.
  expect([byClass("paj-status").textContent, byClass("paj-status").hidden]).toEqual(["", true]);
  const sound = byClass("paj-sound");
  // An icon button: its name is "Sound", its pressed state says on or off, and its icon changes with it.
  expect([sound.getAttribute("aria-label"), sound.getAttribute("aria-pressed"), sound.getAttribute("data-state"), sound.textContent]).toEqual(["Sound", "true", "on", ""]);
  sound.dispatch("click");
  expect(m.player.view().muted).toBe(true);
  expect([sound.getAttribute("aria-label"), sound.getAttribute("aria-pressed"), sound.getAttribute("data-state")]).toEqual(["Sound", "false", "off"]);
  expect([byClass("paj-status").textContent, byClass("paj-status").hidden]).toEqual(["", true]);
  expect(byClass("paj-sr").getAttribute("aria-live")).toBe("polite");
  sound.dispatch("click");
  expect(asked.length).toBe(2);
});

test("the player can start muted", () => {
  const { m, byClass } = mountWith({ muted: true, narrator: { gates: true, speak: () => ({ cancel() {} }) } });
  expect(m.player.view().muted).toBe(true);
  expect(byClass("paj-sound").getAttribute("aria-pressed")).toBe("false");
});

test("by default a scene without prepared audio plays as captions with a plain note; one with audio is heard", () => {
  // Stands in for an HTMLAudioElement; this test never plays it.
  const audio = { src: "", currentTime: 0, playbackRate: 1, play: () => undefined, pause() {}, addEventListener() {}, removeEventListener() {} };
  const narrator = createAutoNarrator({ makeAudio: () => audio });
  const two: Scene[] = [
    { title: "Made", narration: { sentences: ["Hello there."], audio: { src: "v.mp3", marks: [{ sentence: 0, start: 0, end: 1 }] } }, draw() {} },
    { title: "Not made", narration: ["Nobody has voiced this yet."], draw() {} },
  ];
  const { byClass, m } = mountWith({ narrator, scenes: two });
  const status = byClass("paj-status");
  expect([status.textContent, status.hidden, status.getAttribute("data-narration")]).toEqual(["", true, "made"]);
  m.player.goTo(1);
  expect([status.textContent, status.hidden]).toEqual([NO_NARRATION_NOTE, false]);
  expect([status.getAttribute("data-sound"), status.getAttribute("data-narration")]).toEqual(["off", "none"]);
  // The captions are announced, since no voice reads them.
  expect(byClass("paj-sr").getAttribute("aria-live")).toBe("polite");
});

test("with the browser's speech opted in, a scene without audio has no note", () => {
  const synth = { speak() {}, cancel() {}, getVoices: () => [] };
  const makeUtterance = (text: string) => ({ text }) as unknown as SpeechSynthesisUtterance;
  const narrator = createAutoNarrator({ browserSpeech: true, synth, makeUtterance });
  const { byClass } = mountWith({ narrator });
  expect(byClass("paj-status").textContent).toBe("");
  expect(byClass("paj-status").getAttribute("data-narration")).toBe("made");
});

test("a page that says itself that no narration was made keeps the player's status empty", () => {
  const { byClass } = mountWith({ noteUnmade: false });
  expect([byClass("paj-status").textContent, byClass("paj-status").hidden]).toEqual(["", true]);
  expect(byClass("paj-status").getAttribute("data-narration")).toBe("none");
});

test("a caption draws its sentence through the page; the voice says the spoken words, a screen reader the exact ones", () => {
  const said: string[] = [];
  const narrator: Narrator = { gates: true, speak: (req) => { said.push(req.text); return { cancel() {} }; } };
  const scenes: Scene[] = [{
    title: "Graph",
    narration: { sentences: ["The graph of $y = x^2$."], spoken: ["The graph of y equals x squared."], read: ["The graph of y equals x squared, exactly."] },
    draw() {},
  }];
  const drawn: string[] = [];
  const { byClass, byLabel, root } = mountWith({ narrator, scenes, caption: (s) => { drawn.push(s); return [new FakeDocument().createTextNode("[" + s + "]") as unknown as Node]; } });
  expect(drawn).toEqual(["The graph of $y = x^2$."]);
  expect(byClass("paj-captions").textContent).toContain("[The graph of $y = x^2$.]");
  byLabel("Play").dispatch("click");
  expect(said).toEqual(["The graph of y equals x squared."]);
  const title = root.find((e) => e.tagName === "TITLE");
  expect(title?.textContent).toBe("Graph: The graph of y equals x squared, exactly.");
});

test("without a caption drawer, a caption with mathematics shows its spoken words, never dollar signs", () => {
  const scenes: Scene[] = [{ title: "G", narration: { sentences: ["See $x^2$."], spoken: ["See x squared."] }, draw() {} }];
  const { byClass } = mountWith({ scenes });
  expect(byClass("paj-captions").textContent).toContain("See x squared.");
  expect(byClass("paj-captions").textContent).not.toContain("$");
});

test("a page's chip words and its own element under the controls; the full title stays the chip's tooltip", () => {
  const doc = new FakeDocument();
  const slot = doc.createElement("p");
  slot.setAttribute("class", "page-slot");
  const { root } = mount({ extra: { chipLabel: (_s, i) => String(i + 1) + " short", slot: slot as unknown as HTMLElement } });
  const chip = root.find((e) => e.getAttribute("data-scene") === "1") as FakeElement;
  expect(chip.textContent).toBe("2 short");
  expect(chip.getAttribute("title")).toBe("Two");
  const order = root.children.map((c) => (c as FakeElement).getAttribute("class"));
  expect(order.indexOf("page-slot")).toBe(order.indexOf("paj-controls") + 2);
  expect(order.indexOf("page-slot")).toBeLessThan(order.indexOf("paj-chips"));
});

test("the chip row scrolls only when the chip shown is outside it, and then centres it", () => {
  const row = { left: 0, width: 300, scrollLeft: 0 };
  expect(chipScrollLeft(row, { left: 10, width: 80 })).toBe(null);
  expect(chipScrollLeft(row, { left: 220, width: 80 })).toBe(null);
  // Off to the right: brought to the middle of the row.
  expect(chipScrollLeft(row, { left: 400, width: 80 })).toBe(400 - 110);
  // Off to the left, already scrolled: back, never below 0.
  expect(chipScrollLeft({ left: 0, width: 300, scrollLeft: 500 }, { left: -200, width: 80 })).toBe(500 - 200 - 110);
  expect(chipScrollLeft({ left: 0, width: 300, scrollLeft: 50 }, { left: -40, width: 80 })).toBe(0);
});
