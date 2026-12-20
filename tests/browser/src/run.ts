#!/usr/bin/env bun
/**
 * The browser suite: starts lara-server on a free loopback port with a temporary data folder,
 * drives the pages in headless WebKit at iPad and phone sizes, in light and dark, and once with
 * reduced motion, and saves screenshots for a person to look at. Exits 1 on any failure.
 *
 *   bun run browser [--shots <folder>]
 */
import { shotsDir } from "./test-tmp.ts";
import { mkdir } from "node:fs/promises";

import { join } from "node:path";
import { type Browser, type BrowserContextOptions, webkit } from "playwright";
import { assert, eventually, noErrors, Suite, watchPage } from "./harness.ts";
import { handSteps } from "./hand.ts";
import { handPagesSteps } from "./hand-pages.ts";
import { handTrainSteps } from "./hand-train.ts";
import { canvasMoreSteps } from "./canvas-more.ts";
import { canvasCardSteps } from "./canvas-cards.ts";
import { canvasLiveSteps } from "./canvas-live.ts";
import { notebookMenuSteps } from "./notebook-menu.ts";
import { inkSteps } from "./ink.ts";
import { checkKeyboard } from "./keyboard.ts";
import { bigCourseSteps } from "./big-course.ts";
import { courseSteps } from "./course.ts";
import { draw, notebookSteps } from "./notebook.ts";
import { pajSteps } from "./paj.ts";
import { plainAndSearchSteps } from "./plain-and-search.ts";
import { meaningSteps } from "./meaning.ts";
import { startServer } from "./server.ts";
import { shellSteps } from "./shell.ts";
import { penLine } from "./strokes.ts";
import { voicesSteps } from "./voices.ts";
import { explainerVoiceSteps } from "./explainer-voice.ts";
import { explainerVoiceMakeSteps } from "./explainer-voice-make.ts";
import { appletSeamSteps } from "./applet-seam.ts";
import { explainerSteps } from "./explainers.ts";
import { appletLogSteps } from "./applet-log.ts";
import { fixesSteps } from "./fixes.ts";
import { liveCheckSteps } from "./livecheck.ts";
import { explainSceneSteps } from "./explain-scenes.ts";
import { deviceModelSteps } from "./device-models.ts";
import { problemSetSteps } from "./problem-sets.ts";
import { funTopicSteps } from "./fun-topics.ts";
import { noteAgentSteps } from "./note-agent.ts";
import { pageAgentSteps } from "./page-agent.ts";
import { firstUseSteps } from "./first-use.ts";
import { touchTapSteps } from "./touch-taps.ts";
import { zephiumPairSteps } from "./zephium-pair.ts";
import { modelsSteps } from "./models.ts";
import { a11yLog, a11ySteps, proofLeanSteps, syncConflictSteps } from "./sync-and-a11y.ts";
import { brandSteps } from "./brand.ts";
import { speechSteps } from "./speech.ts";
import { projectSteps } from "./projects.ts";
import { librarySteps } from "./library.ts";
import { feelSteps } from "./notebook-feel.ts";
import { toolSteps } from "./notebook-tools.ts";
import { roFixesSteps } from "./ro-fixes.ts";
import { readerRoomSteps } from "./reader-room.ts";
import { pagesSafetySteps } from "./pages-safety.ts";
import { sectionObjectSteps } from "./section-objects.ts";

const IPAD = { width: 1024, height: 1366 };
const PHONE = { width: 390, height: 844 };

function shotsArg(argv: readonly string[]): string | null {
  const i = argv.indexOf("--shots");
  return i >= 0 ? (argv[i + 1] ?? null) : null;
}

async function context(browser: Browser, options: BrowserContextOptions) {
  return browser.newContext({ hasTouch: true, deviceScaleFactor: 2, ...options });
}

async function main(): Promise<number> {
  const given = shotsArg(process.argv.slice(2));
  const shots = given ?? (await shotsDir("lara-browser-shots-"));
  await mkdir(shots, { recursive: true });
  const server = await startServer();
  console.log("lara-server " + server.base + " (pid " + server.pid + ")");
  const browser = await webkit.launch({ headless: true });
  const suite = new Suite();
  try {
    // 1. iPad, light: every behaviour.
    {
      const ctx = await context(browser, { viewport: IPAD, colorScheme: "light" });
      const page = await ctx.newPage();
      const watch = watchPage(page);
      await notebookSteps(suite, page, server.base, watch);
      await inkSteps(suite, page, server.base, watch);
      await canvasMoreSteps(suite, page, server.base, watch);
      await suite.step("notebook: keyboard reach and names (iPad)", async () => {
        await page.goto(server.base + "/?page=p1");
        await page.locator("#overlay .handle").first().waitFor();
        await page.screenshot({ path: join(shots, "ipad-light-notebook.png") });
        await checkKeyboard(page, "notebook");
        // Open, the panel's controls are reached and named too.
        await page.click(".menu-btn");
        await page.locator("#shell-menu").waitFor({ state: "visible" });
        await page.screenshot({ path: join(shots, "ipad-light-notebook-menu.png") });
        await checkKeyboard(page, "notebook with the menu open");
        await page.keyboard.press("Escape");
        noErrors(watch, "keyboard");
      });
      await pajSteps(suite, page, server.base, watch, { motion: true });
      await suite.step("demo: keyboard reach and names (iPad)", async () => {
        await page.screenshot({ path: join(shots, "ipad-light-paj.png") });
        await checkKeyboard(page, "demo");
        noErrors(watch, "keyboard");
      });
      await handSteps(suite, page, server.base, watch);
      await suite.step("hand: screenshot", async () => {
        await page.screenshot({ path: join(shots, "ipad-light-hand.png"), fullPage: true });
      });
      await ctx.close();
    }
    // 2. Dark, iPad and phone: the same pages, looked at.
    for (const [name, viewport] of [["ipad", IPAD], ["phone", PHONE]] as const) {
      for (const scheme of ["light", "dark"] as const) {
        if (name === "ipad" && scheme === "light") continue;
        await suite.step(name + " " + scheme + ": pages open with no error", async () => {
          const ctx = await context(browser, { viewport, colorScheme: scheme });
          const page = await ctx.newPage();
          const watch = watchPage(page);
          await page.goto(server.base + "/?page=p1");
          await page.locator("#overlay .handle").first().waitFor();
          await page.screenshot({ path: join(shots, name + "-" + scheme + "-notebook.png") });
          await page.click(".menu-btn");
          await page.locator("#shell-menu").waitFor({ state: "visible" });
          await page.screenshot({ path: join(shots, name + "-" + scheme + "-menu.png") });
          if (name === "phone") await checkKeyboard(page, name + " notebook");
          await page.keyboard.press("Escape");
          await page.goto(server.base + "/paj.html#scene-1");
          await page.locator(".paj-player svg").first().waitFor();
          await page.getByLabel("Position in scene").fill("500");
          await page.screenshot({ path: join(shots, name + "-" + scheme + "-paj.png"), fullPage: true });
          noErrors(watch, name + " " + scheme);
          await ctx.close();
        });
      }
    }
    // 3. Reduced motion.
    {
      const ctx = await context(browser, { viewport: IPAD, colorScheme: "light", reducedMotion: "reduce" });
      const page = await ctx.newPage();
      const watch = watchPage(page);
      await suite.step("reduced motion: the notebook draws, and a portal jumps at once", async () => {
        // Opened at a fixed place, centred on the portal: the view p1 saved earlier (a keyboard check on
        // the phone may have panned it) must not decide whether the portal is on screen.
        const canvas = await page.request.get(server.base + "/api/canvas?page=p1");
        assert(canvas.ok(), "GET /api/canvas answered " + canvas.status());
        const portal = ((await canvas.json()) as { portals: { from: { x: number; y: number } }[] }).portals[0];
        assert(portal !== undefined, "p1 has no portal for the reduced-motion step");
        await page.goto(server.base + "/?page=p1&at=" + portal.from.x.toFixed(1) + "," + portal.from.y.toFixed(1) + ",1");
        await page.locator("#overlay .chip.portal").first().waitFor();
        const label = async (): Promise<string> => (await page.getAttribute("#ink", "aria-label")) ?? "";
        const before = await label();
        await draw(page, penLine([60, 900], [300, 920]));
        await eventually("one more stroke", async () => (await label()) !== before);
        await page.focus("#ink");
        await page.keyboard.press("Control+z");
        await eventually("the stroke undone", async () => (await label()) === before);
        const view = async (): Promise<string> => (await page.getAttribute("#ink", "data-view")) ?? "";
        const v0 = await view();
        await page.locator("#overlay .chip.portal").first().click();
        // With reduced motion the jump has no frames: the very next read sees the end.
        await page.waitForTimeout(50);
        assert((await view()) !== v0, "the portal did not jump at once");
        await page.waitForLoadState("networkidle");
        noErrors(watch, "reduced motion notebook");
      });
      await pajSteps(suite, page, server.base, watch, { motion: false });
      await suite.step("reduced motion: screenshot", async () => {
        await page.screenshot({ path: join(shots, "ipad-reduced-paj.png"), fullPage: true });
      });
      await ctx.close();
    }
    // 4. The voice pages (lara-rost, its own server with fake speakers), phone and iPad.
    await voicesSteps(suite, browser, shots);
    // 5. The app shell and the Settings page, iPad and phone.
    await shellSteps(suite, browser, server.base, shots);
    // 6. The notebook's menu, sheet and card on the shell, every control pressed, iPad and phone.
    await notebookMenuSteps(suite, browser, server.base, shots);
    // 6. Converted sections' cards and the ink under them: no overlap, a result fitted in place, the same ink after a reload.
    await canvasCardSteps(suite, browser, server.base, shots);
    // 6. What the live check found: stacked lines and their check, marks beside lines, cards by their sections, arrows, Lean's words, portals.
    await canvasLiveSteps(suite, browser, server.base, shots);
    // 6. Plain words on Settings and the convert sheet, and the panel's search with Back and Meaning, light and dark.
    await plainAndSearchSteps(suite, browser, server.base, shots);
    // 6. Search by meaning on its own lara-server with a fake embedder: the switch, a concept and a picture found by meaning, offline and off.
    await meaningSteps(suite, browser, shots);
    // 6. The course and the tutor, on their own server with a course folder the steps fill.
    await courseSteps(suite, browser, shots);
    // 6b. A big course on its own server: a small home, a long track as closed units, a map that fits.
    await bigCourseSteps(suite, browser, shots);
    // 6. My hand and Explainers on the shell, iPad and phone: every control pressed.
    await handPagesSteps(suite, browser, server.base, shots);
    // 6b. Training behaves like the notebook's page: pan, zoom, undo, the eraser, wrapped lines, the tips.
    await handTrainSteps(suite, browser, server.base, shots);
    // 7. The voice of Explainers on its own lara-server with fake speakers, iPad and phone: every voice control pressed.
    await explainerVoiceSteps(suite, browser, shots);
    // 7a. The voice of the explainers the tutor makes: chosen at creation, never silent without a word, kept with its explainer.
    await explainerVoiceMakeSteps(suite, browser, shots);
    // 7b. Explainers the tutor makes and the tutor at a place, on their own lara-server with a fake tutor model.
    await explainerSteps(suite, browser, shots);
    // 8. The page inside Zephium, with a fake appletHost: calls through request, and the needs-the-Mac line.
    await appletSeamSteps(suite, browser, server.base, shots);
    // 9. Inside Zephium the host's log is the source of truth: strokes in the log, a reload with IndexedDB wiped, the Mac away.
    await appletLogSteps(suite, browser, server.base, shots);
    // 9b. Device models: inside Zephium with the Mac off, reading, the tutor and Settings through a connection.
    await deviceModelSteps(suite, browser, server.base, shots);
    // 10. What the owner saw live, on its own server: Check again, numbered ideas, search rows, views, lines at "=", \lim, Start over.
    await fixesSteps(suite, browser, shots);
    // 10b. What a real-model check found, on its own server: Watch by steps, maths not money, titles, Lean's truth, cost.
    await liveCheckSteps(suite, browser, shots);
    // 10c. Weak points found in pictures: the Cauchy step's own words, crowded points, the unit circle's last angle, a phone card off every dot.
    await explainSceneSteps(suite, browser, shots);
    // 11. Problem sets on their own server: a contest-year unit, a statement from his own copy, a concept's puzzles and olympiad problems.
    await problemSetSteps(suite, browser, shots);
    // 11b. The fun tracks by topic: By contest and By topic, a big track's group read on open, a topic's page.
    await funTopicSteps(suite, browser, shots);
    // 12. The notebook's agent on its own server with a fake tutor and embedder: the thinned menu, the tutor beside a page or section, explainers of a note.
    await noteAgentSteps(suite, browser, shots);
    // 12b. The agent on the page, on its own server with a fake agent model, and with none: tidy, undo by fingers, drags, history.
    await pageAgentSteps(suite, browser, shots);
    await firstUseSteps(suite, browser, shots);
    // 12c. Touch as met on a real iPad, fresh storage: who draws with a finger, quiet taps, no mark from a press that closes.
    await touchTapSteps(suite, browser, shots);
    // 13. Settings › Zephium on its own server with an https name: pairing from the page, the code, Paired devices, and inside Zephium.
    await zephiumPairSteps(suite, browser, shots);
    await modelsSteps(suite, browser, shots);
    // 14. Two devices: a conflict kept and chosen; why a section looks as it does; a device's explainers sent once the Mac is back.
    await syncConflictSteps(suite, browser, server.base, shots);
    // 15. Proof practice: Check with Lean beside the claim, on its own server.
    await proofLeanSteps(suite, browser, shots);
    // 16. The accessibility pass on the last two days' screens, light and dark, measured.
    await a11ySteps(suite, browser, server.base, shots);
    for (const line of a11yLog) console.log("measured " + line);
    // 17. Lära's icon: favicon, touch icon and web app manifest on every page, and the voice pages' mark.
    await brandSteps(suite, browser, server.base);
    // 18. Speech to text on its own server with a fake microphone and a fake OpenRouter: the tutor's box, a text box, cancel, no microphone, Settings › Speech.
    await speechSteps(suite, browser, shots);
    // 19. Projects in the notebook's menu, and the Explainers list by project; last, as it moves pages out of Notes.
    await projectSteps(suite, browser, server.base, shots);
    // 19b. The Library, the home Lära opens on: projects, notes as tiles with previews, managing them, phone, and inside ro with the Mac off.
    await librarySteps(suite, browser, server.base, shots);
    // 20. The notebook writes like training, turns, and takes temporary guides, each on its own server:
    // frame time on 2,000 strokes, the lift, ≡ › More › Pen, the turned page, guides, all caps read.
    await feelSteps(suite, browser, shots);
    // 20b. The notebook's tools as met on the iPad, each on its own server: the paper's lines, grid and dots on every
    // paper; the last page deleted; the panel's one spacing; the pill, its panels and sizes, the precise eraser, the selection's bar.
    await toolSteps(suite, browser, shots);
    // 20. The host renamed to ro, and the iPad's rough spots: this device's own choices in ro's kv and in the path, the
    // .seg contrast, the agent's heading, History view and a formula's full stop, Models' open row, a late delete.
    await roFixesSteps(suite, browser, server.base, shots);
    await (await import("./tutorials.ts")).tutorialSteps(suite, browser, shots);
    // 21. The reader out of room, on its own server with a fake OpenRouter: thinking off asked again, the ledger's real
    // costs, the one sentence, and Settings › Models' Let it think and Test.
    await readerRoomSteps(suite, browser, shots);
    // 22. Deleting pages safely, on its own server: the next page never one deleted, the last page deletable, a deleted
    // page's banner with Restore and no ink, the start page, Erased ink, and inside ro.
    await pagesSafetySteps(suite, browser, shots);
    // 22. A converted section is one object, and only what is meant to show is drawn: no box or dot at rest, a lasso
    // takes it whole and moves its hidden ink with it, the picture follows the paper, 300 sections pan.
    await sectionObjectSteps(suite, browser, shots);
  } finally {
    await browser.close();
    await server.stop();
  }
  console.log("screenshots: " + shots);
  const failed = suite.failed;
  console.log(suite.outcomes.length - failed.length + " passed, " + failed.length + " failed");
  return failed.length === 0 ? 0 : 1;
}

process.exit(await main());
