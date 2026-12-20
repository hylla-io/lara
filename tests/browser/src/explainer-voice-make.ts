/**
 * The voice of the explainers the tutor makes, on a lara-server in this process with a fake tutor model and lara-rost's
 * fake speakers (nothing is paid, nothing leaves the Mac), at 1180x820 and 390x844:
 *  - the making view's one quiet line: "With voice: Heart · under a cent" as a switch (off on a fresh Mac,
 *    remembered once turned), Change voice opening the chooser, and Make it under that choice; made with it on, the
 *    narration is made with the explainer and the real price is said once;
 *  - an explainer with no voice shows Add voice under Play and says nothing else at rest, all on screen without
 *    scrolling, and the progress of a making shows in the same place;
 *  - the step chips are one row that scrolls sideways, each a number and a short title of four words at most, the chip shown kept in
 *    sight inside the row, and a step opened paused captions its first sentence;
 *  - a made voice stays with its explainer: when the explainer's words change, only the new sentence is made (under a
 *    cent, without asking) and the line says "Voice updated." once;
 *  - a made-up explainer voiced before narrations were kept with explainers finds its older narration at the first
 *    play (the migration), and only the sentence whose words changed is made.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Browser, Page } from "playwright";
import type { Model, Request } from "../../../packages/uttag/src/index.ts";
import { builtCourse } from "../../../apps/lara-server/src/course-fixture.ts";
import { FAKE_EXPLAINER } from "./explainers.ts";
import { bigEnough, onScreen, startVoiceServer } from "./explainer-voice.ts";
import { assert, countRequests, eventually, noErrors, type Suite, watchPage } from "./harness.ts";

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
              // A long idea: paused on a phone, its card must still leave Play and the chips on screen.
              { title: "Near is what counts", idea: "So a limit is about the near, never the at: the values of the function may crowd round one number as the input closes in, whatever the function does at the point itself, and even where it is not defined there at all.", say: "That is the whole idea, take " + n + "." },
              { title: "Try it with $3x$", idea: "Try it with $3x$ at 2.", say: "Now you try one, take " + n + "." },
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
    await suite.step("voice at creation " + name + ": one quiet line above Make it, a switch with the voice and its price, off on a fresh Mac and remembered", async () => {
      await page.goto(server.base + "/paj.html#make?concept=c%2Flimit");
      await sw.waitFor();
      const label = ((await sw.textContent()) ?? "").trim();
      assert(/^With voice: Heart · (under a cent|about \$\d+\.\d\d)$/.test(label), "the switch says: " + label);
      assert((await sw.getAttribute("role")) === "switch", "the line is not a switch");
      assert((await sw.getAttribute("aria-checked")) === "false", "the voice is on before one was ever chosen or made");
      // The choice first, then Make it under it, the only primary action.
      const go = await page.locator("#make-go").boundingBox();
      const at = await sw.boundingBox();
      assert(go !== null && at !== null && go.y >= at.y + at.height - 1, "Make it is not under the voice choice");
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
      await eventually("the voice made, its price said", async () => /^Voice made for (under a cent|\$\d+\.\d\d)\.$/.test(await line(page)), 20_000);
      assert(server.paidCalls() > 0, "the narration was never made");
      assert(!(await page.locator(".paj-play").getAttribute("aria-label"))?.includes("Pause"), "the explainer started playing by itself");
      await onScreen(page, [".paj-play", ".ev-line .ev-say"], name + " made with voice");
      await shot("made");
      // Once: opened again, the line names the voice.
      await page.goto(server.base + "/paj.html");
      await page.goto(server.base + "/paj.html#x/" + encodeURIComponent(id));
      await eventually("the voice named", async () => (await line(page)) === "Voice: Heart");
      const kept = JSON.parse(await readFile(join(server.data, "explainers", id + ".json"), "utf8")) as { voice?: { narration?: string; voice?: string; sentences?: unknown[] } };
      assert(typeof kept.voice?.narration === "string" && kept.voice.voice === "openrouter:hexgrad/kokoro-82m:af_heart" && (kept.voice.sentences?.length ?? 0) > 3, "the narration is not kept with its explainer: " + JSON.stringify(kept.voice));
      noErrors(watch, "made with voice");
    });

    await suite.step("play never silent " + name + ": made with the switch off, Add voice sits under Play, on screen, with nothing said at rest; the making shows there", async () => {
      await page.goto(server.base + "/paj.html#make?concept=c%2Flimit");
      await sw.waitFor();
      await eventually("on, as left", async () => (await sw.getAttribute("aria-checked")) === "true");
      await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/explainer-voice/new") && (r.request().postData() ?? "").includes('"on"')), sw.click()]);
      await eventually("off", async () => (await sw.getAttribute("aria-checked")) === "false");
      const paid = server.paidCalls();
      silent = await makeOne(page, server.base);
      await eventually("no voice yet: Add voice offered", async () => await page.locator(".ev-line .ev-add").isVisible());
      assert((await line(page)) === "", "the line says at rest: " + (await line(page)));
      assert(server.paidCalls() === paid, "a voice was made with the switch off");
      await onScreen(page, [".paj-play", ".ev-line .ev-add", ".ev-line .ev-more summary", ".paj-chips button[aria-current]"], name + " no voice yet");
      const add = ((await page.locator(".ev-line .ev-add").textContent()) ?? "").trim();
      assert(/^Add voice: Heart, (under a cent|\$\d+\.\d\d)$/.test(add), "the button says: " + add);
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
        return /^Voice made for (under a cent|\$\d+\.\d\d)\.$/.test(w);
      }, 20_000);
      assert([...seenWords].some((w) => /^Making the voice(: \d+ of \d+)?\.?$/.test(w)), "no progress was shown in the line: " + [...seenWords].join(" | "));
      noErrors(watch, "no voice yet");
    });

    await suite.step("step chips " + name + ": one row that scrolls sideways, a number and a short title each; the chip shown stays in sight in its row; a step opened paused captions its first sentence", async () => {
      const chips = page.locator(".paj-chips button");
      await eventually("five chips", async () => (await chips.count()) === 5);
      const geo = await page.evaluate(() => {
        const ol = document.querySelector(".paj-chips ol") as HTMLElement;
        const bs = [...ol.querySelectorAll("button")];
        return { tops: bs.map((b) => Math.round(b.getBoundingClientRect().top)), texts: bs.map((b) => (b.textContent ?? "").trim()), wrap: getComputedStyle(ol).flexWrap, overflow: getComputedStyle(ol).overflowX };
      });
      assert(new Set(geo.tops).size === 1, "the chips wrap to more than one row: " + JSON.stringify(geo.tops));
      assert(geo.wrap === "nowrap" && geo.overflow === "auto", "the chip row does not scroll sideways: " + geo.wrap + " " + geo.overflow);
      for (const [i, t] of geo.texts.entries()) assert(new RegExp("^" + (i + 1) + "( \\S+){0,4}$").test(t), "chip " + (i + 1) + " says: " + t);
      // The chips are the steps' own short titles, written, not their spoken form, never ending on a loose word; the
      // last one's formula is drawn after its words.
      assert(geo.texts.join(" | ") === "1 Values near 3 | 2 Both sides reach 6 | 3 Not at the point | 4 Near is what counts | 5 Try it with 3x", "the chips say: " + geo.texts.join(" | "));
      assert((await chips.last().locator("svg").count()) === 1, "the last chip's formula is not drawn");
      await chips.last().click();
      await eventually("the last step shown", async () => (await page.locator('.paj-chips [aria-current="step"]').getAttribute("data-scene")) === "4");
      const inRow = await page.evaluate(() => {
        const ol = document.querySelector(".paj-chips ol")!.getBoundingClientRect();
        const c = document.querySelector('.paj-chips [aria-current="step"]')!.getBoundingClientRect();
        return c.left >= ol.left - 1 && c.right <= ol.right + 1 && document.scrollingElement!.scrollLeft === 0;
      });
      assert(inRow, "the chip shown is outside its row, or the page scrolled sideways");
      // A step with no picture: its stage is a card of its own words, so no caption repeats them under it.
      await eventually("the last step's caption hidden", async () => await page.locator(".paj-captions").isHidden());
      // Paused on a long idea, the card's words fit the stage: Play, the voice line and the chips stay on screen.
      await chips.nth(3).click();
      await eventually("the long step shown", async () => (await page.locator('.paj-chips [aria-current="step"]').getAttribute("data-scene")) === "3");
      await onScreen(page, [".paj-play", ".ev-line .ev-say", ".paj-chips ol", ".paj-chips button[aria-current]"], name + " a long idea paused");
      await shot("long-idea");
      // A step with a picture: the finished picture, and the step's first sentence as its caption.
      await chips.nth(0).click();
      await eventually("the first step's first sentence", async () => ((await page.locator(".paj-captions [aria-current=true]").textContent()) ?? "").trim().startsWith("Watch the values"));
      assert(await page.locator(".paj-captions").isVisible(), "a step with a picture lost its caption");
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
      await page.locator("#main").waitFor();
      // Every state of the voice line from the first moment it shows, so a blank line in between is seen (the explainer
      // opens by its hash in this same document).
      await page.evaluate(() => {
        const seen: string[] = [];
        (window as unknown as { voiceLines: string[] }).voiceLines = seen;
        const look = (): void => {
          const line = document.querySelector<HTMLElement>(".ev-line");
          const say = document.querySelector(".ev-line .ev-say");
          if (line !== null && !line.hidden && line.getClientRects().length > 0) {
            const t = (say?.textContent ?? "").trim();
            if (seen[seen.length - 1] !== t) seen.push(t);
          }
          requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      });
      // The page asks for its voice on opening and, once the update is made, asks again.
      const asks = countRequests(page, (r) => r.method() === "POST" && new URL(r.url()).pathname === "/api/explainer-voice");
      await page.goto(server.base + "/paj.html#x/" + encodeURIComponent(silent));
      const seenWords = new Set<string>();
      await eventually("updated", async () => {
        const w = await line(page);
        seenWords.add(w);
        if (await page.locator(".ev-line .ev-add").isVisible()) seenWords.add("[Add voice offered]");
        return w === "Voice updated.";
      }, 20_000);
      await eventually("the voice asked for again", async () => asks.started() >= 2);
      asks.stop();
      assert(server.paidCalls() - paid === 1, "updating made " + (server.paidCalls() - paid) + " clips, not the one new sentence");
      assert(!seenWords.has("[Add voice offered]"), "the made voice was dropped for a moment: " + [...seenWords].join(" | "));
      // From the first moment the line shows, it says what is happening: never blank, never another line first.
      const lines = await page.evaluate(() => (window as unknown as { voiceLines: string[] }).voiceLines);
      assert(lines.length > 0 && /^Updating the voice: \d+ of \d+$/.test(lines[0]!) && !lines.includes(""), "the line went: " + JSON.stringify(lines));
      await shot("updated");
      await page.goto(server.base + "/paj.html");
      await page.goto(server.base + "/paj.html#x/" + encodeURIComponent(silent));
      await eventually("named again, said once", async () => (await line(page)) === "Voice: Heart");
      noErrors(watch, "voice updated");
    });
  } finally {
    await ctx.close();
    await server.stop();
  }
}

/** A made-up explainer, made before voices were kept with explainers (the fake voice clock is 2026-12-18). */
const OLD_ID = "0ld-voice-fixture";
const OLD_EXPLAINER = {
  v: 1, id: OLD_ID, madeAt: Date.parse("2026-12-17T09:00:00Z"), model: "fake-tutor", for: { place: { concept: "c/limit" }, question: null },
  doc: {
    lara: "explainer", v: 1, title: "Doubling a number near three", concepts: ["c/limit"],
    gist: "Doubling numbers near three gives numbers near six.",
    steps: [
      { idea: "Take numbers close to 3.", say: "Pick a number close to three. Then a closer one." },
      { idea: "Double each one.", say: "Double each of them. The answers crowd near six." },
      { idea: "Six is where they head.", say: "So six is where the doubles head." },
    ],
  },
};

/**
 * An explainer voiced before its narration was kept with it: its record names no voice, and a narration made for its
 * sentences cut another way (its last sentence said differently) sits in the voice's folder. At the first play it finds
 * that narration (the migration), keeps it with itself, and only the sentence whose words changed is made.
 */
async function olderVoicePass(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const server = await startVoiceServer({
    tutorModel: null,
    seed: async (data) => {
      await seedCourse(data);
      await mkdir(join(data, "explainers"), { recursive: true });
      await writeFile(join(data, "explainers", OLD_ID + ".json"), JSON.stringify(OLD_EXPLAINER) + "\n");
    },
  });
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true, deviceScaleFactor: 2, colorScheme: "dark" });
  const page = await ctx.newPage();
  const watch = watchPage(page);
  const open = async () => {
    await page.goto(server.base + "/paj.html");
    const asked = page.waitForRequest((r) => r.url().endsWith("/api/explainer-voice") && r.method() === "POST");
    await page.goto(server.base + "/paj.html#x/" + OLD_ID + "?view=watch");
    return (JSON.parse((await asked).postData() ?? "{}") as { sentences: string[] }).sentences;
  };
  try {
    await suite.step("voice stays (an explainer voiced before narrations were kept): at the first play it finds its older narration, only the changed sentence is made, and the narration is kept with it", async () => {
      const spoken = await open();
      await eventually("never voiced yet: Add voice offered", async () => await page.locator(".ev-line .ev-add").isVisible());
      assert(spoken.length >= 5, "the explainer's sentences: " + JSON.stringify(spoken));
      // The older narration: made with no explainer named, as before, for the same sentences with the last one said otherwise.
      const older = [...spoken.slice(0, -1), "So the doubles end up near six."];
      const madeOlder = await page.evaluate(async (sentences) => {
        const post = async (path: string, body: unknown) => (await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json() as Promise<Record<string, unknown>>;
        const state = (await post("/api/explainer-voice", { sentences })) as { estimateUsd: number };
        const made = (await post("/api/narration/make", { voice: "openrouter:hexgrad/kokoro-82m:af_heart", sentences, confirm: { estimateUsd: state.estimateUsd } })) as { id: string };
        for (let i = 0; i < 200; i++) {
          const job = (await (await fetch("/api/narration/" + made.id)).json()) as { state: string };
          if (job.state !== "making") return job.state;
          await new Promise((r) => requestAnimationFrame(r));
        }
        return "still making";
      }, older);
      assert(madeOlder === "done", "the older narration was not made: " + madeOlder);
      const before = server.paidCalls();
      await open();
      await eventually("voiced again", async () => ["Voice: Heart", "Voice updated."].includes(await line(page)), 20_000);
      assert(server.paidCalls() - before === 1, (server.paidCalls() - before) + " clips made, not the one changed sentence");
      // The page keeps the narration with its explainer when it asks for its voice again, after the line has changed:
      // the record on the server is the state waited for.
      const keptVoice = async () => (JSON.parse(await readFile(join(server.data, "explainers", OLD_ID + ".json"), "utf8")) as { voice?: { narration?: string; sentences?: string[] } }).voice;
      await eventually("the narration kept with the explainer", async () => typeof (await keptVoice().catch(() => undefined))?.narration === "string");
      const kept = { voice: await keptVoice() };
      assert(typeof kept.voice?.narration === "string" && JSON.stringify(kept.voice.sentences) === JSON.stringify(spoken), "the narration is not kept with it: " + JSON.stringify(kept.voice));
      await page.screenshot({ path: join(shots, "ipad-voice-older.png") });
      noErrors(watch, "older voice");
    });
  } finally {
    await ctx.close();
    await server.stop();
  }
}

export async function explainerVoiceMakeSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  for (const [name, viewport] of SIZES) await onePass(suite, browser, shots, name, viewport);
  await olderVoicePass(suite, browser, shots);
}
