import { expect, test } from "bun:test";
import { PAGE_JS } from "./page.ts";
import { BLOCKED } from "./sound.ts";
import { FakeEl, fakeRow } from "./testing/fake-dom.ts";

class FakePlayer extends FakeEl {
  src = "";
  paused = true;
  ended = false;
  currentTime = 0;
  duration = Number.NaN;
  error: { code: number } | null = null;
  plays: string[] = [];
  refuse: (src: string) => string | null = () => null;
  play() {
    this.plays.push(this.src);
    const name = this.refuse(this.src);
    // A refused play leaves the element paused, as a browser does.
    this.paused = name !== null;
    return name === null ? Promise.resolve() : Promise.reject(Object.assign(new Error(name), { name }));
  }
  pause() {
    this.paused = true;
  }
}

const button = (action: string, voice: string, name: string) =>
  new FakeEl("BUTTON", { "data-action": action, "data-voice": voice, "data-name": name, "data-model": "Kokoro" });

/** Runs the chooser's page script on a fake page: the dock, the pinned voice, the chips and the list. */
function run(options: { refuse?: (src: string) => string | null; head?: number } = {}) {
  const doc = new FakeEl("HTML");
  const el = (tag: string, id: string, attrs: Record<string, string> = {}) => new FakeEl(tag, { id, ...attrs });
  const player = new FakePlayer("AUDIO", { id: "player" });
  if (options.refuse) player.refuse = options.refuse;
  const toggle = el("BUTTON", "dock-toggle").append(new FakeEl("SPAN"));
  toggle.disabled = true;
  const status = el("P", "status");
  const dockVoice = el("SPAN", "dock-voice");
  const dockModel = el("SPAN", "dock-model");
  const bar = el("I", "dock-bar");
  const text = el("TEXTAREA", "text");
  text.value = "Hello.";
  const speed = el("SELECT", "speed");
  speed.value = "1";
  const heart = button("play", "kokoro:af_heart", "af_heart");
  const george = button("play", "kokoro:bm_george", "bm_george");
  const chooseGeorge = button("choose", "kokoro:bm_george", "bm_george");
  // af_heart is his voice, pinned above the list; the list holds the others, in order.
  const pin = el("UL", "pin").append(fakeRow("kokoro:af_heart", "en-us rec", 0, [heart]));
  const list = el("UL", "list").append(
    fakeRow("kokoro:bm_george", "en-gb rec", 1, [george, chooseGeorge]),
    fakeRow("kokoro:am_adam", "en-us", 2),
    fakeRow("mac:Thomas", "other mac", 3),
  );
  const chips = ["rec", "en-us", "en-gb", "other", "mac", "all"].map((k) =>
    new FakeEl("BUTTON", { "data-filter-key": k, "aria-pressed": String(k === "rec") }).append(new FakeEl("SPAN", { "data-count": k })),
  );
  const current = el("P", "current");
  const voices = el("DIV", "voices").append(current, pin, ...chips, list);
  doc.append(el("SECTION", "dock").append(toggle, dockVoice, dockModel, status, player, bar), text, speed, el("BUTTON", "reset"), voices);
  const document = Object.assign(doc, {
    getElementById: (id: string) => doc.querySelector("#" + id),
    createElement: (tag: string) => new FakeEl(tag.toUpperCase()),
  });
  const posts: { path: string; resolve: (r: Response) => void }[] = [];
  const fetchFake = (path: string, init?: { method?: string }) => {
    if (init?.method === "HEAD") return Promise.resolve(new Response(null, { status: options.head ?? 200 }));
    return new Promise<Response>((resolve) => posts.push({ path, resolve }));
  };
  const scrolls: string[] = [];
  const window = { matchMedia: () => ({ matches: true }), scrollTo: () => scrolls.push("scrollTo") };
  new Function("document", "window", "fetch", "Element", PAGE_JS)(document, window, fetchFake, FakeEl);
  const click = (target: FakeEl) => voices.fire("click", { target });
  const answer = async (body: unknown) => {
    posts.shift()?.resolve(new Response(JSON.stringify(body), { status: 200 }));
    for (let i = 0; i < 5; i += 1) await new Promise((r) => setTimeout(r, 0));
  };
  /** Every call that would move the scroll position or focus, on any element of the page. */
  const moves = () => [...scrolls, ...doc.all().flatMap((e) => e.moves)];
  const shown = () => list.children.filter((r) => !r.hidden).map((r) => r.getAttribute("data-voice"));
  const count = (k: string) => chips.find((c) => c.getAttribute("data-filter-key") === k)?.children[0]?.textContent;
  return { doc, player, status, toggle, dockVoice, dockModel, bar, heart, george, chooseGeorge, chips, pin, list, current, click, answer, posts, moves, shown, count };
}

test("Play starts the player on silence inside the click, before the sample request answers, then plays the clip on it", async () => {
  const t = run();
  t.click(t.heart);
  expect(t.player.plays).toEqual(["/silence.wav"]);
  expect(t.posts.length).toBe(1);
  await t.answer({ audio: "/audio/a.m4a" });
  expect(t.player.plays).toEqual(["/silence.wav", "/audio/a.m4a"]);
  t.player.fire("playing");
  expect(t.status.textContent).toBe("Playing af_heart.");
});

test("pressing a voice never scrolls and never moves focus: it marks its rows in place and names it in the dock", async () => {
  const t = run();
  t.click(t.heart);
  await t.answer({ audio: "/audio/a.m4a" });
  t.click(t.george);
  await t.answer({ audio: "/audio/b.m4a" });
  // The cause of the jump to the top was player.scrollIntoView(...) on every press (page.ts PAGE_JS); it is gone.
  expect(t.moves()).toEqual([]);
  expect(PAGE_JS).not.toContain("scrollIntoView");
  const playing = t.doc.querySelectorAll(".v-row.is-playing").map((r) => [r.getAttribute("data-voice"), r.getAttribute("aria-current")]);
  expect(playing).toEqual([["kokoro:bm_george", "true"]]);
  // The name and the model are apart, so a narrow screen shows the name whole and leaves the model out.
  expect([t.dockVoice.textContent, t.dockModel.textContent, t.toggle.disabled]).toEqual(["bm_george", ", Kokoro", false]);
  // One element plays every voice: the newer press replaced the clip on it.
  expect(t.player.src).toBe("/audio/b.m4a");
});

test("a refused play says so in plain words, moves nothing, and the dock's play button plays it inside its own tap", async () => {
  let refuse = true;
  const t = run({ refuse: (src) => (src === "/audio/a.m4a" && refuse ? "NotAllowedError" : null) });
  t.click(t.heart);
  await t.answer({ audio: "/audio/a.m4a" });
  expect([t.status.textContent, t.moves()]).toEqual([BLOCKED, []]);
  refuse = false;
  t.toggle.fire("click");
  expect(t.player.plays.at(-1)).toBe("/audio/a.m4a");
  t.player.fire("play");
  expect(t.toggle.getAttribute("aria-label")).toBe("Pause");
  t.toggle.fire("click");
  t.player.fire("pause");
  expect([t.player.paused, t.toggle.getAttribute("aria-label")]).toEqual([true, "Play"]);
});

test("a clip that does not load says why, with the server's status", async () => {
  const t = run({ head: 404 });
  t.click(t.heart);
  await t.answer({ audio: "/audio/a.m4a" });
  t.player.error = { code: 4 };
  t.player.fire("error");
  for (let i = 0; i < 5; i += 1) await new Promise((r) => setTimeout(r, 0));
  expect(t.status.textContent).toBe("The clip could not be loaded: HTTP 404.");
});

test("a filter chip shows only its rows of the list, never hides the pinned voice, and leaves the player and the scroll alone", async () => {
  const t = run();
  t.click(t.heart);
  await t.answer({ audio: "/audio/a.m4a" });
  t.click(t.chips[1]!);
  expect(t.shown()).toEqual(["kokoro:am_adam"]);
  expect(t.pin.children.map((r) => [r.getAttribute("data-voice"), r.hidden])).toEqual([["kokoro:af_heart", false]]);
  expect(t.chips.map((c) => c.getAttribute("aria-pressed"))).toEqual(["false", "true", "false", "false", "false", "false"]);
  expect([t.player.src, t.player.plays.length, t.moves()]).toEqual(["/audio/a.m4a", 2, []]);
  t.click(t.chips[5]!);
  expect(t.shown()).toEqual(["kokoro:bm_george", "kokoro:am_adam", "mac:Thomas"]);
  t.click(t.chips[0]!);
  expect(t.shown()).toEqual(["kokoro:bm_george"]);
});

test("choosing pins the voice above the list and puts the one before back in its place: each voice once, counts true", async () => {
  const t = run();
  t.click(t.chips[1]!);
  t.click(t.chooseGeorge);
  expect(t.posts[0]?.path).toBe("/api/choose");
  await t.answer({ message: "Chosen voice: bm_george." });
  expect(t.current.textContent).toBe("Chosen voice: bm_george.");
  expect(t.pin.children.map((r) => r.getAttribute("data-voice"))).toEqual(["kokoro:bm_george"]);
  // af_heart is back at the head of the list (its order is 0), and the chip that is on still filters it.
  expect(t.list.children.map((r) => [r.getAttribute("data-voice"), r.hidden])).toEqual([
    ["kokoro:af_heart", false],
    ["kokoro:am_adam", false],
    ["mac:Thomas", true],
  ]);
  expect(["rec", "en-us", "en-gb", "other", "mac", "all"].map(t.count)).toEqual(["1", "2", "0", "1", "1", "3"]);
  expect(t.moves()).toEqual([]);
});
