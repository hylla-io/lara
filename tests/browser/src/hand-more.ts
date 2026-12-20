/**
 * "My hand" past the walk and on its pads, at iPad and phone sizes, light and dark: the walk has an
 * end ("See my hand" the one primary action) and goes on by request: "Keep writing" asks line after
 * line from a longer pool (a paragraph wraps onto ruled lines), "Write my own text" turns typed text
 * into prompts, and each line written goes into the hand without being kept as done; a maths x
 * written in the walk is kept under math:x. "Write them" opens the walk on the missing letters. The
 * photo flow is answered by a route with a fixed tracing (no model). The pen's sliders are pressed
 * by keys and kept in the shared writing setting. The pen's pad and a letter's "Erase and redraw"
 * turn by key, by handle and by two fingers, and what is drawn on them turned is kept upright.
 *
 * Run alone: bun src/run.ts --only hand-more [--shots <folder>]
 */
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { DEFAULT_METRICS, fromTraced } from "../../../packages/handstil/src/index.ts";
import { promptText, stored, writeCurrent } from "./hand.ts";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { checkKeyboard } from "./keyboard.ts";
import { contrastAtLeast, noRawWords, primaries, seenTimes, shotName } from "./hand-look.ts";

const SIZES = [
  ["ipad", { width: 1180, height: 820 }, "light"],
  ["phone", { width: 390, height: 844 }, "light"],
  ["ipad-dark", { width: 1180, height: 820 }, "dark"],
  ["phone-dark", { width: 390, height: 844 }, "dark"],
] as const;

/** Where "a" and "b" are written on the photo, in fractions of it. */
const BOXES = [{ x: 0.1, y: 0.1, w: 0.1, h: 0.2 }, { x: 0.4, y: 0.1, w: 0.1, h: 0.2 }];

/** Runs in the page: the photo the person "takes", 1000 by 500, with an a and a b written in its boxes, as PNG in base64. */
function photoPng(boxes: typeof BOXES): string {
  const c = document.createElement("canvas");
  c.width = 1000;
  c.height = 500;
  const g = c.getContext("2d")!;
  g.fillStyle = "#fbfaf7";
  g.fillRect(0, 0, 1000, 500);
  g.fillStyle = "#1b1a18";
  g.font = "90px serif";
  g.textBaseline = "bottom";
  ["a", "b"].forEach((ch, i) => g.fillText(ch, boxes[i]!.x * 1000 + 20, (boxes[i]!.y + boxes[i]!.h) * 500));
  return c.toDataURL("image/png").split(",")[1]!;
}

/** The tracing the server's reader would send for "a b": the server's own shape ({ samples, left }), built by handstil, each with its box. */
function traceReply(): unknown {
  const letter = (c: string, x: number) => ({ char: c, line: 0, box: { x, y: 0.1, width: 0.1, height: 0.2 }, strokes: [[{ x, y: 0.1 }, { x: x + 0.05, y: 0.2 }, { x: x + 0.1, y: 0.3 }, { x: x + 0.02, y: 0.28 }]] });
  const done = fromTraced([letter("a", 0.1), letter("b", 0.4)], { imageSize: { width: 1000, height: 500 }, metrics: DEFAULT_METRICS });
  return { samples: done.samples.map((s) => ({ ...s, box: BOXES[s.index] })), left: [] };
}

/** Every visible control in the part named is at least 44 px each way. */
async function bigEnough(page: Page, scope: string, where: string): Promise<void> {
  const small = await page.evaluate((sel) =>
    [...document.querySelectorAll(sel + " button, " + sel + " textarea, " + sel + " input:not(.sr), " + sel + " [role=slider]")]
      .filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && e.closest("[hidden], [inert]") === null; })
      .filter((e) => { const r = e.getBoundingClientRect(); return r.height < 44 || r.width < 44; })
      .map((e) => e.tagName + ":" + (e.getAttribute("aria-label") ?? e.textContent ?? "").trim().slice(0, 30)), scope);
  assert(small.length === 0, where + ": targets under 44 px: " + small.join(", "));
}

/** Every visible element named lies whole inside the viewport: nothing cut at an edge. */
async function wholeOnScreen(page: Page, selector: string, where: string): Promise<void> {
  const cut = await page.evaluate((sel) =>
    [...document.querySelectorAll(sel)]
      .filter((e) => e.closest("[hidden]") === null)
      .map((e) => ({ e, r: e.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight))
      .map(({ e, r }) => (e.id || e.tagName + ":" + (e.textContent ?? "").trim().slice(0, 20)) + " " + Math.round(r.left) + ".." + Math.round(r.right) + " of " + innerWidth), selector);
  assert(cut.length === 0, where + ": cut off at the screen's edge: " + cut.join(", "));
}

const noSideways = async (page: Page, where: string): Promise<void> => {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert(over === 0, where + ": the page scrolls sideways by " + over + " px");
};

/** Runs in the page: one pointer drawn through the middle of an element, along a line turned by deg degrees. */
function alongTurned(args: { selector: string; deg: number; half: number; id: number; pointerType: "pen" | "touch" }): void {
  const t = document.querySelector(args.selector)!;
  const r = t.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  const a = (args.deg * Math.PI) / 180;
  const ev = (type: string, k: number, buttons: number): boolean =>
    t.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: args.id, pointerType: args.pointerType, isPrimary: true, button: type === "pointermove" ? -1 : 0, buttons, pressure: buttons ? 0.5 : 0, clientX: cx + Math.cos(a) * k, clientY: cy + Math.sin(a) * k }));
  ev("pointerdown", -args.half, 1);
  for (let i = 1; i <= 12; i++) ev("pointermove", -args.half + (2 * args.half * i) / 12, 1);
  ev("pointerup", args.half, 0);
}

/** Runs in the page: two fingers on an element, the second turned round the first by deg degrees, then both lift. */
function twoFingerTwist(args: { selector: string; deg: number; ids: [number, number] }): void {
  const t = document.querySelector(args.selector)!;
  const r = t.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  const half = Math.min(r.width, r.height) * 0.3;
  const ev = (type: string, id: number, x: number, y: number): boolean =>
    t.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: id, pointerType: "touch", isPrimary: id === args.ids[0], button: type === "pointermove" ? -1 : 0, buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : 0.5, width: 20, height: 20, clientX: x, clientY: y }));
  ev("pointerdown", args.ids[0], cx - half, cy);
  ev("pointermove", args.ids[0], cx - half + 4, cy);
  ev("pointerdown", args.ids[1], cx + half, cy);
  for (let i = 1; i <= 8; i++) {
    const a = ((args.deg * Math.PI) / 180) * (i / 8);
    ev("pointermove", args.ids[1], cx - half + Math.cos(a) * half * 2, cy + Math.sin(a) * half * 2);
  }
  const a = (args.deg * Math.PI) / 180;
  ev("pointerup", args.ids[1], cx - half + Math.cos(a) * half * 2, cy + Math.sin(a) * half * 2);
  ev("pointerup", args.ids[0], cx - half + 4, cy);
}

const say = async (page: Page): Promise<string> => (await page.textContent("#walk-say")) ?? "";
const atEnd = async (page: Page): Promise<boolean> => (await page.getAttribute("#walk", "data-end")) !== null;

/** Presses Next until the walk is over, writing each maths prompt with an x in it; resolves the maths prompts written. */
async function walkToEnd(page: Page): Promise<string[]> {
  const written: string[] = [];
  for (let i = 0; i < 90 && !(await atEnd(page)); i++) {
    const before = (await say(page)) + "|" + (await promptText(page));
    const maths = (await page.getAttribute("#walk-text", "class"))?.includes("math") === true;
    if (maths && (await promptText(page)).includes("x")) {
      await writeCurrent(page);
      written.push(await promptText(page));
    }
    await page.click(".walk-next");
    await eventually("the next prompt", async () => (await say(page)) + "|" + (await promptText(page)) !== before);
  }
  assert(await atEnd(page), "the walk never ended: " + (await say(page)));
  return written;
}

export async function handMoreSteps(suite: Suite, browser: Browser, base: string, shots: string): Promise<void> {
  let pointer = 9000;
  for (const [name, viewport, colorScheme] of SIZES) {
    const phone = viewport.width < 600;
    const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2, colorScheme });
    const page = await ctx.newPage();
    const watch = watchPage(page);
    const shot = (what: string, full = false) => page.screenshot({ path: join(shots, shotName(viewport, colorScheme, what)), animations: "disabled", fullPage: full });
    await page.route("**/api/models", (r) => (r.request().method() === "GET" ? r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ jobs: [{ job: "read", title: "Reading your handwriting", routes: [], route: "openrouter", where: "On your Mac, through OpenRouter", model: "qwen/qwen3.8-27b", name: null, price: { kind: "list", words: "$0.10 in, $0.40 out per million tokens" }, sends: "Your writing goes as a picture to Alibaba through OpenRouter.", allowedProviders: [], spend: null }] }) }) : r.fallback()));
    // Each size walks from the start: the first load of the hand has nothing done and nothing written yet
    // (the server keeps one hand for the whole unit, and the size before moved its walk on).
    let fresh = true;
    await page.route("**/api/hand", async (route) => {
      if (route.request().method() !== "GET" || !fresh) return route.fallback();
      fresh = false;
      const res = await route.fetch();
      const body = (await res.json().catch(() => null)) as { progress?: { walk?: Record<string, unknown>; entries?: unknown } } | null;
      if (body?.progress?.walk) body.progress.walk = { ...body.progress.walk, done: [], again: [], zoom: 1, turn: 0 };
      if (body?.progress) body.progress.entries = {};
      await route.fulfill({ response: res, json: body });
    });

    await suite.step("hand more " + name + ": the walk ends with one primary action; a maths x written in it is kept under math:x", async () => {
      await page.goto(base + "/hand.html#walk");
      await page.locator("#walk:not([hidden])").waitFor();
      const maths = await walkToEnd(page);
      assert(maths.length > 0, "no maths prompt with an x was asked");
      await eventually("the maths x kept under math:x", async () => ((await stored(page, base)).progress?.entries?.["math:x"]?.samples?.length ?? 0) > 0, 10_000);
      assert((await page.textContent(".walk-see")) === "See my hand", "the end's action: " + (await page.textContent(".walk-see")));
      await primaries(page, 1, "the end of the walk", "#walk");
      assert(await page.locator(".walk-keep").isVisible(), "no Keep writing at the end");
      assert(await page.locator(".walk-own-open").isVisible(), "no Write my own text at the end");
      assert(!(await page.locator(".walk-keep").evaluate((b) => b.classList.contains("primary"))), "Keep writing is a primary action");
      // The two that go on writing look pressable: a frame of their own.
      const frames = await page.locator(".walk-keep, .walk-own-open").evaluateAll((bs) => bs.map((b) => { const s = getComputedStyle(b); return parseFloat(s.borderTopWidth) >= 1 && !/rgba\(0, 0, 0, 0\)|transparent/.test(s.borderTopColor); }));
      assert(frames.every(Boolean), "a way on at the end does not look like a button");
      // Nothing to write on at the end: no line, no tools, no ✕ beside See my hand; one centred block.
      assert((await page.locator("#walk .walk-line:visible, #walk .toolpill:visible, .walk-close:visible, .walk-next:visible").count()) === 0, "a line, the tools, ✕ or Next show at the end");
      const block = (await page.locator(".walk-done").boundingBox())!;
      assert(Math.abs(block.x + block.width / 2 - viewport.width / 2) < 2, "the end's block is not centred");
      await seenTimes(page, "See my hand", 1, "the end of the walk");
      await seenTimes(page, "Your hand is ready.", 1, "the end of the walk");
      await bigEnough(page, "#walk", "the end of the walk");
      await wholeOnScreen(page, ".walk-done, .walk-done .btn", "the end of the walk");
      await contrastAtLeast(page, ".walk-done-h, .walk-done .btn", "the end of the walk");
      await shot("hand-walk-end");
      await checkKeyboard(page, "the end of the walk " + name);
      noErrors(watch, "walk end " + name);
    });

    await suite.step("hand more " + name + ": Keep writing asks line after line, none twice; a paragraph wraps onto three or four ruled lines (not on a phone); each written line goes into the hand and is not kept as done", async () => {
      const doneBefore = (await stored(page, base)).progress?.walk?.done?.length ?? 0;
      await page.click(".walk-keep");
      await eventually("a line to keep writing", async () => !(await atEnd(page)));
      assert(await page.locator(".walk-keep").isHidden(), "Keep writing still shows on a prompt");
      assert((await page.textContent(".walk-next")) === "Next", "Next reads " + (await page.textContent(".walk-next")));
      assert(await page.locator(".walk-done").isHidden(), "the end's block shows on a prompt");
      const first = await promptText(page);
      const samples = async (): Promise<number> => Object.values((await stored(page, base)).progress?.entries ?? {}).reduce((n, e) => n + (e.samples?.length ?? 0), 0);
      const had = await samples();
      await writeCurrent(page);
      await page.click(".walk-next");
      await eventually("the next line", async () => (await promptText(page)) !== first);
      await eventually("the line went into the hand", async () => (await samples()) > had, 10_000);
      const seen = [first];
      let paragraph = false;
      for (let i = 0; i < 8; i++) {
        // A letter it was unsure of comes first, alone: pass it.
        if (/^Once more/.test(await say(page))) {
          const was = await promptText(page);
          await page.click(".walk-next");
          await eventually("past a letter asked again", async () => (await promptText(page)) !== was);
          continue;
        }
        const now = await promptText(page);
        assert(!seen.includes(now), "a line came twice: " + now);
        seen.push(now);
        if ((await say(page)) === "Write this paragraph") {
          paragraph = true;
          const lines = await page.locator(".walk-line").count();
          assert(lines >= 3 && lines <= 4, "the paragraph is on " + lines + " ruled lines");
          await shot("hand-walk-paragraph");
          break;
        }
        await page.click(".walk-next");
        await eventually("the next line", async () => (await promptText(page)) !== now);
      }
      // On a phone a paragraph would run on over many ruled lines, so it is not asked there.
      assert(paragraph === !phone, (phone ? "a paragraph was asked on a phone: " : "no paragraph in the first lines: ") + seen.join(" | "));
      if (phone) await shot("hand-walk-more");
      const done = (await stored(page, base)).progress?.walk?.done ?? [];
      assert(done.length === doneBefore && !done.some((id) => id.startsWith("more:")), "lines after the walk were kept as done");
      await page.click(".walk-close");
      await page.locator("#walk").waitFor({ state: "hidden" });
      assert(new URL(page.url()).hash === "#hand", "✕ went to " + page.url());
      noErrors(watch, "keep writing " + name);
    });

    await suite.step("hand more " + name + ": Write my own text: typed text becomes prompts, written one by one; Cancel and Escape put it away", async () => {
      await page.goto(base + "/hand.html#walk");
      await page.locator("#walk:not([hidden])").waitFor();
      await eventually("the end", async () => atEnd(page));
      await page.click(".walk-own-open");
      await page.locator("#walk-own:not([hidden])").waitFor();
      assert((await page.getAttribute(".walk-own-open", "aria-expanded")) === "true", "the button does not say its form is open");
      assert(await page.evaluate(() => document.activeElement?.id === "walk-own-say"), "the text box is not focused");
      assert(await page.locator("#walk-own .speech-btn").isVisible(), "no microphone beside the text box");
      await page.getByRole("button", { name: "Cancel" }).click();
      await page.locator("#walk-own").waitFor({ state: "hidden" });
      assert(await page.locator(".walk-keep").isVisible(), "Cancel did not bring the two ways on back");
      await page.click(".walk-own-open");
      await page.locator("#walk-own:not([hidden])").waitFor();
      await page.keyboard.press("Escape");
      await page.locator("#walk-own").waitFor({ state: "hidden" });
      assert(await page.locator("#walk:not([hidden])").isVisible(), "Escape in the form left the walk");
      await page.click(".walk-own-open");
      await page.getByRole("button", { name: "Write it" }).click();
      await eventually("asked for words", async () => /a few words/.test((await page.textContent(".walk-own-status")) ?? ""));
      await page.fill("#walk-own-say", "Big dogs nap.   Cats hop!");
      assert(!/a few words/.test((await page.textContent(".walk-own-status")) ?? ""), "the ask for words stayed once words were typed");
      const over = await page.locator("#walk").evaluate((w) => ({ left: w.scrollLeft, over: w.scrollWidth - w.clientWidth, form: document.querySelector("#walk-own")!.getBoundingClientRect().right - innerWidth }));
      assert(over.left === 0 && over.over <= 0 && over.form <= 0, "the form runs off the screen: " + JSON.stringify(over));
      // The box and each of its controls whole on the screen, left and right edges too (a phone is 390 px wide).
      await wholeOnScreen(page, "#walk-own, #walk-own textarea, #walk-own button", "your own text");
      await bigEnough(page, "#walk", "your own text");
      await shot("hand-walk-own");
      await page.getByRole("button", { name: "Write it" }).click();
      await eventually("the first of your own", async () => (await promptText(page)) === "Big dogs nap.");
      assert((await say(page)) === "Your own text · 1 of 2", "it says " + (await say(page)));
      // A three-word prompt is one line, on a phone too: one ruled line, and its words on one line above it.
      const shape = await page.evaluate(() => {
        const t = document.querySelector("#walk-text")!;
        const cs = getComputedStyle(t);
        const lh = Number.parseFloat(cs.lineHeight) || Number.parseFloat(cs.fontSize) * 1.3;
        return { ruled: document.querySelectorAll(".walk-line").length, rows: Math.round(t.getBoundingClientRect().height / lh) };
      });
      assert(shape.ruled === 1 && shape.rows === 1, "a three-word prompt is not one line: " + JSON.stringify(shape));
      await writeCurrent(page);
      await page.click(".walk-next");
      await eventually("the second of your own", async () => (await promptText(page)) === "Cats hop!" || /^Once more/.test(await say(page)));
      while (!(await atEnd(page))) {
        const was = (await say(page)) + (await promptText(page));
        await page.click(".walk-next");
        await eventually("on", async () => (await say(page)) + (await promptText(page)) !== was);
      }
      assert(await page.locator(".walk-keep").isVisible(), "the end does not offer more after your own text");
      await page.click(".walk-see");
      await page.locator("#walk").waitFor({ state: "hidden" });
      assert(new URL(page.url()).hash === "#hand", "See my hand went to " + page.url());
      noErrors(watch, "own text " + name);
    });

    await suite.step("hand more " + name + ": Write them opens the walk on the letters not written yet", async () => {
      await page.locator(".hand-missing:not([hidden])").waitFor();
      const missing = ((await page.textContent(".hand-missing p")) ?? "").replace("Not written yet: ", "").split(" ");
      await page.locator(".hand-missing .btn").click();
      await page.locator("#walk:not([hidden])").waitFor();
      const asked = await promptText(page);
      assert(missing.length > 0 && asked === [missing[0], missing[0], missing[0]].join(" "), "the walk asks for " + asked + ", not " + missing[0]);
      await page.click(".walk-close");
      await page.locator("#walk").waitFor({ state: "hidden" });
      noErrors(watch, "write them " + name);
    });

    await suite.step("hand more " + name + ": from a photo: take or choose one, trace the letters, accept one, add it to the hand", async () => {
      await page.goto(base + "/hand.html#hand");
      await page.route("**/api/hand/trace", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(traceReply()) }));
      const part = page.locator("#photo-part");
      await part.locator("summary").click();
      // What the photo goes to is said once, by the model's name in words, before the photo is taken.
      await eventually("the reader named", async () => /Qwen/.test((await page.textContent("#photo-part .sends-line")) ?? ""));
      await page.setInputFiles("#photo-file", { name: "page.png", mimeType: "image/png", buffer: Buffer.from(await page.evaluate(photoPng, BOXES), "base64") });
      await page.locator("#photo-next:not([hidden])").waitFor();
      assert(/Photo ready/.test((await page.textContent("#photo-status")) ?? ""), "the status: " + (await page.textContent("#photo-status")));
      // The photo is shown at a size to see, never a speck.
      const photo = (await page.locator("#photo-img").boundingBox())!;
      assert(photo.width >= 200, "the photo shows " + photo.width.toFixed(0) + " px wide");
      await page.fill("#photo-expect", "a b");
      await page.getByRole("button", { name: "Trace the letters" }).click();
      await eventually("two letters listed", async () => (await page.locator("#photo-letters li").count()) === 2);
      // Each letter is shown as it is on the photo: a crop with ink in it.
      const inked = await page.locator("#photo-letters .letter-crop").evaluateAll((cs) => (cs as HTMLCanvasElement[]).map((c) => { const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i]! < 100) n++; return n; }));
      assert(inked.length === 2 && inked.every((n) => n > 40), "the letters' crops are blank: " + inked.join(", "));
      const had = (await stored(page, base)).progress?.entries?.["a"]?.samples?.length ?? 0;
      await page.locator("#photo-letters li").first().getByRole("button", { name: "Accept" }).click();
      await eventually("accepted", async () => (await page.getAttribute("#photo-add", "aria-disabled")) === "false");
      await page.locator("#photo-letters li").nth(1).getByRole("button", { name: "Reject" }).click();
      // Each choice is said by an icon and a word in its row, not by a faint fill alone; one status line; Add the one primary action, counting.
      assert((await page.locator("#photo-letters li").first().locator(".traced-state").innerText()).trim() === "Accepted", "the accepted row does not say so");
      assert((await page.locator("#photo-letters li").nth(1).locator(".traced-state").innerText()).trim() === "Rejected", "the rejected row does not say so");
      assert((await page.locator("#photo-letters .traced-state svg").count()) === 2, "a state has no icon");
      assert((await page.locator("#photo-part [role=status]").count()) === 1, "more than one status line");
      await seenTimes(page, /accepted, \d+ rejected/, 0, "from a photo");
      await primaries(page, 1, "from a photo");
      assert((await page.textContent("#photo-add")) === "Add 1 letter to your hand", "Add reads " + (await page.textContent("#photo-add")));
      await noRawWords(page, "from a photo");
      await contrastAtLeast(page, "#photo-part .small, #photo-part .muted, #photo-part .sends-line, #photo-part .traced-state, #photo-part b", "from a photo");
      await bigEnough(page, "#photo-part", "from a photo");
      await shot("hand-photo", true);
      await page.getByRole("button", { name: "Add 1 letter to your hand" }).click();
      await eventually("the photo's a kept in the hand", async () => ((await stored(page, base)).progress?.entries?.["a"]?.samples?.length ?? 0) > had, 10_000);
      await page.unroute("**/api/hand/trace");
      noErrors(watch, "photo " + name);
    });

    await suite.step("hand more " + name + ": Pen and tip: Steady the line and Draw a little ahead, by keys, are kept in the shared writing setting", async () => {
      await page.goto(base + "/hand.html#pen");
      await page.locator(".pen-pad").waitFor();
      const writing = async (): Promise<{ steady?: number; predict?: boolean }> => ((await (await page.request.get(base + "/api/settings")).json()) as { writing?: { pen?: { steady?: number; predict?: boolean } } }).writing?.pen ?? {};
      const s0 = Number(await page.inputValue("#pen-steady"));
      await page.focus("#pen-steady");
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowRight");
      const s1 = Number(await page.inputValue("#pen-steady"));
      assert(Math.abs(s1 - Math.min(1, s0 + 0.1)) < 1e-6, "the slider went from " + s0 + " to " + s1);
      await eventually("the steadiness kept for every device", async () => Math.abs(((await writing()).steady ?? -1) - s1) < 1e-6, 10_000);
      const ahead = page.locator("#pen-ahead");
      const was = (await ahead.getAttribute("aria-checked")) === "true";
      await ahead.focus();
      await page.keyboard.press("Space");
      await eventually("drawing ahead switched", async () => (await ahead.getAttribute("aria-checked")) === String(!was));
      await eventually("drawing ahead kept for every device", async () => (await writing()).predict === !was, 10_000);
      await page.reload();
      await page.locator(".pen-pad").waitFor();
      await eventually("kept after a reload", async () => Math.abs(Number(await page.inputValue("#pen-steady")) - s1) < 1e-6 && (await ahead.getAttribute("aria-checked")) === String(!was));
      await ahead.focus();
      await page.keyboard.press("Space");
      await eventually("drawing ahead back", async () => (await writing()).predict === was, 10_000);
      noErrors(watch, "pen sliders " + name);
    });

    await suite.step("hand more " + name + ": the pen's pad turns by key, by its handle and by two fingers; a line drawn on it turned is kept upright", async () => {
      const handle = page.locator("#pen .pad-handle");
      const turned = async (): Promise<number> => Number(await handle.getAttribute("aria-valuenow"));
      await page.locator('#pen .tip[data-tip="pen"]').focus();
      await page.keyboard.press("]");
      await eventually("] turns the pad", async () => (await turned()) === 5);
      await page.keyboard.press("[");
      await page.keyboard.press("[");
      await eventually("[ turns it back", async () => (await turned()) === -5);
      await page.keyboard.press("\\");
      await eventually("\\ stands it upright", async () => (await turned()) === 0);
      await handle.focus();
      for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowRight");
      await eventually("the handle turned it to 30°", async () => (await turned()) === 30);
      assert(/rotate\(30deg\)/.test((await page.locator("#pen .pad-sheet").getAttribute("style")) ?? ""), "the pad's sheet is not turned");
      await eventually("the turn kept with the hand", async () => Math.abs(((await stored(page, base)).progress?.walk?.turn ?? 0) - Math.PI / 6) < 1e-3, 10_000);
      const paths = (): Promise<number> => page.locator("#pen .pen-pad path").count();
      const n0 = await paths();
      await page.evaluate(alongTurned, { selector: "#pen .pen-pad", deg: 30, half: phone ? 70 : 110, id: ++pointer, pointerType: "pen" as const });
      await eventually("the pad drew", async () => (await paths()) === n0 + 1);
      const box = await page.locator("#pen .pen-pad path").last().evaluate((p) => { const b = (p as SVGGraphicsElement).getBBox(); return { w: b.width, h: b.height }; });
      assert(box.w > (phone ? 100 : 180) && box.h < 16, "the line along the turned pad is not kept upright: " + JSON.stringify(box));
      await bigEnough(page, "#pen", "the turned pad");
      await noSideways(page, "the turned pad");
      await page.locator("#pen .pen-pad").scrollIntoViewIfNeeded();
      await shot("hand-pen-turned");
      await page.getByRole("button", { name: "Upright" }).click();
      await eventually("upright", async () => (await turned()) === 0);
      await page.evaluate(twoFingerTwist, { selector: "#pen .pen-pad", deg: 40, ids: [++pointer, ++pointer] as [number, number] });
      const t = await turned();
      assert(t > 20 && t < 45, "two fingers did not turn the pad: " + t);
      assert((await paths()) === n0 + 1, "the twist drew on the pad");
      await page.getByRole("button", { name: "Upright" }).click();
      await eventually("upright again, and kept", async () => (await turned()) === 0 && (await stored(page, base)).progress?.walk?.turn === 0, 10_000);
      await page.getByRole("button", { name: "Clear" }).click();
      await checkKeyboard(page, "pen pad " + name);
      noErrors(watch, "pen pad " + name);
    });

    await suite.step("hand more " + name + ": a letter's Erase and redraw turns by key, by its handle and by two fingers; a line drawn on it turned is kept upright", async () => {
      await page.goto(base + "/hand.html#hand");
      await page.locator(".glyph-chip").first().waitFor();
      const letter = (await page.locator(".glyph-chip").first().textContent()) ?? "";
      await page.locator(".glyph-chip").first().click();
      await eventually("the letter", async () => (await page.textContent("#place-h")) === "Your " + letter);
      assert((await page.locator(".hand-letter .pad-handle:visible").count()) === 0, "the turn handle shows while the shape is only seen");
      await page.getByRole("button", { name: "Erase and redraw" }).click();
      await page.locator(".glyph-redraw:not([hidden])").waitFor();
      const handle = page.locator(".hand-letter .pad-handle");
      const turned = async (): Promise<number> => Number(await handle.getAttribute("aria-valuenow"));
      await page.getByRole("button", { name: "Pen", exact: true }).focus();
      await page.keyboard.press("]");
      await eventually("] turns the letter", async () => (await turned()) === 5);
      await page.keyboard.press("\\");
      await eventually("\\ stands it upright", async () => (await turned()) === 0);
      // Two fingers twist it; what the first finger began to rub out is taken back.
      await page.evaluate(twoFingerTwist, { selector: ".glyph-stage", deg: 40, ids: [++pointer, ++pointer] as [number, number] });
      const t = await turned();
      assert(t > 20 && t < 45, "two fingers did not turn the letter: " + t);
      assert((await page.locator(".glyph-rub circle").count()) === 0, "the twist rubbed out");
      await page.getByRole("button", { name: "Upright" }).click();
      await eventually("upright", async () => (await turned()) === 0);
      await handle.focus();
      for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowRight");
      await eventually("the handle turned it to 30°", async () => (await turned()) === 30);
      assert(/rotate\(30deg\)/.test((await page.locator(".glyph-fig").getAttribute("style")) ?? ""), "the figure is not turned");
      await page.getByRole("button", { name: "Pen", exact: true }).click();
      await page.evaluate(alongTurned, { selector: ".glyph-stage", deg: 30, half: phone ? 60 : 90, id: ++pointer, pointerType: "pen" as const });
      assert((await page.locator(".glyph-drawn path").count()) === 1, "the redrawn part is not drawn");
      await bigEnough(page, ".hand-letter", "the turned letter");
      await noSideways(page, "the turned letter");
      await page.locator(".glyph-stage").scrollIntoViewIfNeeded();
      await shot("hand-letter-turned");
      await page.getByRole("button", { name: "Use this" }).click();
      type Drawn = { drawn?: { x: number; y: number }[][] };
      let line: { x: number; y: number }[] = [];
      await eventually("the drawn part kept", async () => {
        const list = ((await stored(page, base)).progress?.walk?.patches?.[letter] ?? []) as Drawn[];
        line = list.flatMap((p) => p.drawn ?? []).at(-1) ?? [];
        return line.length > 2;
      }, 10_000);
      const xs = line.map((q) => q.x);
      const ys = line.map((q) => q.y);
      const dx = Math.max(...xs) - Math.min(...xs);
      const dy = Math.max(...ys) - Math.min(...ys);
      assert(dx > 0.2 && dy < dx * 0.08, "the line along the turned letter is not kept upright: " + dx.toFixed(3) + " across, " + dy.toFixed(3) + " down");
      assert((await page.locator(".glyph-fig").getAttribute("style")) === null, "the shape is not upright again once drawn");
      noErrors(watch, "letter pad " + name);
    });

    await ctx.close();
  }
}
