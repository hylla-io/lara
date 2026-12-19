/**
 * My hand and Explainers on the app shell, at iPad and phone sizes: every control on the two pages
 * is pressed and must change something, the page never scrolls sideways, and the console stays
 * clean. The agent's advice and the photo tracing are answered by routes with fixed replies, so
 * no reader or model is asked. Screenshots go to the suite's folder.
 */
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { DEFAULT_METRICS, fromTraced } from "../../../packages/handstil/src/index.ts";
import { writeAll, writeOnce } from "./hand.ts";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { openExamples } from "./paj.ts";
import { checkKeyboard } from "./keyboard.ts";
import { penLine, playStroke } from "./strokes.ts";

const SIZES = [
  ["ipad", { width: 1180, height: 820 }, "light"],
  ["phone", { width: 390, height: 844 }, "light"],
  ["ipad-dark", { width: 1180, height: 820 }, "dark"],
  ["phone-dark", { width: 390, height: 844 }, "dark"],
] as const;

const ADVICE = {
  explain: "Your letters lean less than the drawing, and come out a little small.",
  adjustments: [
    { setting: "slant", change: -2, why: "Your samples lean less than the drawing." },
    { setting: "size", change: 4, why: "Your letters are a bit larger." },
  ],
};

/** The server's trace reply for a photo of "ab€": two letters the trainer asks for, one it does not, one left out. */
function traceReply(): unknown {
  const letters = [0.1, 0.3, 0.5].map((x, i) => ({ char: ["a", "b", "€"][i]!, line: 0, box: { x, y: 0.1, width: 0.1, height: 0.2 }, strokes: [[{ x, y: 0.1 }, { x: x + 0.05, y: 0.2 }, { x: x + 0.1, y: 0.3 }]] }));
  const done = fromTraced(letters, { imageSize: { width: 1000, height: 500 }, metrics: DEFAULT_METRICS });
  return { samples: done.samples, left: [{ index: 3, char: "q", problem: "too faint" }] };
}

const noSideways = async (page: Page, where: string): Promise<void> => {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert(over === 0, where + ": the page scrolls sideways by " + over + " px");
};

/** Every visible control is at least 44 px each way (a visually hidden file input is reached through its label). */
const bigEnough = async (page: Page, where: string): Promise<void> => {
  const small = await page.evaluate(() =>
    [...document.querySelectorAll("button, a[href], select, textarea, summary, input:not([type=checkbox]):not([type=radio]):not(.sr)")]
      .filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && e.closest("[hidden]") === null; })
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

export async function handPagesSteps(suite: Suite, browser: Browser, base: string, shots: string): Promise<void> {
  for (const [name, viewport, colorScheme] of SIZES) {
    const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2, colorScheme });
    const page = await ctx.newPage();
    const watch = watchPage(page);
    const shot = (what: string) => page.screenshot({ path: join(shots, name + "-" + what + ".png"), animations: "disabled", fullPage: true });
    await page.route("**/api/hand/advise", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(ADVICE) }));
    await page.route("**/api/hand/trace", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(traceReply()) }));
    const h1 = async (): Promise<string> => (await page.textContent("#step-h")) ?? "";

    await suite.step("hand " + name + ": the calm start leads to each step, and the trail and Back come up again", async () => {
      await page.goto(base + "/hand.html");
      await eventually("the gist", async () => !((await page.textContent("#start-gist")) ?? "").startsWith("Loading"));
      await page.waitForLoadState("networkidle");
      assert((await page.locator(".btn.primary:visible").count()) === 1, "the start has more or less than one primary action");
      await noSideways(page, "hand start");
      await bigEnough(page, "hand start");
      await shot("hand-start");
      await checkKeyboard(page, "hand start " + name);
      for (const [link, heading] of [['a.row[href="#variations"]', "Your hand, drawn back"], ['a.row[href="#tune"]', "Say what looks wrong"]] as const) {
        await page.click(link);
        await eventually(heading, async () => (await h1()) === heading);
        assert((await page.locator(".bar .crumbs").innerText()).includes("My hand"), "the trail lost its way up");
        await page.goBack();
        await page.locator("#start").waitFor();
      }
      await page.click("#start-train");
      await eventually("the Train step", async () => (await h1()).startsWith("Write"));
      await page.locator(".bar .crumbs a", { hasText: "My hand" }).click();
      await page.locator("#start").waitFor();
      noErrors(watch, "hand start " + name);
    });

    await suite.step("hand " + name + ": Train fills five boxes, clears, redoes, trains a letter and moves through the sets", async () => {
      const offer = (await page.textContent("#start-train")) ?? "";
      const m = /^(?:Start|Go on) with (.+)$/.exec(offer);
      assert(m !== null, "the start's button does not name the letter: " + offer);
      assert(/^Train your hand: \d+ of 26 letters$/.test((await page.textContent("#start-gist")) ?? ""), "the start's line does not count the small letters");
      await page.click("#start-train");
      assert((await h1()) === "Write the letter " + m[1] + ", five times", "the Train heading: " + (await h1()));
      const primary = page.locator("[data-part=train] .btn.primary");
      // A letter written five times before (by an earlier step) is trained first.
      if (/^Next: /.test((await primary.textContent()) ?? "")) await changed("the next letter", h1, () => primary.click());
      await page.locator(".box.now .hs-pad").waitFor();
      const letter = ((await h1()).match(/^Write the letter (.), five times$/) ?? [])[1] ?? "";
      assert(letter !== "", "the Train heading: " + (await h1()));
      assert((await page.locator(".hand-boxes .box").count()) === 5, "not five boxes");
      assert((await page.locator(".btn.primary:visible").count()) === 1, "Train has more or less than one primary action");
      await noSideways(page, "hand train");
      await bigEnough(page, "hand train");
      await shot("hand-train");
      const note = page.locator(".hand-train-note");
      await primary.click();
      await eventually("asked to write first", async () => /^Write in box \d+ first\.$/.test((await note.textContent()) ?? ""));
      const ink = page.locator(".box.now .hs-pad path");
      await page.evaluate(playStroke, { selector: ".box.now .hs-pad", points: penLine([30, 60], [60, 120], 8), pointerType: "pen" as const, pointerId: 4000 });
      assert((await ink.count()) > 0, "the stroke did not draw");
      await page.getByRole("button", { name: /^Clear box \d+$/ }).click();
      assert((await ink.count()) === 0, "Clear box left ink");
      const filled = page.locator(".hand-boxes .box.filled");
      while ((await filled.count()) < 2) await writeOnce(page, (await filled.count()) % 3);
      const n = await filled.count();
      await page.getByRole("button", { name: "Redo box " + n }).click();
      await eventually("a box emptied", async () => (await filled.count()) === n - 1);
      const count = page.locator("#letters-h .count");
      const trainedBefore = Number(/^(\d+) of/.exec((await count.textContent()) ?? "")?.[1] ?? NaN);
      await writeAll(page);
      // The letter counts as trained as soon as its five boxes are full, before Next is pressed, and is saved.
      await eventually("the count takes the full letter", async () => Number(/^(\d+) of/.exec((await count.textContent()) ?? "")?.[1] ?? NaN) === trainedBefore + 1);
      await eventually("the trained letter is saved", async () => {
        const stored = (await (await page.request.get(base + "/api/hand")).json()) as { progress?: { entries?: Record<string, { status?: string }> } | null };
        return Object.values(stored.progress?.entries ?? {}).some((e) => e.status === "accepted");
      }, 10_000);
      const next = ((await primary.textContent()) ?? "").replace(/^Next: /, "");
      assert(next.length === 1, "after five boxes the action is not Next: " + (await primary.textContent()));
      const done = page.locator(".hand-letters li.done");
      const trained = await done.count();
      await changed("the next letter", h1, () => primary.click());
      assert((await h1()) === "Write the letter " + next + ", five times", "Next did not open " + next);
      assert((await done.count()) === trained + 1, "the trained letter is not marked in the grid");
      await changed("a letter picked in the grid", h1, () => page.locator(".hand-letters li.todo button").last().click());
      await page.getByRole("button", { name: "Capitals" }).click();
      assert((await page.locator(".hand-letters button").first().textContent()) === "A", "the capitals are not shown");
      await changed("a capital", h1, () => page.locator(".hand-letters button").first().click());
      assert((await h1()) === "Write the letter A, five times", "A was not opened");
      for (const set of ["Digits", "Symbols", "Small letters"]) {
        const before = await page.locator(".hand-letters").innerText();
        await page.getByRole("button", { name: set, exact: true }).click();
        assert((await page.locator(".hand-letters").innerText()) !== before, set + " did not change the grid");
      }
      await page.getByRole("button", { name: letter + ", trained" }).click();
      await eventually("the trained letter", async () => (await h1()) === "Write the letter " + letter + ", five times");
      assert((await filled.count()) >= 5, "a trained letter shows no boxes");
      await page.locator("summary", { hasText: "The shape Lära learned" }).click();
      await page.locator('.hs-compare svg[aria-label^="Fitted ideal of"]').waitFor();
      await bigEnough(page, "hand train open");
      await noSideways(page, "hand train open");
      await shot("hand-train-open");
      noErrors(watch, "hand train " + name);
    });

    await suite.step("hand " + name + ": a photo's letters are traced, accepted or rejected, and added", async () => {
      await page.locator("#photo-part summary").click();
      assert(await page.locator("#photo-next").isHidden(), "Trace shows before there is a photo");
      const png = await page.evaluate(() => {
        const c = document.createElement("canvas");
        c.width = 400;
        c.height = 200;
        const x = c.getContext("2d")!;
        x.fillStyle = "#fff";
        x.fillRect(0, 0, 400, 200);
        x.fillStyle = "#000";
        x.font = "60px serif";
        x.fillText("ab€", 40, 120);
        return c.toDataURL("image/png").split(",")[1]!;
      });
      await page.setInputFiles("#photo-file", { name: "writing.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
      await page.locator("#photo-next:not([hidden])").waitFor();
      await page.fill("#photo-expect", "ab€");
      await page.click("#photo-trace");
      const items = page.locator("#photo-letters li");
      await items.first().waitFor();
      assert((await items.count()) === 3, "three letters were not listed");
      assert((await page.locator("#photo-left-out li").count()) === 1, "the left-out writing is not listed");
      // "€" is not a letter the trainer asks for: it offers only Reject.
      assert((await items.nth(2).getByRole("button").count()) === 1, "a letter the trainer cannot take offers Accept");
      const summary = async (): Promise<string> => (await page.textContent("#photo-summary")) ?? "";
      await changed("accepted", summary, () => items.nth(0).getByRole("button", { name: "Accept" }).click());
      await changed("rejected", summary, () => items.nth(1).getByRole("button", { name: "Reject" }).click());
      await bigEnough(page, "hand photo");
      await shot("hand-photo");
      await page.click("#photo-add");
      await eventually("one sample added", async () => /Added 1 sample/.test((await page.textContent("#photo-status")) ?? ""));
      await noSideways(page, "hand photo");
      noErrors(watch, "hand photo " + name);
    });

    await suite.step("hand " + name + ": Variations draws fresh writings, and its sliders, tool and switches change them", async () => {
      await page.click('[data-step-link="variations"]');
      await eventually("the Variations step", async () => (await h1()) === "Your hand, drawn back");
      assert((await page.locator(".hand-vary-row svg").count()) === 6, "not six variations");
      await noSideways(page, "hand variations");
      await bigEnough(page, "hand variations");
      await shot("hand-variations");
      const row = (): Promise<string> => page.locator(".hand-vary-row").innerHTML();
      const preview = (): Promise<string> => page.locator(".hs-preview").innerHTML();
      const slide = (label: RegExp | string, value: string) => page.getByLabel(label).evaluate((e, v) => {
        (e as HTMLInputElement).value = v;
        e.dispatchEvent(new Event("input", { bubbles: true }));
      }, value);
      const drawn = page.locator(".hand-vary-row svg");
      const shapes = async (): Promise<number> => new Set(await drawn.evaluateAll((s) => s.map((e) => e.innerHTML))).size;
      assert((await shapes()) === 6, "the six writings are not each different");
      await changed("new ones", row, () => page.getByRole("button", { name: "Draw new ones" }).click());
      await changed("the variation slider", row, () => slide(/^How much .+ varies$/, "2"));
      assert(/^×2$/.test((await page.locator(".hand-slider .num").first().textContent()) ?? ""), "the slider's value is not shown as ×2");
      await page.locator(".more > summary", { hasText: "Each kind of variation" }).click();
      await changed("one kind of variation", row, () => slide(/^Where strokes start, /, "2.5"));
      await page.locator(".more > summary", { hasText: "Settings for the whole hand" }).click();
      const tool = page.locator('[aria-label="Writing tool"] button[aria-pressed=false]');
      const toolName = (await tool.textContent()) ?? "";
      await tool.click();
      await eventually("the tool", async () => (await page.getByRole("button", { name: toolName, exact: true }).getAttribute("aria-pressed")) === "true");
      await changed("the slant", preview, () => slide(/^Slant/, "12"));
      for (const sw of await page.locator(".hand-switch .switch").all()) {
        await changed("a natural switch", async () => (await sw.getAttribute("aria-checked")) ?? "", () => sw.click());
      }
      const chips = page.locator(".hand-vary-pick .chip[aria-pressed=false]");
      if (await chips.count() > 0) await changed("another learned letter", async () => (await page.textContent("#step-eyebrow")) ?? "", () => chips.first().click());
      await noSideways(page, "hand variations open");
      await bigEnough(page, "hand variations open");
      await shot("hand-variations-open");
      // A letter not yet learned: one line and one button, which goes to write it.
      await page.click('[data-step-link="train"]');
      await page.getByRole("button", { name: "Small letters", exact: true }).click();
      await page.locator(".hand-letters li.todo button").first().click();
      const todo = ((await h1()).match(/letter (.), five/) ?? [])[1] ?? "";
      await page.click('[data-step-link="variations"]');
      await page.locator(".hand-vary-few:not([hidden])").waitFor();
      assert((await page.locator(".hand-vary-row svg:visible").count()) === 0, "variations drawn for a letter not learned");
      await shot("hand-variations-unlearned");
      await page.locator(".hand-vary-few .btn").click();
      await eventually("back to write it", async () => (await h1()) === "Write the letter " + todo + ", five times");
      noErrors(watch, "hand variations " + name);
    });

    await suite.step("hand " + name + ": Tune in words asks, keeps, drops and undoes", async () => {
      await page.click('[data-step-link="tune"]');
      await eventually("the Tune step", async () => (await h1()) === "Say what looks wrong");
      assert(!(await page.locator("#advise-undo").isVisible()), "Undo shows with nothing to undo");
      const status = async (): Promise<string> => (await page.textContent("#advise-status")) ?? "";
      await changed("a hint to say something", status, () => page.click("#advise-ask"));
      await page.fill("#advise-say", "everything leans too far");
      await page.click("#advise-ask");
      const items = page.locator("#advise-list li");
      await items.first().waitFor();
      assert((await items.count()) === 2, "the two proposals are not listed");
      await bigEnough(page, "hand tune");
      await noSideways(page, "hand tune");
      await shot("hand-tune");
      await items.nth(0).getByRole("button", { name: /^Keep/ }).click();
      await eventually("kept", async () => (await items.nth(0).locator(".advise-state").textContent()) === "Kept.");
      assert(await page.locator("#advise-undo").isVisible(), "no Undo after a kept change");
      await items.nth(1).getByRole("button", { name: /^Drop/ }).click();
      await eventually("dropped", async () => (await items.nth(1).locator(".advise-state").textContent()) === "Dropped.");
      await page.click("#advise-undo");
      await eventually("undone", async () => (await items.nth(0).getByRole("button", { name: /^Keep/ }).count()) === 1);
      assert(!(await page.locator("#advise-undo").isVisible()), "Undo still shows after undoing");
      noErrors(watch, "hand tune " + name);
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
    await ctx.close();
  }
}
