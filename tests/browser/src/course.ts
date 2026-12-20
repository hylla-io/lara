/**
 * The course and the tutor (course.html, tutor.html) on their own lara-server, whose course
 * folder the steps fill: first empty (one calm sentence, nothing to press), then lara-server's
 * own small course fixture. Every control the pages put up is pressed, and each must change
 * something; the console stays clean and nothing scrolls sideways, at iPad and phone sizes. The
 * tutor is off on a test server, and then nothing offers to ask it; its "on" state and replies
 * come from a route, since no model is called. The map always fits: no node past the edge.
 */
import { tempDir } from "./test-tmp.ts";
import { mkdir, writeFile } from "node:fs/promises";

import { dirname, join } from "node:path";
import type { Browser, Page } from "playwright";
import { builtCourse } from "../../../apps/lara-server/src/course-fixture.ts";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { checkKeyboard } from "./keyboard.ts";
import { freePort, launchServer, quietEnv } from "./server.ts";

const REPO = join(import.meta.dir, "..", "..", "..");

export async function courseServer(): Promise<{ base: string; data: string; stop(): Promise<void> }> {
  const data = await tempDir("lara-course-data-");
  const port = freePort();
  // The tutor stays off whatever this Mac's environment says: no model is ever called.
  const env = quietEnv(process.env);
  for (const k of Object.keys(env)) if (k.startsWith("LARA_TUTOR")) delete env[k];
  const server = await launchServer(port, data, env);
  return { base: server.base, data, stop: server.stop };
}

export async function fillCourse(data: string): Promise<void> {
  for (const [name, text] of builtCourse().files) {
    const path = join(data, "course", name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  }
}

const sideways = (page: Page): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const pastEdge = (page: Page): Promise<number> =>
  page.evaluate(() => [...document.querySelectorAll(".cnode")].filter((b) => { const r = b.getBoundingClientRect(); return r.left < 0 || r.right > innerWidth; }).length);

async function pickView(page: Page, id: "learn" | "atlas" | "walk" | "wild"): Promise<void> {
  await page.locator(".bar .menu-btn").click();
  await page.locator('#shell-menu [data-view="' + id + '"]').click();
  assert((await page.getAttribute('#shell-menu [data-view="' + id + '"]', "aria-pressed")) === "true", "the view " + id + " is not marked chosen");
  await page.keyboard.press("Escape");
}

export async function courseSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const server = await courseServer();
  const { base } = server;
  try {
    for (const [name, viewport] of [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const) {
      const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2 });
      const page = await ctx.newPage();
      const watch = watchPage(page);
      const shot = async (n: string, fullPage = true): Promise<void> => {
        await page.screenshot({ path: join(shots, name + "-course-" + n + ".png"), fullPage, animations: "disabled" });
        assert((await sideways(page)) === 0, n + ": the page scrolls sideways at " + name + " size");
        assert((await pastEdge(page)) === 0, n + ": a map node runs past the edge at " + name + " size");
      };

      if (name === "ipad") {
        await suite.step("course: an empty course says so in one calm sentence and offers nothing", async () => {
          await page.goto(base + "/course.html");
          await page.locator("main .lede", { hasText: "The course is still being built from your books." }).waitFor();
          // One way on, and nothing else: the notes, where the work goes on meanwhile.
          const ways = (await page.locator("main a, main button").allInnerTexts()).map((t) => t.trim());
          assert(ways.join("|") === "Back to your notes", "an empty course offers " + ways.join("|"));
          await shot("empty");
          noErrors(watch, "the empty course");
        });
        await fillCourse(server.data);
      }

      await suite.step("course " + name + ": today shows the one next thing, its one button, and the tracks", async () => {
        await page.goto(base + "/course.html");
        await page.locator("h1", { hasText: "Today" }).waitFor();
        assert((await page.locator("main .btn.primary").count()) === 1, "today has not exactly one primary button");
        // Where it is, said by the trail and the heading only.
        assert((await page.locator("main .head .eyebrow").count()) === 0, "an eyebrow says the place again over Today");
        await page.locator(".next-card h2", { hasText: "Function" }).waitFor();
        const tracks = await page.locator("main aside section .rows .row b").allInnerTexts();
        assert(tracks.join(",") === "Calculus 1,Puzzles", "the tracks are " + tracks.join(","));
        await page.locator("main .later", { hasText: "One more track comes when its book is read." }).waitFor();
        await page.locator("summary", { hasText: "Games" }).click();
        // One row a kind of game; the wrong-step game is not offered, since nothing can check it.
        const kinds = await page.locator("main aside details[open] .row b").allInnerTexts();
        assert(kinds.join(",") === "What does it need?,Match each statement to its name,Puzzle of the day,Problem of the week", "the game kinds are " + kinds.join(","));
        await shot("today");
        await page.locator(".next-card a.btn.primary").click();
        await page.waitForURL(/#\/concept\/c%2Ffunction(\?view=\w+)?$/);
        await page.locator("h1", { hasText: "Function" }).waitFor();
        noErrors(watch, "today");
      });

      await suite.step("course " + name + ": the Map view starts high, a gist card first, and goes in level by level", async () => {
        await page.goto(base + "/course.html#/");
        await page.locator("h1", { hasText: "Today" }).waitFor();
        await pickView(page, "atlas");
        // The course as its two tracks, never every concept; the card shows the track he is in.
        await eventually("two track nodes", async () => (await page.locator(".cnode").count()) === 2);
        await page.locator(".cmap-card h2", { hasText: "Calculus 1" }).waitFor();
        await shot("map-course", false);
        const puzzles = page.locator('.cnode[data-id="puzzles"]');
        await puzzles.click();
        await page.locator(".cmap-card h2", { hasText: "Puzzles" }).waitFor();
        assert((await puzzles.getAttribute("aria-pressed")) === "true", "the node is not marked chosen");
        await page.locator('.cnode[data-id="calculus-1"]').click();
        await page.locator(".cmap-card a", { hasText: "Go in" }).click();
        await page.waitForURL(/#\/track\/calculus-1(\?view=\w+)?$/);
        // A track as its units; a unit goes in to its ideas, between the units around it.
        await eventually("two unit nodes", async () => (await page.locator(".cnode").count()) === 2);
        await page.locator('.cnode[data-id="unit/calculus-1/1"]').click();
        await page.locator(".cmap-card a", { hasText: "Go in" }).click();
        await page.waitForURL(/#\/track\/calculus-1\/0(\?view=\w+)?$/);
        await page.locator(".cmap-band", { hasText: "Unit 1 of 2: Limits" }).waitFor();
        await page.locator('.cnode[data-id="c/limit"]').click();
        await page.locator(".cmap-card", { hasText: "The value a function approaches near a point." }).waitFor();
        await shot("map-unit", false);
        await page.locator(".cmap-card a", { hasText: "More" }).click();
        await page.waitForURL(/#\/concept\/c%2Flimit(\?view=\w+)?$/);
        // A concept in Map view: its gist card first, its neighbours around it.
        await page.locator(".cmap-band", { hasText: "This idea" }).waitFor();
        await page.locator(".cmap-card", { hasText: "The value a function approaches near a point." }).waitFor();
        assert((await page.locator(".cnode").count()) === 3, "the concept's map is not it and its two neighbours");
        // The concept asks for its explainers as it opens: a reload while that is on its way cancels it.
        await page.waitForLoadState("networkidle");
        await page.reload();
        await page.locator(".cmap-band", { hasText: "This idea" }).waitFor();
        await shot("map-concept", false);
        // Its own card's More opens it to read.
        await page.locator(".cmap-card button", { hasText: "More" }).click();
        await page.locator("main .lede", { hasText: "The value a function approaches near a point." }).waitFor();
        assert((await page.getAttribute('#shell-menu [data-view="learn"]', "aria-pressed")) === "true", "More did not switch to Learn");
        await page.goto(base + "/map.html");
        await page.waitForURL(/\/course\.html#\/(map|\?view=atlas)$/);
        await page.locator(".cnode").first().waitFor();
        await pickView(page, "learn");
        noErrors(watch, "the map view");
      });

      await suite.step("course " + name + ": each level offers only the views that show something new, and says progress once", async () => {
        const offered = async (): Promise<string> => (await page.locator("#shell-menu [data-view]").evaluateAll((bs) => bs.map((b) => (b as HTMLElement).dataset.view))).join(",");
        await page.goto(base + "/course.html#/?view=learn");
        await page.locator("h1", { hasText: "Today" }).waitFor();
        assert((await offered()) === "learn,atlas", "today offers " + (await offered()));
        // No track says "0 of N learned": progress shows once there is some.
        assert(!/\b0 of \d+/.test(await page.locator("main").innerText()), "today repeats a zero count");
        await page.goto(base + "/course.html#/track/calculus-1?view=learn");
        await page.locator("h1", { hasText: "Calculus 1" }).waitFor();
        assert((await offered()) === "learn,atlas,walk,wild", "the track offers " + (await offered()));
        assert(!/\b0 of \d+/.test(await page.locator(".units").innerText()), "a unit row repeats a zero count");
        // A track of problems alone has nothing to map, walk or draw from: no View choice at all.
        await page.goto(base + "/course.html#/track/puzzles");
        await page.locator("h1", { hasText: "Puzzles" }).waitFor();
        assert((await page.locator("#shell-menu [data-view]").count()) === 0, "the puzzles track offers views it cannot fill");
        assert(await page.locator("#shell-menu .menu-views").isHidden(), "an empty View choice shows");
        noErrors(watch, "the offered views");
      });

      await suite.step("course " + name + ": Walk goes one idea at a time from the ≡ panel; its link reopens Walk", async () => {
        await page.goto(base + "/course.html#/track/calculus-1?view=learn");
        await page.locator("h1", { hasText: "Calculus 1" }).waitFor();
        await pickView(page, "walk");
        await page.waitForURL(/#\/track\/calculus-1\?view=walk$/);
        const card = page.locator(".walk-card");
        await card.locator("h2", { hasText: "Function" }).waitFor();
        assert((await card.locator(".walk-nav button", { hasText: "Back" }).count()) === 0, "the first stop offers Back");
        await card.locator(".walk-nav button", { hasText: "Next" }).click();
        await card.locator("h2", { hasText: "Limit" }).waitFor();
        await card.locator(".walk-count", { hasText: "Idea 2 of 2" }).waitFor();
        await card.locator(".walk-nav button", { hasText: "Back" }).click();
        await card.locator("h2", { hasText: "Function" }).waitFor();
        await shot("walk-track", false);
        await card.locator("a", { hasText: "Open" }).click();
        await page.waitForURL(/#\/concept\/c%2Ffunction\?view=walk$/);
        await page.locator("h1", { hasText: "Function" }).waitFor();
        await page.locator(".walk-nav a", { hasText: "Next" }).click();
        await page.waitForURL(/#\/concept\/c%2Flimit\?view=walk$/);
        await page.locator("h1", { hasText: "Limit" }).waitFor();
        await page.locator(".walk-card summary", { hasText: "Short" }).click();
        await page.locator(".walk-card .more[open] p", { hasText: "It is the first idea of its section." }).waitFor();
        assert(!(await page.locator(".walk-card .more p").innerText()).includes("The value a function approaches near a point."), "the walk's Short repeats the gist");
        await shot("walk-concept", false);
        // The link alone, in a fresh browser with nothing remembered, opens the same view.
        const fresh = await browser.newContext({ viewport, hasTouch: true });
        const other = await fresh.newPage();
        const otherWatch = watchPage(other);
        await other.goto(page.url());
        await other.locator(".walk-card .walk-count", { hasText: "Idea 2 of 2" }).waitFor();
        assert((await other.getAttribute('#shell-menu [data-view="walk"]', "aria-pressed")) === "true", "the link did not reopen Walk");
        noErrors(otherWatch, "a walk link in a fresh browser");
        await fresh.close();
        // Chosen once, it is kept: a level reached by a plain link opens in Walk too.
        await page.goto(base + "/course.html#/concept/c%2Fderivative");
        await page.locator(".walk-card").waitFor();
        await pickView(page, "learn");
        // A view is kept for each kind of page: the track keeps Walk until Learn is picked on a track.
        await page.goto(base + "/course.html#/track/calculus-1");
        await page.locator(".walk-card").waitFor();
        await pickView(page, "learn");
        noErrors(watch, "the walk");
      });

      await suite.step("course " + name + ": Surprise holds one idea and offers a few ways out; the shelf slides", async () => {
        await page.goto(base + "/course.html#/concept/c%2Flimit?view=learn");
        await page.locator("h1", { hasText: "Limit" }).waitFor();
        await pickView(page, "wild");
        await page.waitForURL(/#\/concept\/c%2Flimit\?view=wild$/);
        await page.locator(".wild-card .index-gist", { hasText: "The value a function approaches near a point." }).waitFor();
        const ways = await page.locator(".wild-ways button").allInnerTexts();
        assert(ways.join(",") === "Another idea,A related idea,A problem", "the ways out are " + ways.join(","));
        await shot("wild-concept", false);
        await page.locator(".wild-ways button", { hasText: "A related idea" }).click();
        await page.waitForURL(/#\/concept\/c%2F(function|derivative)\?view=wild$/);
        await page.goto(base + "/course.html#/concept/c%2Flimit?view=wild");
        await page.locator(".wild-card").waitFor();
        await page.locator(".wild-ways button", { hasText: "Another idea" }).click();
        await page.waitForURL((u) => /#\/concept\/c%2F\w+\?view=wild$/.test(u.hash) && !u.hash.includes("c%2Flimit"));
        await page.goto(base + "/course.html#/concept/c%2Flimit?view=wild");
        await page.locator(".wild-card").waitFor();
        await page.locator(".wild-ways button", { hasText: "A problem" }).click();
        await page.waitForURL(/#\/problem\/p%2Flimit-1$/);
        await page.goto(base + "/course.html#/concept/c%2Flimit?view=wild");
        await page.locator(".shelf").focus();
        await page.keyboard.press("ArrowRight");
        await page.locator(".wild-card h2", { hasText: "Derivative" }).waitFor();
        await page.locator(".wild-card a", { hasText: "Open" }).click();
        await page.waitForURL(/#\/concept\/c%2Fderivative\?view=wild$/);
        await pickView(page, "atlas");
        await page.locator(".cmap-books .books b", { hasText: "A Calculus Book" }).waitFor();
        await pickView(page, "learn");
        noErrors(watch, "surprise");
      });

      await suite.step("course " + name + ": a concept starts at its gist; Short and Deep add to it; a grade is saved", async () => {
        await page.goto(base + "/course.html#/concept/c%2Flimit");
        await page.locator("h1", { hasText: "Limit" }).waitFor();
        const short = page.locator(".depth .short");
        const deep = page.locator(".depth .deep");
        assert((await short.isHidden()) && (await deep.isHidden()), "more than the gist shows first");
        await page.locator('[data-depth="short"]').click();
        assert((await short.isVisible()) && (await deep.isHidden()), "Short did not add the summary alone");
        assert(!(await short.innerText()).includes("The value a function approaches near a point."), "Short repeats the gist");
        await page.locator('[data-depth="deep"]').click();
        await page.locator(".depth .deep", { hasText: "The deep part of Limit." }).waitFor();
        await page.locator('[data-depth="line"]').click();
        assert(await deep.isHidden(), "One line did not go back to the gist");
        assert((await page.locator("a", { hasText: "Ask the tutor" }).count()) === 0, "the tutor is offered while it is off");
        // Spaced repetition waits behind one closed row that says the state in words.
        assert((await page.locator("main", { hasText: "How well you know it" }).count()) === 0, "the recall section is still out in the open");
        const recall = page.locator("details.more", { has: page.locator("summary", { hasText: "Your recall" }) });
        assert(!(await recall.evaluate((d) => (d as HTMLDetailsElement).open)), "the recall row starts open");
        await recall.locator("summary").click();
        await page.locator("button", { hasText: "Good" }).click();
        await page.locator("main [role=status]", { hasText: "Saved. You know this well." }).waitFor();
        // Words where he reads; the number only inside the opened row.
        assert(!/\d\.\d/.test(await recall.locator("summary").innerText()), "the recall row shows a number");
        await recall.locator("summary .muted", { hasText: /^learned · review / }).waitFor();
        await page.locator("details[open] p", { hasText: "Recall strength 1.00" }).waitFor();
        const after = (await (await page.request.get(base + "/api/course/concept/c%2Flimit")).json()) as { concept: { mastery: { due: number | null } } };
        assert(after.concept.mastery.due !== null, "the grade did not reach the server");
        await page.locator("summary", { hasText: "Needs and opens" }).click();
        await page.locator("a.chip", { hasText: "Derivative" }).click();
        await page.locator("h1", { hasText: "Derivative" }).waitFor();
        await shot("concept");
        await page.locator(".crumbs a", { hasText: "Calculus 1" }).click().catch(async () => page.goto(base + "/course.html#/track/calculus-1"));
        await page.locator("h1", { hasText: "Calculus 1" }).waitFor();
        // Every unit starts closed; opening one draws its rows.
        assert((await page.locator(".units > details[open]").count()) === 0, "a unit is open before it is asked for");
        await page.locator(".units > details > summary").first().click();
        await page.locator(".units > details[open] summary", { hasText: "Problems" }).first().click();
        await page.locator(".units > details > summary").nth(1).click();
        await shot("track");
        noErrors(watch, "a concept");
      });

      await suite.step("course " + name + ": a problem checks an answer and gives hints one at a time", async () => {
        await page.goto(base + "/course.html#/problem/p%2Flimit-1");
        await page.locator(".problem-card", { hasText: "Find the limit of 2x" }).waitFor();
        assert((await page.locator("button.btn:not(.quiet)", { hasText: "A hint" }).count()) === 1, "A hint is not the shared button");
        assert((await page.locator("a", { hasText: "Ask the tutor" }).count()) === 0, "the tutor is offered while it is off");
        await page.fill("input[name=answer]", "5");
        await page.click("button:text-is('Check')");
        await page.locator(".verdict", { hasText: "Not yet." }).waitFor();
        for (let i = 1; i <= 2; i++) {
          await page.locator("button", { hasText: "A hint" }).click();
          await eventually("hint " + i, async () => (await page.locator(".hint").count()) === i);
        }
        assert((await page.locator("button", { hasText: "A hint" }).count()) === 0, "the hint button stays with no hint left");
        await page.fill("input[name=answer]", "6");
        await page.click("button:text-is('Check')");
        await page.locator(".verdict", { hasText: "Right." }).waitFor();
        // After a right answer, Next is the one primary action; Check steps down.
        const primaries = (await page.locator("main .btn.primary:visible").allInnerTexts()).map((t) => t.trim());
        assert(primaries.length === 1 && primaries[0]!.startsWith("Next: "), "the primary actions after Right: " + primaries.join(" | "));
        assert((await page.locator("main h1").innerText()).trim() === "Problem" && (await page.locator("main .tabs").count()) === 0, "the problem's place is said by tabs, not the heading");
        await shot("problem");
        await page.goto(base + "/course.html#/problem/p%2Fderiv-1");
        await page.locator(".options label").nth(1).click();
        await page.click("button:text-is('Check')");
        await page.locator(".verdict", { hasText: "Right." }).waitFor();
        await page.goto(base + "/course.html#/problem/p%2Fpuzzle-1");
        await page.locator(".work-note").waitFor();
        noErrors(watch, "problems");
      });

      await suite.step("course " + name + ": each game takes an answer and says right or wrong", async () => {
        await page.goto(base + "/course.html#/game/game%2Fneed%2Fc%2Flimit");
        const fn = page.locator(".opt", { hasText: "Function" });
        await fn.click();
        assert((await fn.getAttribute("aria-pressed")) === "true", "an option did not toggle");
        await page.click("button:text-is('Check')");
        await page.locator(".verdict", { hasText: "Right." }).waitFor();
        await page.goto(base + "/course.html#/game/game%2Fmatch%2F1");
        await page.click("button:text-is('Check')");
        await page.locator(".verdict", { hasText: "Give every statement a name first." }).waitFor();
        const rows = page.locator(".match");
        for (let i = 0; i < (await rows.count()); i++) {
          const statement = await rows.nth(i).locator("label").innerText();
          const name = statement.startsWith("A rule") ? "Function" : statement.startsWith("The value") ? "Limit" : "Derivative";
          await rows.nth(i).locator("select").selectOption({ label: name });
        }
        await page.click("button:text-is('Check')");
        await page.locator(".verdict", { hasText: "Right." }).waitFor();
        await page.goto(base + "/course.html#/game/game%2Folympiad%2F1");
        await page.locator("button", { hasText: "A hint" }).click();
        await page.locator(".hint", { hasText: "Think of powers." }).waitFor();
        await page.locator("a.btn.primary").click();
        await page.locator(".problem-card").waitFor();
        noErrors(watch, "games");
      });

      await suite.step("tutor " + name + ": off, one calm sentence and no input; nothing errs", async () => {
        await page.goto(base + "/tutor.html#concept=c%2Flimit");
        await page.locator("#lede", { hasText: "The tutor is not switched on yet." }).waitFor();
        assert(await page.locator("#ask-form").isHidden(), "the question box shows while the tutor is off");
        assert(await page.locator("#about").isHidden(), "the subject line shows while the tutor is off");
        assert(!/LARA_|server/.test(await page.locator("main").innerText()), "the page speaks to a developer");
        // Blocked, it names the one way on: a tutor model to choose, in Settings.
        const next = page.locator("#off-next a");
        assert((await next.isVisible()) && (await next.innerText()).trim() === "Choose a tutor model" && (await next.getAttribute("href")) === "/settings.html#models-sect", "the tutor off has no way on");
        assert(!/on on /.test(await page.locator("main").innerText()), "the words say \"on on\"");
        await shot("tutor-off");
        noErrors(watch, "the tutor off");
      });

      await suite.step("tutor " + name + ": on, the reply's pointer opens the concept; on a problem, hints before answers", async () => {
        let asked = 0;
        await page.route("**/api/tutor/ask", (r) => {
          asked += 1;
          const body = asked === 1
            ? { on: true, hintLevel: 0, gaveAnswer: false, blocks: [{ kind: "text", text: "Near the point, not at it." }, { kind: "math", latex: "\\sqrt{2} \\in \\mathbb{Z}" }, { kind: "math", latex: "\\text{The integer } x \\text{ is even.}" }, { kind: "concept", conceptId: "c/function" }] }
            : { on: true, hintLevel: asked - 1, gaveAnswer: false, blocks: [{ kind: "hint", level: Math.min(3, asked - 1), text: asked === 2 ? "Put x = 3 in." : "Then 2x is 2 times 3." }] };
          return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
        });
        // On, with one turn the server kept from an earlier visit.
        const kept = { question: "What is a function?", about: { concept: "c/function" }, blocks: [{ kind: "text", text: "One output for each input." }], hintLevel: 0, gaveAnswer: false };
        // GET /api/tutor, with or without a place's query: each place keeps its own conversation.
        const state = /\/api\/tutor(\?.*)?$/;
        await page.route(state, (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ v: 1, on: true, reason: null, turns: [kept] }) }));
        await page.goto(base + "/course.html#/concept/c%2Flimit");
        await page.locator("a", { hasText: "Ask the tutor" }).click();
        await page.waitForURL(/\/tutor\.html#concept=c%2Flimit(\?view=\w+)?$/);
        await page.locator("#about-name", { hasText: "Limit" }).waitFor();
        await page.locator(".msg.tutor", { hasText: "One output for each input." }).waitFor();
        assert((await page.locator(".bar .crumbs").innerText()).trim() === "Tutor", "the subject is named twice");
        await page.fill("#q", "Why is a limit not the value?");
        await page.keyboard.press("Enter");
        await page.locator(".msg.tutor", { hasText: "Near the point, not at it." }).waitFor();
        assert((await page.inputValue("#q")) === "", "the box was not cleared after an answer");
        // A root sign is drawn as a stroke that meets its bar, never as a filled wedge; a sentence sent as
        // mathematics reads as a sentence, with only its symbol set as mathematics.
        const roots = await page.locator(".msg.tutor .bmath svg.math path").evaluateAll((ps) => ps.map((p) => p.getAttribute("fill") + "/" + p.getAttribute("stroke")));
        assert(roots.length > 0 && roots.every((r) => r === "none/currentColor"), "a root sign is not a plain stroke: " + roots.join(", "));
        assert((await page.locator(".msg.tutor .bmath svg.math text", { hasText: "ℤ" }).count()) === 1, "the integers are not drawn as a double-struck Z");
        const sentence = page.locator(".msg.tutor p", { hasText: "The integer" });
        assert((await sentence.count()) === 1 && (await sentence.locator(".imath").count()) === 1, "a sentence sent as mathematics is not read as text");
        // The pointer is one quiet line, not a chip, and it opens the idea.
        assert((await page.locator(".msg.tutor .chip").count()) === 0, "the tutor's pointer is a chip again");
        await page.locator(".msg.tutor .ref a", { hasText: "Function" }).click();
        await page.waitForURL(/\/course\.html#\/concept\/c%2Ffunction(\?view=\w+)?$/);
        await page.waitForLoadState("networkidle");
        await page.goto(base + "/tutor.html#problem=p%2Flimit-1");
        await page.fill("#q", "Help me start.");
        await page.click("#ask");
        await page.locator(".msg.tutor .hint").first().waitFor();
        await page.locator("button", { hasText: "A bigger hint" }).click();
        await eventually("a second hint", async () => (await page.locator(".msg.tutor .hint").count()) === 2);
        // The bigger hint says more than the first: no hint is shown twice.
        const hints = (await page.locator(".msg.tutor .hint").allInnerTexts()).map((h) => h.trim());
        assert(new Set(hints).size === hints.length, "a hint is said twice: " + hints.join(" | "));
        await shot("tutor-on");
        await page.click("#about-drop");
        assert(await page.locator("#about").isHidden(), "the subject was not dropped");
        await page.waitForLoadState("networkidle");
        await page.unroute("**/api/tutor/ask");
        await page.unroute(state);
        noErrors(watch, "the tutor on");
      });

      await suite.step("course " + name + ": every control is reached by keyboard and has a name", async () => {
        for (const [where, url, mark] of [["today", "/course.html#/", ".next-card"], ["concept", "/course.html#/concept/c%2Flimit", ".depth-seg"], ["problem", "/course.html#/problem/p%2Flimit-1", ".problem-card"], ["walk", "/course.html#/concept/c%2Flimit?view=walk", ".walk-card"], ["surprise", "/course.html#/concept/c%2Flimit?view=wild", ".wild-card"], ["tutor", "/tutor.html", "#lede"]] as const) {
          await page.goto(base + url);
          await page.locator(mark).first().waitFor();
          await page.waitForLoadState("networkidle");
          await checkKeyboard(page, where);
        }
        noErrors(watch, "keyboard");
      });
      await ctx.close();
    }

    await suite.step("course: check my steps, only when the math service is ready", async () => {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      const config = (await (await page.request.get(base + "/api/config")).json()) as { math?: { ready?: unknown } };
      if (config.math?.ready === true) {
        const res = await page.request.post(base + "/api/math/check-steps", { data: { steps: ["x+x", "2x", "3x"], syntax: "latex" } });
        assert(res.status() === 200, "check-steps answered " + res.status());
        const reply = (await res.json()) as { pairs?: unknown[] };
        assert(Array.isArray(reply.pairs) && reply.pairs.length === 2, "check-steps gave no verdict per step");
      } else console.log("     (skipped: /api/config says the math service is not ready)");
      await ctx.close();
    });

    await suite.step("course: reduced motion and dark draw the map with no error", async () => {
      const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, colorScheme: "dark", reducedMotion: "reduce" });
      const page = await ctx.newPage();
      const watch = watchPage(page);
      await page.goto(base + "/course.html#/map");
      await page.locator(".cnode").first().click();
      await page.locator(".cmap-card:not([hidden])").waitFor();
      await page.screenshot({ path: join(shots, "ipad-dark-course-map.png") });
      noErrors(watch, "dark map");
      await ctx.close();
    });
  } finally {
    await server.stop();
  }
}
