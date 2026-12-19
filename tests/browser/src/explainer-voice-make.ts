/**
 * The voice of the explainers the tutor makes, on a lara-server in this process with a fake tutor model and lara-rost's
 * fake speakers (nothing is paid, nothing leaves the Mac), at 1180x820 and 390x844:
 *  - the making view's one quiet line: "With voice: af_heart · about $0.00x" as a switch (off on a fresh Mac,
 *    remembered once turned), Change voice opening the chooser; made with it on, the narration is made with the
 *    explainer and the real price is said once;
 *  - an explainer with no voice says "No voice yet." under Play, Add voice beside it, all on screen without scrolling,
 *    and the progress of a making shows in the same place;
 *  - the step chips are one row that scrolls sideways, each a number and at most three words, the chip shown kept in
 *    sight inside the row, and a step opened paused captions its first sentence;
 *  - a made voice stays with its explainer: when the explainer's words change, only the new sentence is made (under a
 *    cent, without asking) and the line says "Voice updated." once;
 *  - the six real explainers, copied with the narrations and clips made for them, keep their voices (the migration
 *    that runs at the first play), and only sentences whose words changed are made.
 */
import { cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { existsSync } from "node:fs";
import type { Browser, Page } from "playwright";
import type { Model, Request } from "../../../packages/uttag/src/index.ts";
import { builtCourse } from "../../../apps/lara-server/src/course-fixture.ts";
import { FAKE_EXPLAINER } from "./explainers.ts";
import { bigEnough, onScreen, startVoiceServer } from "./explainer-voice.ts";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";

/** A tutor that writes a new explainer each time: the same pictures, its own title and words, so no two share a voice. */
function countingTutor(): Model {
  let calls = 0;
  return {
    id: "fake-tutor",
    async complete(request: Request) {
      calls += 1;
      const n = calls;
      const json = request.tag?.startsWith("explainer")
        ? {
            ...FAKE_EXPLAINER,
            title: FAKE_EXPLAINER.title + " (" + n + ")",
            steps: [
              ...FAKE_EXPLAINER.steps.map((s, i) => ({ ...s, say: s.say.replace(/\.$/, "") + ", take " + n + "." + (i === 0 ? " Look closely." : "") })),
              { idea: "So a limit is about the near, never the at.", say: "That is the whole idea, take " + n + "." },
              { idea: "Try it with $3x$ at 2.", say: "Now you try one, take " + n + "." },
            ],
          }
        : { blocks: [{ kind: "hint", level: 1, text: "Look at the values." }] };
      return { text: JSON.stringify(json), json, usage: { inputTokens: 0, outputTokens: 0 }, model: "fake-tutor" };
    },
  };
}

async function seedCourse(data: string): Promise<void> {
  for (const [name, text] of builtCourse().files) {
    const path = join(data, "course", name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  }
}

const SIZES = [
  ["ipad", { width: 1180, height: 820 }],
  ["phone", { width: 390, height: 844 }],
] as const;

const line = async (page: Page): Promise<string> => ((await page.locator(".ev-line .ev-say").textContent()) ?? "").trim();

/** Made with the switch as it is now; resolves the new explainer's id. */
async function makeOne(page: Page, base: string): Promise<string> {
  await page.goto(base + "/paj.html#make?concept=c%2Flimit");
  await page.locator("#make-go", { hasText: "Make it" }).waitFor();
  await page.locator("#make-voice .mk-switch").waitFor();
  await page.click("#make-go");
  await page.waitForURL(/\/paj\.html#x\/[0-9a-f-]+$/);
  await page.locator(".paj-player svg").first().waitFor();
  return decodeURIComponent(/#x\/([^?]+)/.exec(page.url())![1]!);
}

async function onePass(suite: Suite, browser: Browser, shots: string, name: string, viewport: { width: number; height: number }): Promise<void> {
  const server = await startVoiceServer({ tutorModel: countingTutor(), seed: seedCourse });
  const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2, colorScheme: "light" });
  const page = await ctx.newPage();
  const watch = watchPage(page);
  const shot = (what: string, full = false) => page.screenshot({ path: join(shots, name + "-voice-make-" + what + ".png"), fullPage: full });
  const sw = page.locator("#make-voice .mk-switch");
  let silent = "";
  try {
    await suite.step("voice at creation " + name + ": one quiet line under Make it, a switch with the voice and its price, off on a fresh Mac and remembered", async () => {
      await page.goto(server.base + "/paj.html#make?concept=c%2Flimit");
      await sw.waitFor();
      const label = ((await sw.textContent()) ?? "").trim();
      assert(/^With voice: af_heart · about \$0\.0\d{1,2}$/.test(label), "the switch says: " + label);
      assert((await sw.getAttribute("role")) === "switch", "the line is not a switch");
      assert((await sw.getAttribute("aria-checked")) === "false", "the voice is on before one was ever chosen or made");
      // Under the primary button, and the only primary action.
      const go = await page.locator("#make-go").boundingBox();
      const at = await sw.boundingBox();
      assert(go !== null && at !== null && at.y >= go.y + go.height - 1, "the voice line is not under Make it");
      assert((await page.locator("#make-view .btn.primary:visible").count()) === 1, "more than one primary action");
      await onScreen(page, ["#make-go", "#make-voice .mk-switch", "#make-voice .mk-change"], name + " making view");
      await bigEnough(page, name + " making view");
      assert(server.paidCalls() === 0, "something was paid before Make it");
      // The switch is kept on the Mac: wait for its answer before leaving the page.
      await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/explainer-voice/new") && r.request().method() === "POST" && (r.request().postData() ?? "").includes('"on"')), sw.click()]);
      await eventually("on", async () => (await sw.getAttribute("aria-checked")) === "true");
      await page.reload();
      await sw.waitFor();
      await eventually("still on after a reload", async () => (await sw.getAttribute("aria-checked")) === "true");
      await shot("line");
      noErrors(watch, "voice at creation");
    });

    await suite.step("voice at creation " + name + ": Change voice opens the chooser right there; a sample plays; it closes again", async () => {
      await page.click("#make-voice .mk-change");
      await page.locator("#make-pick .ev-pin .voice").first().waitFor();
      assert((await page.locator("#make-pick .ev-pin .voice").getAttribute("data-voice")) === "openrouter:hexgrad/kokoro-82m:af_heart", "the chosen voice is not first");
      await shot("chooser", true);
      await page.click("#make-voice .mk-change");
      assert(await page.locator("#make-pick .ev-pick").isHidden(), "Change voice did not close the chooser");
      noErrors(watch, "making chooser");
    });

    await suite.step("voice at creation " + name + ": made with the switch on, the narration is made with it and the real price is said once; nothing plays by itself", async () => {
      const id = await makeOne(page, server.base);
      await eventually("the voice made, its price said", async () => /^Voice made for \$0\.\d+\.$/.test(await line(page)), 20_000);
      assert(server.paidCalls() > 0, "the narration was never made");
      assert(!(await page.locator(".paj-play").getAttribute("aria-label"))?.includes("Pause"), "the explainer started playing by itself");
      await onScreen(page, [".paj-play", ".ev-line .ev-say"], name + " made with voice");
      await shot("made");
      // Once: opened again, the line names the voice.
      await page.goto(server.base + "/paj.html");
      await page.goto(server.base + "/paj.html#x/" + encodeURIComponent(id));
      await eventually("the voice named", async () => (await line(page)) === "Voice: af_heart");
      const kept = JSON.parse(await readFile(join(server.data, "explainers", id + ".json"), "utf8")) as { voice?: { narration?: string; voice?: string; sentences?: unknown[] } };
      assert(typeof kept.voice?.narration === "string" && kept.voice.voice === "openrouter:hexgrad/kokoro-82m:af_heart" && (kept.voice.sentences?.length ?? 0) > 3, "the narration is not kept with its explainer: " + JSON.stringify(kept.voice));
      noErrors(watch, "made with voice");
    });

    await suite.step("play never silent " + name + ": made with the switch off, \"No voice yet.\" and Add voice sit under Play, on screen; the making shows there", async () => {
      await page.goto(server.base + "/paj.html#make?concept=c%2Flimit");
      await sw.waitFor();
      await eventually("on, as left", async () => (await sw.getAttribute("aria-checked")) === "true");
      await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/explainer-voice/new") && (r.request().postData() ?? "").includes('"on"')), sw.click()]);
      await eventually("off", async () => (await sw.getAttribute("aria-checked")) === "false");
      const paid = server.paidCalls();
      silent = await makeOne(page, server.base);
      await eventually("no voice yet", async () => (await line(page)) === "No voice yet.");
      assert(server.paidCalls() === paid, "a voice was made with the switch off");
      await onScreen(page, [".paj-play", ".ev-line .ev-say", ".ev-line .ev-add", ".ev-line .ev-more summary", ".paj-chips button[aria-current]"], name + " no voice yet");
      const add = ((await page.locator(".ev-line .ev-add").textContent()) ?? "").trim();
      assert(/^Add voice: af_heart, \$0\.\d+$/.test(add), "the button says: " + add);
      // The line is right under the controls: nothing between Play and it.
      const play = await page.locator(".paj-controls").boundingBox();
      const said = await page.locator(".ev-line").boundingBox();
      assert(play !== null && said !== null && said.y >= play.y + play.height - 1 && said.y - (play.y + play.height) < 40, "the voice line is not right under Play");
      await bigEnough(page, name + " no voice yet");
      await shot("no-voice");
      const seenWords = new Set<string>();
      await page.click(".ev-line .ev-add");
      await eventually("made", async () => {
        const w = await line(page);
        seenWords.add(w);
        return /^Voice made for \$0\.\d+\.$/.test(w);
      }, 20_000);
      assert([...seenWords].some((w) => /^Making the voice(: \d+ of \d+)?\.?$/.test(w)), "no progress was shown in the line: " + [...seenWords].join(" | "));
      noErrors(watch, "no voice yet");
    });

    await suite.step("step chips " + name + ": one row that scrolls sideways, a number and at most three words each; the chip shown stays in sight in its row; a step opened paused captions its first sentence", async () => {
      const chips = page.locator(".paj-chips button");
      await eventually("five chips", async () => (await chips.count()) === 5);
      const geo = await page.evaluate(() => {
        const ol = document.querySelector(".paj-chips ol") as HTMLElement;
        const bs = [...ol.querySelectorAll("button")];
        return { tops: bs.map((b) => Math.round(b.getBoundingClientRect().top)), texts: bs.map((b) => (b.textContent ?? "").trim()), wrap: getComputedStyle(ol).flexWrap, overflow: getComputedStyle(ol).overflowX };
      });
      assert(new Set(geo.tops).size === 1, "the chips wrap to more than one row: " + JSON.stringify(geo.tops));
      assert(geo.wrap === "nowrap" && geo.overflow === "auto", "the chip row does not scroll sideways: " + geo.wrap + " " + geo.overflow);
      for (const [i, t] of geo.texts.entries()) assert(new RegExp("^" + (i + 1) + "( \\S+){0,3}$").test(t), "chip " + (i + 1) + " says: " + t);
      await chips.last().click();
      await eventually("the last step shown", async () => (await page.locator('.paj-chips [aria-current="step"]').getAttribute("data-scene")) === "4");
      const inRow = await page.evaluate(() => {
        const ol = document.querySelector(".paj-chips ol")!.getBoundingClientRect();
        const c = document.querySelector('.paj-chips [aria-current="step"]')!.getBoundingClientRect();
        return c.left >= ol.left - 1 && c.right <= ol.right + 1 && document.scrollingElement!.scrollLeft === 0;
      });
      assert(inRow, "the chip shown is outside its row, or the page scrolled sideways");
      // Opened paused: the finished picture, and the step's first sentence as its caption.
      const caption = ((await page.locator(".paj-captions [aria-current=true]").textContent()) ?? "").trim();
      assert(caption.startsWith("Now you try one"), "a step opened paused captions: " + caption);
      await chips.nth(0).click();
      await eventually("the first step's first sentence", async () => ((await page.locator(".paj-captions [aria-current=true]").textContent()) ?? "").trim().startsWith("Watch the values"));
      await onScreen(page, [".paj-play", ".ev-line .ev-say", ".paj-chips button[aria-current]"], name + " chips");
      await shot("chips");
      noErrors(watch, "chips");
    });

    await suite.step("voice stays " + name + ": the explainer's words change; only the new sentence is made, under a cent, and the line says \"Voice updated.\" once", async () => {
      const path = join(server.data, "explainers", silent + ".json");
      const record = JSON.parse(await readFile(path, "utf8")) as { doc: { steps: { say: string }[] } };
      record.doc.steps[1]!.say += " Both sides agree.";
      await writeFile(path, JSON.stringify(record) + "\n");
      const paid = server.paidCalls();
      await page.goto(server.base + "/paj.html");
      await page.goto(server.base + "/paj.html#x/" + encodeURIComponent(silent));
      const seenWords = new Set<string>();
      await eventually("updated", async () => {
        const w = await line(page);
        seenWords.add(w);
        return w === "Voice updated.";
      }, 20_000);
      assert(server.paidCalls() - paid === 1, "updating made " + (server.paidCalls() - paid) + " clips, not the one new sentence");
      assert(![...seenWords].includes("No voice yet."), "the made voice was dropped for a moment: " + [...seenWords].join(" | "));
      await shot("updated");
      await page.goto(server.base + "/paj.html");
      await page.goto(server.base + "/paj.html#x/" + encodeURIComponent(silent));
      await eventually("named again, said once", async () => (await line(page)) === "Voice: af_heart");
      noErrors(watch, "voice updated");
    });
  } finally {
    await ctx.close();
    await server.stop();
  }
}

const REAL = join(import.meta.dir, "..", "..", "..", "data");

/** The six real explainers with the narrations and clips made for them, copied: nothing in data/ is written. */
async function realPass(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const server = await startVoiceServer({
    tutorModel: null,
    seed: async (data) => {
      await seedCourse(data);
      await mkdir(join(data, "explainers"), { recursive: true });
      for (const f of await readdir(join(REAL, "explainers"))) if (f.endsWith(".json")) await writeFile(join(data, "explainers", f), await readFile(join(REAL, "explainers", f), "utf8"));
      await cp(join(REAL, "rost", "narrations"), join(data, "rost", "narrations"), { recursive: true });
      await cp(join(REAL, "rost", "cache"), join(data, "rost", "cache"), { recursive: true, filter: (src) => !src.endsWith(".lock") && !src.endsWith(".part") });
    },
  });
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true, deviceScaleFactor: 2, colorScheme: "dark" });
  const page = await ctx.newPage();
  const watch = watchPage(page);
  try {
    await suite.step("voice stays (the six real explainers): each keeps its made voice at the first play; only changed sentences are made; the narration is kept with each", async () => {
      const ids = (await readdir(join(server.data, "explainers"))).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));
      assert(ids.length === 6, ids.length + " real explainers, not six");
      const outcome: string[] = [];
      for (const id of ids) {
        const before = server.paidCalls();
        await page.goto(server.base + "/paj.html");
        await page.goto(server.base + "/paj.html#x/" + id + "?view=watch");
        await eventually(id + " voiced", async () => ["Voice: af_heart", "Voice updated."].includes(await line(page)), 20_000);
        const kept = JSON.parse(await readFile(join(server.data, "explainers", id + ".json"), "utf8")) as { voice?: { narration?: string } };
        assert(typeof kept.voice?.narration === "string", id + ": the narration is not kept with it");
        outcome.push(id.slice(0, 8) + " " + (await line(page)) + " (" + (server.paidCalls() - before) + " new clips)");
        assert(server.paidCalls() - before <= 3, id + ": " + (server.paidCalls() - before) + " clips made, more than a few changed sentences");
      }
      console.log("real explainers: " + outcome.join("; "));
      await page.screenshot({ path: join(shots, "ipad-voice-real.png") });
      noErrors(watch, "real explainers");
    });
  } finally {
    await ctx.close();
    await server.stop();
  }
}

export async function explainerVoiceMakeSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  for (const [name, viewport] of SIZES) await onePass(suite, browser, shots, name, viewport);
  if (existsSync(join(REAL, "explainers")) && existsSync(join(REAL, "rost", "narrations"))) await realPass(suite, browser, shots);
}
