/**
 * My hand and Explainers on the app shell, at iPad and phone sizes, light and dark: every control of
 * the hand's pages is pressed and must change something, the page never scrolls sideways, every
 * target is 44 px, and the console stays clean. The agent that turns words into tweaks and the photo
 * tracing are answered by routes with fixed replies, so no model is asked. Screenshots go to the
 * suite's folder.
 */
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { onTheLine, promptText, stored, writeCurrent } from "./hand.ts";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { openExamples } from "./paj.ts";
import { checkKeyboard } from "./keyboard.ts";
import { contrastAtLeast, noOverlap, noRawWords, noRingOnFocusedHeading, primaries, seenTimes, shotName } from "./look.ts";

const SIZES = [
  ["ipad", { width: 1180, height: 820 }, "light"],
  ["phone", { width: 390, height: 844 }, "light"],
  ["ipad-dark", { width: 1180, height: 820 }, "dark"],
  ["phone-dark", { width: 390, height: 844 }, "dark"],
] as const;

const TWEAKS = {
  explain: "The letter is a little wider now, and words sit further apart.",
  tweaks: [{ glyph: "LETTER", tweak: "wider", steps: 1 }, { glyph: null, tweak: "word-gap", steps: 1 }],
  cost: { usd: 0.0123, calls: 1, unknownCalls: 0, kind: "reported" },
};

/** The Mac's models as Settings shows them, for the two boxes that send: the agent on the page and the reader. */
const MODELS = {
  jobs: ["agent", "read"].map((job) => ({
    job,
    title: job === "agent" ? "The agent on the page" : "Reading your handwriting",
    routes: [],
    route: "openrouter",
    where: "On your Mac, through OpenRouter",
    model: job === "agent" ? "anthropic/claude-sonnet-5.6" : "qwen/qwen3.8-27b",
    name: job === "agent" ? "Claude Sonnet 5.6" : null,
    price: { kind: "list", words: "$3 in, $15 out per million tokens", checked: "2026-12-01" },
    sends: job === "agent" ? "Your words and your hand's shapes go to Anthropic through OpenRouter." : "Your writing goes as a picture to Alibaba through OpenRouter.",
    allowedProviders: [],
    spend: null,
    saved: true,
    applies: "now",
    editable: true,
  })),
};

/** Text that must read on its ground on every hand page. */
const READ = ".small, .muted, .lede, .eyebrow, .hand-slider label, .num, .sends-line, .row .t span, .traced-state, .walk-say";

const noSideways = async (page: Page, where: string): Promise<void> => {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert(over === 0, where + ": the page scrolls sideways by " + over + " px");
};

/** Every visible control is at least 44 px each way (a visually hidden file input is reached through its label). */
const bigEnough = async (page: Page, where: string): Promise<void> => {
  const small = await page.evaluate(() =>
    [...document.querySelectorAll("button, a[href], select, textarea, summary, input:not([type=checkbox]):not([type=radio]):not(.sr)")]
      .filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && e.closest("[hidden], [inert]") === null; })
      .filter((e) => !e.closest(".crumbs, .skip"))
      .filter((e) => { const r = e.getBoundingClientRect(); return r.height < 44 || r.width < 44; })
      .map((e) => e.tagName + ":" + (e.getAttribute("aria-label") ?? e.textContent ?? "").trim().slice(0, 30)),
  );
  assert(small.length === 0, where + ": targets under 44 px: " + small.join(", "));
};

const changed = async (what: string, read: () => Promise<string>, act: () => Promise<unknown>): Promise<void> => {
  const before = await read();
  await act();
  await eventually(what, async () => (await read()) !== before);
};

/** Runs in the page: a drag of one pointer across an element, in its fractions. */
function drag(args: { selector: string; pointerType: "mouse" | "pen"; id: number; from: readonly number[]; to: readonly number[] }): void {
  const t = document.querySelector(args.selector)!;
  const r = t.getBoundingClientRect();
  const at = (f: readonly number[]) => ({ clientX: r.left + r.width * f[0]!, clientY: r.top + r.height * f[1]! });
  const ev = (type: string, f: readonly number[], buttons: number) =>
    t.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: args.id, pointerType: args.pointerType, isPrimary: true, button: type === "pointermove" ? -1 : 0, buttons, pressure: buttons ? 0.5 : 0, ...at(f) }));
  ev("pointerdown", args.from, 1);
  for (let i = 1; i <= 8; i++) ev("pointermove", [args.from[0]! + ((args.to[0]! - args.from[0]!) * i) / 8, args.from[1]! + ((args.to[1]! - args.from[1]!) * i) / 8], 1);
  ev("pointerup", args.to, 0);
}

export async function handPagesSteps(suite: Suite, browser: Browser, base: string, shots: string, options: { explainers?: boolean } = {}): Promise<void> {
  for (const [name, viewport, colorScheme] of SIZES) {
    const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2, colorScheme });
    const page = await ctx.newPage();
    const watch = watchPage(page);
    const shot = (what: string, full = true) => page.screenshot({ path: join(shots, shotName(viewport, colorScheme, what)), animations: "disabled", fullPage: full });
    await page.route("**/api/models", (r) => (r.request().method() === "GET" ? r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(MODELS) }) : r.fallback()));
    const h1 = async (): Promise<string> => (await page.textContent("#place-h")) ?? "";

    await suite.step("hand " + name + ": the start: one action and three rows; which hand and all caps are not repeated there", async () => {
      await page.goto(base + "/hand.html");
      await eventually("the gist", async () => !((await page.textContent("#start-gist")) ?? "").startsWith("Loading"));
      await page.waitForLoadState("networkidle");
      assert((await page.locator(".btn.primary:visible").count()) === 1, "the start has more or less than one primary action");
      assert((await page.locator("#start [data-all-caps], #start [data-handed]").count()) === 0, "which hand or all caps is on the start as well as in the hand's settings");
      await noSideways(page, "hand start");
      await bigEnough(page, "hand start");
      await shot("hand-start");
      // Plain Lära on the start: handstil is named only over the one letter open.
      assert(!(await page.locator("#start").innerText()).includes("handstil"), "the start names handstil");
      await noRawWords(page, "hand start");
      await contrastAtLeast(page, READ, "hand start");
      await checkKeyboard(page, "hand start " + name);
      for (const [href, heading] of [["#hand", "Letters"], ["#try", "Try it"], ["#pen", "Pen and tip"]] as const) {
        await page.click('#start a.row[href="' + href + '"]');
        await eventually(heading, async () => (await h1()) === heading);
        assert((await page.locator(".bar .crumbs").innerText()).includes("My hand"), "the trail lost its way up");
        // One name for each place: the trail never says it twice (My hand › Letters, not My hand › Your hand).
        const crumbs = (await page.locator(".bar .crumbs").innerText()).split(/\s*›\s*|\n/).map((s) => s.trim()).filter((s) => s !== "");
        assert(new Set(crumbs).size === crumbs.length && !crumbs.includes("Your hand"), "the trail: " + crumbs.join(" › "));
        // On a phone the step up reads as Back: a ‹ before My hand, and no › between it and the page.
        if (name.startsWith("phone")) {
          const marks = await page.locator(".bar .crumbs li").evaluateAll((ls) => ls.map((l) => [getComputedStyle(l, "::before").content, getComputedStyle(l.querySelector("a") ?? l, "::before").content]));
          assert(marks[0]![1]!.includes("\u2039") && marks.every(([sep]) => !sep!.includes("\u203a")), "the phone's trail: " + JSON.stringify(marks));
        }
        // The page put its focus on the heading, for a screen reader: no ring shows on it.
        await noRingOnFocusedHeading(page, "#place-h", heading);
        await page.goBack();
        await page.locator("#start:not([hidden])").waitFor();
      }
      noErrors(watch, "hand start " + name);
    });

    await suite.step("hand " + name + ": Settings for your hand: which hand is kept; all caps asks for capitals, then small capitals, and is kept as hand.allCaps", async () => {
      // Which hand and all caps are set once, in Settings for your hand.
      await page.goto(base + "/hand.html#hand");
      const settings = page.locator("details.more", { hasText: "Settings for your hand" });
      await settings.locator("summary").click();
      await eventually("the hand's settings open", async () => (await settings.getAttribute("open")) !== null);
      const left = page.locator('#place [data-handed="left"]');
      const right = page.locator('#place [data-handed="right"]');
      await left.click();
      await eventually("left hand kept", async () => (await left.getAttribute("aria-pressed")) === "true" && (await stored(page, base)).progress?.walk?.setup?.handed === "left", 10_000);
      await right.click();
      await eventually("right hand kept", async () => (await right.getAttribute("aria-pressed")) === "true" && (await stored(page, base)).progress?.walk?.setup?.handed === "right", 10_000);
      const sw = page.locator("#place [data-all-caps]");
      if ((await sw.getAttribute("aria-checked")) !== "true") await sw.click();
      await eventually("all caps on", async () => (await sw.getAttribute("aria-checked")) === "true");
      assert((await page.evaluate(() => localStorage.getItem("hand.allCaps"))) === "true", "hand.allCaps is not kept");
      // Up to the start by the trail, and train from there.
      await page.locator(".bar .crumbs a", { hasText: "My hand" }).click();
      await page.locator("#start:not([hidden])").waitFor();
      await page.click("#start-train");
      await page.locator("#walk:not([hidden])").waitFor();
      // A letter chosen earlier to write again comes first; Next on nothing passes it.
      while (/^Once more/.test((await page.textContent("#walk-say")) ?? "")) await changed("past a letter asked again", () => promptText(page), () => page.click(".walk-next"));
      const first = await promptText(page);
      assert(/^[A-Z ]+$/.test(first), "all caps first asks for " + first);
      await shot("hand-walk-caps", false);
      await page.click(".walk-close");
      await page.locator("#walk").waitFor({ state: "hidden" });
      await eventually("the record says all caps", async () => (await stored(page, base)).progress?.walk?.setup?.allCaps === true, 10_000);
      if ((await settings.getAttribute("open")) === null) await settings.locator("summary").click();
      const sw2 = page.locator("#place [data-all-caps]");
      await sw2.click();
      await eventually("all caps off", async () => (await sw2.getAttribute("aria-checked")) === "false");
      assert((await page.evaluate(() => localStorage.getItem("hand.allCaps"))) === "false", "hand.allCaps is not turned off");
      noErrors(watch, "all caps " + name);
    });

    await suite.step("hand " + name + ": the walk fills the screen; a word is written and taken in", async () => {
      await page.goto(base + "/hand.html#walk");
      await page.locator("#walk:not([hidden])").waitFor();
      await shot("hand-walk-empty", false);
      await writeCurrent(page);
      // The ink shows where it was written: on the line.
      const seen = await page.evaluate(() => {
        const base = document.querySelector("#walk .walk-base")!.getBoundingClientRect();
        const x = document.querySelector("#walk .walk-x")!.getBoundingClientRect();
        const ink = [...document.querySelectorAll("#walk .walk-ink path")].map((q) => q.getBoundingClientRect());
        return { base: base.top, xh: base.top - x.top, top: Math.min(...ink.map((r) => r.top)), bottom: Math.max(...ink.map((r) => r.bottom)) };
      });
      assert(seen.xh > 10 && seen.bottom > seen.base - seen.xh && seen.bottom < seen.base + seen.xh * 1.2, "the ink is not on the line: " + JSON.stringify(seen));
      await bigEnough(page, "the walk");
      await noSideways(page, "the walk");
      // The prompt's band is its own: no ink, no tool and no button lies over it.
      await noOverlap(page, ".walk-top", ".walk-ink path, #walk .toolpill, .walk-controls, .walk-pops > :not([hidden])", "the walk");
      await noOverlap(page, "#walk .toolpill", ".walk-controls, .walk-line .walk-base", "the walk");
      await primaries(page, 1, "the walk", "#walk");
      await contrastAtLeast(page, READ, "the walk");
      await shot("hand-walk", false);
      const word = await promptText(page);
      await changed("the next prompt", () => promptText(page), () => page.click(".walk-next"));
      await eventually("the word saved", async () => Object.keys((await stored(page, base)).progress?.entries ?? {}).length > 0, 10_000);
      await onTheLine(page, base, word);
      await page.click(".walk-close");
      await page.locator("#walk").waitFor({ state: "hidden" });
      noErrors(watch, "walk " + name);
    });

    let letter = "";
    await suite.step("hand " + name + ": a letter: the shape Lära (handstil) fitted over the writings; lean, undo, rub out and redraw", async () => {
      await page.goto(base + "/hand.html#hand");
      await page.locator(".glyph-chip").first().waitFor();
      await noSideways(page, "letters");
      await bigEnough(page, "letters");
      // What the box below sends, and where, is said once, by the model's name; the rest is behind Details.
      await eventually("the model named", async () => /Claude Sonnet 5\.6/.test((await page.textContent(".agent .sends-line")) ?? ""));
      await seenTimes(page, "Claude Sonnet 5.6", 1, "letters");
      await seenTimes(page, /go(es)? to/, 1, "letters");
      await noRawWords(page, "letters");
      await contrastAtLeast(page, READ, "letters");
      await primaries(page, 0, "letters");
      await shot("hand-hand");
      // The details open on request: the route and the price list are there, and the way to change them.
      await page.locator(".agent .sends-more summary").click();
      const details = await page.locator(".agent .sends-body").innerText();
      assert(/OpenRouter/.test(details) && /per million tokens/.test(details) && /Settings › Models/.test(details), "the details: " + details);
      await page.locator(".agent .sends-more summary").click();
      // "Lära (handstil)" is said once, where the fitted shapes are first shown, and on no letter's page.
      await seenTimes(page, "Lära (handstil)", 1, "letters");
      await seenTimes(page, "handstil", 1, "letters");
      letter = (await page.locator(".glyph-chip").first().textContent()) ?? "";
      await page.locator(".glyph-chip").first().click();
      await eventually("the letter", async () => (await h1()) === "Your " + letter);
      assert(await page.locator("#place-eyebrow").isHidden(), "an eyebrow over the letter: " + (await page.textContent("#place-eyebrow")));
      await seenTimes(page, "handstil", 0, "a letter");
      const crumbs = (await page.locator(".bar .crumbs").innerText()).split(/\s*›\s*|\n/).map((s) => s.trim()).filter((s) => s !== "");
      assert(crumbs.at(-1) === letter && crumbs.includes("Letters") && !crumbs.includes("Your hand"), "the trail: " + crumbs.join(" › "));
      assert((await page.locator(".glyph-fig .glyph-fit").count()) > 0 && (await page.locator(".glyph-fig .glyph-sample").count()) > 0, "the writings or the fitted shape are not drawn");
      // One writing is covered by its own fit: the words never promise a grey line that cannot show.
      const writings = Number(/(\d+) writings/.exec((await page.locator(".glyph-fig").getAttribute("aria-label")) ?? "")?.[1] ?? 1);
      const key = (await page.textContent("#glyph-key")) ?? "";
      assert(writings === 1 ? !key.includes("grey") && key.includes("one writing") : key.includes("grey"), "the figure's words with " + writings + " writing(s): " + key);
      await bigEnough(page, "a letter");
      await noSideways(page, "a letter");
      await contrastAtLeast(page, READ, "a letter");
      await shot("hand-letter");
      const fig = (): Promise<string> => page.locator(".glyph-fig").innerHTML();
      await page.focus("#glyph-slant");
      await changed("the lean", fig, async () => {
        for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
      });
      await eventually("the lean kept for the next fit", async () => ((await stored(page, base)).progress?.walk?.patches?.[letter] ?? []).length > 0, 10_000);
      // Each step of the slider is its own change: Undo takes them back one at a time.
      const undoBtn = page.locator(".hand-letter .btn", { hasText: /^Undo$/ });
      while (await undoBtn.isVisible()) await undoBtn.click();
      await eventually("undone", async () => ((await stored(page, base)).progress?.walk?.patches?.[letter] ?? []).length === 0, 10_000);
      await page.getByRole("button", { name: "Erase and redraw" }).click();
      await page.locator(".glyph-redraw:not([hidden])").waitFor();
      await primaries(page, 1, "erase and redraw");
      await page.evaluate(drag, { selector: ".glyph-fig", pointerType: "mouse" as const, id: 61, from: [0.3, 0.45], to: [0.7, 0.55] });
      assert((await page.locator(".glyph-rub circle").count()) > 2, "erasing left no mark");
      await page.getByRole("button", { name: "Pen", exact: true }).click();
      await page.evaluate(drag, { selector: ".glyph-fig", pointerType: "pen" as const, id: 62, from: [0.3, 0.5], to: [0.7, 0.4] });
      assert((await page.locator(".glyph-drawn path").count()) === 1, "the redrawn part is not drawn");
      await bigEnough(page, "erase and redraw");
      await shot("hand-redraw");
      await page.getByRole("button", { name: "Use this" }).click();
      await eventually("the patch kept", async () => ((await stored(page, base)).progress?.walk?.patches?.[letter] ?? []).some((p) => typeof p === "object" && p !== null && "rubbed" in p), 10_000);
      await checkKeyboard(page, "a letter " + name);
      noErrors(watch, "a letter " + name);
    });

    await suite.step("hand " + name + ": tell the agent: words become tweaks, shown before and after, with what it cost, and Undo", async () => {
      await page.route("**/api/hand/tweak", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ...TWEAKS, tweaks: TWEAKS.tweaks.map((t) => ({ ...t, glyph: t.glyph === null ? null : letter })) }) }));
      await page.fill("#agent-say", "make it wider, and more space between words");
      await page.getByRole("button", { name: "Ask" }).click();
      await page.locator(".agent-result:not([hidden])").waitFor();
      assert((await page.locator(".agent-tweaks li").count()) === 2, "the two tweaks are not listed");
      assert((await page.locator(".agent-fig svg").count()) === 2, "no before and after");
      assert((await page.textContent(".agent-cost")) === "This cost about $0.01.", "the cost line: " + (await page.textContent(".agent-cost")));
      await eventually("the tweak kept", async () => ((await stored(page, base)).progress?.walk?.handEdits ?? []).length > 0, 10_000);
      // The reply is a card of its own, well apart from the line above it, with its Undo inside; the status says nothing more.
      const line = (await page.locator(".agent .sends").boundingBox())!;
      const card = (await page.locator(".agent-result").boundingBox())!;
      assert(card.y - (line.y + line.height) >= 20, "the reply sits " + (card.y - (line.y + line.height)).toFixed(0) + " px under the line above it");
      assert((await page.locator(".agent-result").getByRole("button", { name: "Undo this" }).count()) === 1, "Undo is not in the reply's card");
      assert(((await page.textContent(".agent-status")) ?? "") === "", "the status repeats the card: " + (await page.textContent(".agent-status")));
      await bigEnough(page, "describe a change");
      await noSideways(page, "describe a change");
      await noRawWords(page, "describe a change");
      await contrastAtLeast(page, READ, "describe a change");
      await shot("hand-agent");
      await page.getByRole("button", { name: "Undo this" }).click();
      await page.locator(".agent-result").waitFor({ state: "hidden" });
      await eventually("the tweak undone", async () => ((await stored(page, base)).progress?.walk?.handEdits ?? []).length === 0, 10_000);
      await page.unroute("**/api/hand/tweak");
      // A cost under a cent is said in words, never as $0.0040.
      await page.route("**/api/hand/tweak", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ...TWEAKS, cost: { ...TWEAKS.cost, usd: 0.004 }, tweaks: TWEAKS.tweaks.map((t) => ({ ...t, glyph: t.glyph === null ? null : letter })) }) }));
      await page.getByRole("button", { name: "Ask" }).click();
      await eventually("the small cost", async () => (await page.textContent(".agent-cost")) === "This cost under a cent.");
      await noRawWords(page, "a cost under a cent");
      await page.getByRole("button", { name: "Undo this" }).click();
      await page.locator(".agent-result").waitFor({ state: "hidden" });
      await page.unroute("**/api/hand/tweak");
      // No agent model: the box says so, and the tools above still work.
      await page.route("**/api/hand/tweak", (r) => r.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "no-agent", message: "the agent is not set up: no model chosen" }) }));
      await page.getByRole("button", { name: "Ask" }).click();
      await eventually("no agent said", async () => /No agent model is set up/.test((await page.textContent(".agent-status")) ?? ""));
      await page.unroute("**/api/hand/tweak");
      const seen = watch.take().filter((l) => !/error status: 503 POST .*\/api\/hand\/tweak$/.test(l) && !/console error: Failed to load resource: the server responded with a status of 503/.test(l));
      assert(seen.length === 0, "tell the agent: " + seen.join("; "));
    });

    await suite.step("hand " + name + ": Write again opens the walk on that letter alone", async () => {
      await page.getByRole("button", { name: "Write again" }).click();
      await page.locator("#walk:not([hidden])").waitFor();
      assert((await promptText(page)) === [letter, letter, letter].join(" "), "the walk asks for " + (await promptText(page)));
      await page.click(".walk-close");
      await page.locator("#walk").waitFor({ state: "hidden" });
      noErrors(watch, "write it again " + name);
    });

    await suite.step("hand " + name + ": Try it writes a line, a paragraph and maths; the spacing beside it changes them, with Undo", async () => {
      await page.goto(base + "/hand.html#try");
      await page.locator(".try-fig svg").nth(2).waitFor();
      assert((await page.locator(".try-fig svg").count()) === 3, "not three pictures");
      await noSideways(page, "try it");
      await bigEnough(page, "try it");
      // The spacing in words, not in units: "Wide", not "0.040 em" or "1.00 times".
      const values = await page.locator("#try .num").allTextContents();
      assert(values.length === 6 && values.every((v) => !/\bem\b|times|^\d+$/.test(v)), "the values: " + values.join(" | "));
      await contrastAtLeast(page, READ, "try it");
      await primaries(page, 0, "try it");
      await shot("hand-try");
      const figs = (): Promise<string> => page.locator(".try-figs").innerHTML();
      await page.focus("#try-wordGap");
      await changed("the word gap", figs, () => page.keyboard.press("ArrowRight"));
      await changed("written again", figs, () => page.getByRole("button", { name: "Write again" }).click());
      await page.locator("#try .btn", { hasText: /^Undo$/ }).click();
      await checkKeyboard(page, "try it " + name);
      noErrors(watch, "try it " + name);
    });

    await suite.step("hand " + name + ": Pen and tip: the tip, width, pressure and steadiness, tried on a pad, kept for every device", async () => {
      await page.goto(base + "/hand.html#pen");
      await page.locator(".pen-pad").waitFor();
      await page.getByRole("button", { name: "Pencil", exact: true }).click();
      await eventually("pencil", async () => (await page.getByRole("button", { name: "Pencil", exact: true }).getAttribute("aria-pressed")) === "true");
      await page.getByRole("button", { name: "Firm press" }).click();
      await page.evaluate(drag, { selector: ".pen-pad", pointerType: "pen" as const, id: 71, from: [0.2, 0.6], to: [0.7, 0.5] });
      await eventually("the pad draws", async () => (await page.locator(".pen-pad path").count()) === 1);
      // The pen is the one writing setting for every device (writing-settings.ts), as the Mac keeps it.
      let kept: { tip?: string; pressure?: string } = {};
      await eventually("the pen kept in the shared writing setting", async () => {
        const res = await page.request.get(base + "/api/settings");
        kept = ((await res.json()) as { writing?: { pen?: { tip?: string; pressure?: string } } }).writing?.pen ?? {};
        return kept.tip === "pencil" && kept.pressure === "firm";
      }, 10_000).catch((e: Error) => {
        throw new Error(e.message + ": " + JSON.stringify(kept));
      });
      await noSideways(page, "pen");
      await bigEnough(page, "pen");
      // The controls show the pen as it is: no line under them says it again.
      await seenTimes(page, "write with this pen", 0, "pen");
      await seenTimes(page, "More steady smooths", 0, "pen");
      // Line thickness, not "Width": one name per size.
      assert((await page.textContent("#pen .size-label")) === "Line thickness", "the pen's size reads " + (await page.textContent("#pen .size-label")));
      // One accent for every slider: the dragged one's fill is the ranges' accent.
      const accents = await page.evaluate(() => ({ fill: getComputedStyle(document.querySelector("#pen .size-fill")!).backgroundColor, range: getComputedStyle(document.querySelector("#pen-steady")!).accentColor }));
      assert(accents.fill === accents.range, "two accents on the pen's sliders: " + JSON.stringify(accents));
      await contrastAtLeast(page, READ, "pen");
      await shot("hand-pen");
      await page.getByRole("button", { name: "Clear" }).click();
      await eventually("cleared", async () => (await page.locator(".pen-pad path").count()) === 0);
      await page.getByRole("button", { name: "Pen", exact: true }).click();
      await page.getByRole("button", { name: "Even" }).click();
      await checkKeyboard(page, "pen " + name);
      noErrors(watch, "pen " + name);
    });

    await suite.step("hand " + name + ": the menu opens and closes, and the hand is saved", async () => {
      await page.click(".menu-btn");
      await page.locator("#shell-menu").waitFor();
      await page.keyboard.press("Escape");
      await eventually("the menu closed", async () => page.locator("#shell-menu").isHidden());
      await eventually("the sync dot says saved", async () => /All saved/.test((await page.getAttribute(".menu-btn", "aria-label")) ?? ""), 10_000);
      const res = await page.request.get(base + "/api/hand");
      assert(res.ok(), "the server holds no hand");
      noErrors(watch, "hand menu " + name);
    });

    if (options.explainers !== false) {
      await suite.step("explainers " + name + ": the list opens each scene on the stage; Play, the scrubber and the trail work", async () => {
        await page.goto(base + "/paj.html");
        const rows = page.locator("#explainer-list a.row");
        await openExamples(page);
        await noSideways(page, "explainers list");
        await bigEnough(page, "explainers list");
        await shot("explainers-list");
        await checkKeyboard(page, "explainers list " + name);
        const count = await rows.count();
        assert(count >= 2, "fewer than two scenes listed");
        const lines = await page.locator("#explainer-list a.row .t span").allTextContents();
        assert(lines.length === count && new Set(lines).size === count, "the rows do not each say something of their own: " + lines.join(" | "));
        assert(!lines.some((l) => /numerator|denominator|end fraction/.test(l)), "a row spells mathematics out for the ear: " + lines.join(" | "));
        const frame = (): Promise<string> => page.locator(".paj-player svg").first().innerHTML();
        for (let i = 0; i < count; i++) {
          await rows.nth(i).click();
          await page.locator(".paj-player svg").first().waitFor();
          await noSideways(page, "explainer " + (i + 1));
          const crumb = page.locator(".bar .crumbs [aria-current]");
          const full = (await crumb.getAttribute("title")) ?? "";
          assert(full !== "" && (await page.textContent("#stage-h")) === full, "the scene's full name is not on the stage");
          // The name is shown once, in the trail: a long one takes a second line there, and is never cut.
          const cut = await crumb.evaluate((e) => ({ over: e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1, ellipsis: getComputedStyle(e).textOverflow }));
          assert(cut.ellipsis === "ellipsis", "the trail's last crumb has no ellipsis for a name longer than two lines");
          assert(!cut.over, "the trail cuts the scene's name: " + full);
          // The heading stays for a screen reader's list of headings, at one pixel and clipped: it is not seen.
          const heading = await page.locator("#stage-h").evaluate((e) => e.getBoundingClientRect().width);
          assert(heading <= 1, "the scene's name is shown twice, in the trail and above the stage");
          // The picture reads: on a phone it spans the width, and every label is at least 12 px tall on screen.
          const look = await page.locator(".paj-player svg.paj-stage").evaluate((svg) => {
            const r = svg.getBoundingClientRect();
            const vb = (svg.getAttribute("viewBox") ?? "0 0 1 1").split(" ").map(Number);
            const k = r.width / (vb[2] ?? 1);
            const sizes = [...svg.querySelectorAll("text")].filter((t) => Number(t.getAttribute("opacity") ?? "1") > 0.05).map((t) => Number(t.getAttribute("font-size")) * k);
            return { width: r.width, view: innerWidth, smallest: sizes.length === 0 ? Infinity : Math.min(...sizes), compact: (vb[3] ?? 0) > (vb[2] ?? 0) };
          });
          if (look.view < 600) {
            assert(look.width >= look.view - 4, "on a phone the stage does not take the full width: " + look.width + " of " + look.view);
            if (look.compact) assert(look.smallest >= 12, "scene " + (i + 1) + ": a label is " + look.smallest.toFixed(1) + " px tall on a phone");
          }
          await changed("scene " + (i + 1) + " plays", frame, () => page.getByRole("button", { name: "Play" }).click());
          await page.getByRole("button", { name: "Pause" }).click();
          if (i === 0) {
            await bigEnough(page, "explainer stage");
            const caption = async (): Promise<string> => page.locator(".paj-captions").innerText();
            await changed("the scrubber moves the picture", frame, () => page.getByLabel("Position in scene").fill("600"));
            await eventually("one caption sentence", async () => (await caption()).trim().split(/(?<=\.)\s+/).length === 1);
            await shot("explainer-stage");
            await checkKeyboard(page, "explainer stage " + name);
          }
          await page.locator(".bar .crumbs a", { hasText: "Explainers" }).click();
          await rows.first().waitFor();
          assert((await page.locator(".paj-player").count()) === 0, "the player stayed mounted on the list");
        }
        noErrors(watch, "explainers " + name);
      });
    }
    await ctx.close();
  }
}
