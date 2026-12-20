/**
 * What the owner saw live, each checked on its own lara-server in this process (a fake tutor model,
 * no network, a small course with a numbered idea and mathematics in a gist), at 1180x820 and
 * 390x844: Lean's "Check again" (C), numbered ideas kept out of Surprise and the gist's maths drawn
 * (D), search rows that draw maths, name the page by its title, list kept explainers and never show
 * Lean's own status (E), the view panel, the view kept for each kind of page, one primary action, a
 * map that says "This idea" once, the back chip's name, checked lines lined up at "=", and \lim
 * drawn as one upright word (F), and Start over on My hand, behind More, with a confirm (G).
 */
import { tempDir } from "./test-tmp.ts";
import { mkdir, rm, writeFile } from "node:fs/promises";

import { dirname, join } from "node:path";
import type { Browser, Page } from "playwright";
import { toJson } from "../../../packages/karta/src/index.ts";
import type { Model, Request } from "../../../packages/uttag/src/index.ts";
import { builtCourse, courseGraph } from "../../../apps/lara-server/src/course-fixture.ts";
import { startServer as startLara } from "../../../apps/lara-server/src/index.ts";
import { FAKE_EXPLAINER } from "./explainers.ts";
import { stored, writeAndNext } from "./hand.ts";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { pressDot } from "./notebook.ts";

const GIST = "The value $\\lim_{x \\to a} f(x)$ that a function approaches, as $2 \\cdot 3$ is six.";

/** The fixture course, with Derivative named only by its number and Limit's gist holding mathematics. */
function courseFiles(): [string, string][] {
  const g = courseGraph();
  const graph = {
    ...g,
    concepts: g.concepts.map((c) =>
      c.id === "c/derivative" ? { ...c, title: "Theorem 1.3", label: "Theorem 1.3", numbered: true } : c.id === "c/limit" ? { ...c, one_line: GIST } : c,
    ),
  };
  return [...builtCourse().files].map(([name, text]) => [name, name === "course-graph.json" ? toJson(graph) : text]);
}

function fakeTutor(): Model {
  return {
    id: "fake-tutor",
    async complete(request: Request) {
      const json = request.tag?.startsWith("explainer") ? FAKE_EXPLAINER : { blocks: [{ kind: "text", text: "Yes." }] };
      return { text: JSON.stringify(json), json, usage: { inputTokens: 0, outputTokens: 0 }, model: "fake-tutor" };
    },
  };
}

async function fixesServer(): Promise<{ base: string; stop(): Promise<void> }> {
  const data = await tempDir("lara-fixes-browser-");
  for (const [name, text] of courseFiles()) {
    const path = join(data, "course", name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  }
  const running = await startLara({
    port: 0, tailscale: false, allowHosts: [], dev: false, dataDir: data, log: () => undefined,
    env: () => undefined,
    fetch: (async () => {
      throw new Error("no network in the browser test");
    }) as unknown as typeof globalThis.fetch,
    tutorModel: fakeTutor(),
  });
  return {
    base: "http://127.0.0.1:" + running.port,
    async stop() {
      running.stop();
      await rm(data, { recursive: true, force: true });
    },
  };
}

const sideways = (page: Page): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const primaries = (page: Page, scope = "main"): Promise<number> => page.locator(scope + " .btn.primary:visible").count();
const viewShown = async (page: Page): Promise<string> => (await page.getAttribute("main", "data-view")) ?? "";

async function region(page: Page, base: string, pg: string, id: string, rect: { x: number; y: number; w: number; h: number }, result: Record<string, unknown>): Promise<void> {
  const put = await page.request.put(base + "/api/canvas/region", { data: { page: pg, region: { id, rect, strokeIds: [] } } });
  assert(put.ok(), "PUT region answered " + put.status());
  const res = await page.request.post(base + "/api/canvas/region/" + id + "/result", { data: { page: pg, result } });
  assert(res.ok(), "POST result answered " + res.status() + " " + (await res.text()));
}

export async function fixesSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const server = await fixesServer();
  const { base } = server;
  // Made once, on the first size: both sizes then find the same one kept explainer.
  let explainer = "";
  try {
    for (const [name, viewport] of [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const) {
      const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2, colorScheme: "light" });
      const page = await ctx.newPage();
      const watch = watchPage(page);
      const shot = async (what: string, fullPage = false): Promise<void> => {
        await page.screenshot({ path: join(shots, name + "-fixes-" + what + ".png"), fullPage, animations: "disabled" });
        assert((await sideways(page)) <= 0, what + ": the page scrolls sideways at " + name + " size");
      };

      await suite.step("fixes " + name + ": a numbered idea is no surprise; the gist's maths is drawn; one primary action; the map says This idea once", async () => {
        await page.goto(base + "/course.html#/track/calculus-1?view=wild");
        await page.locator(".wild-card").waitFor();
        // Function and Limit; "Theorem 1.3" says nothing by its title, so the shelf leaves it out.
        assert((await page.getAttribute(".shelf", "max")) === "1", "the shelf holds " + (Number(await page.getAttribute(".shelf", "max")) + 1) + " ideas, not 2");
        await page.locator(".shelf").focus();
        for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
        assert(!/Theorem 1\.3/.test(await page.locator(".wild-card").innerText()), "Surprise offers the numbered idea");
        assert((await primaries(page)) === 1, "the track's Surprise has " + (await primaries(page)) + " primary actions");
        await page.goto(base + "/course.html#/concept/c%2Flimit?view=wild");
        // Only the hash changed, so the track's Surprise stays on screen until the concept is read; slid to
        // Limit, it too draws Limit's maths in a wild card, with Open as its primary. Wait for the concept's own heading.
        await page.locator('main[data-view="wild"] .head h1', { hasText: "Limit" }).waitFor();
        await page.locator(".wild-card .index-gist .imath svg").first().waitFor();
        assert((await primaries(page)) === 1, "Surprise on a concept has " + (await primaries(page)) + " primary actions");
        assert((await page.locator("main .btn.primary:visible").innerText()).trim() === "Another idea", "the one primary action is not Another idea");
        await shot("surprise-concept", true);
        await page.goto(base + "/course.html#/concept/c%2Flimit?view=learn");
        const lede = page.locator("main .head .lede");
        await lede.locator(".imath svg").nth(1).waitFor();
        const words = await lede.innerText();
        assert(!/[$\\]/.test(words), "the gist shows raw LaTeX or money signs: " + words);
        await shot("concept-gist");
        await page.goto(base + "/course.html#/concept/c%2Flimit?view=atlas");
        await page.locator(".cmap-band", { hasText: "This idea" }).waitFor();
        // Counted in the words themselves (a band may be set in capitals by its style), shown ones only.
        const times = await page.locator("main").evaluate((m) => [...m.querySelectorAll("*")].filter((e) => e.children.length === 0 && (e as HTMLElement).offsetParent !== null && /This idea/i.test(e.textContent ?? "")).length);
        assert(times === 1, "the concept's map says This idea " + times + " times");
        await shot("concept-map");
        noErrors(watch, "numbered ideas and maths " + name);
      });

      await suite.step("fixes " + name + ": picking a view closes the panel; the view is kept for each kind of page, and Learn when not offered", async () => {
        // Fresh in this context: the track was last shown in Surprise and the concept in Map.
        await page.goto(base + "/course.html#/concept/c%2Ffunction");
        await page.locator("h1", { hasText: "Function" }).waitFor();
        assert((await viewShown(page)) === "atlas", "the concept did not keep its own view (Map): " + (await viewShown(page)));
        await page.locator(".bar .menu-btn").click();
        await page.locator("#shell-menu").waitFor({ state: "visible" });
        await page.locator('#shell-menu [data-view="walk"]').click();
        await eventually("the panel closed", async () => page.locator("#shell-menu").isHidden());
        await eventually("Walk shown", async () => (await viewShown(page)) === "walk");
        await page.goto(base + "/course.html#/track/calculus-1");
        await page.locator("h1", { hasText: "Calculus 1" }).waitFor();
        assert((await viewShown(page)) === "wild", "the track took the concept's view: " + (await viewShown(page)));
        await page.goto(base + "/course.html#/");
        await page.locator("h1", { hasText: "Today" }).waitFor();
        assert((await viewShown(page)) === "learn", "today took another kind's view: " + (await viewShown(page)));
        // Puzzles offers no view: whatever a track keeps, it is drawn in Learn.
        await page.goto(base + "/course.html#/track/puzzles");
        await page.locator("h1", { hasText: "Puzzles" }).waitFor();
        assert((await viewShown(page)) === "learn", "a track with no Surprise is drawn in " + (await viewShown(page)));
        noErrors(watch, "views " + name);
      });

      let pg = "";
      await suite.step("fixes " + name + ": search lists a kept explainer, draws maths, names the page by its title, and never shows Lean's status", async () => {
        if (explainer === "") {
          const made = await page.request.post(base + "/api/explainers/make", { data: { concept: "c/limit" } });
          assert(made.ok(), "making an explainer answered " + made.status() + " " + (await made.text()));
          explainer = (((await made.json()) as { explainer?: { id?: string } }).explainer?.id) ?? "";
          assert(explainer !== "", "the made explainer has no id");
        }
        const created = await page.request.post(base + "/api/pages", { data: { title: "Limits by hand " + name } });
        assert(created.ok(), "POST /api/pages answered " + created.status());
        pg = ((await created.json()) as { page: { id: string } }).page.id;
        await region(page, base, pg, "math-" + name, { x: 60, y: 80, w: 240, h: 120 }, { kind: "latex", latex: "\\lim_{x \\to 3} 2x = 6 \\\\ 2 \\cdot 3 = 6" });
        await region(page, base, pg, "lean-" + name, { x: 60, y: 260, w: 240, h: 80 }, {
          kind: "lean", latex: "2+2=4", lean: { statement: "theorem sum_four : 2 + 2 = 4", checked: "not-run" },
          note: 'Lean did not check this: Lean is busy warming up. Try "Check again" in a minute.',
        });
        await page.goto(base + "/?page=" + pg);
        await page.locator("#overlay .handle").first().waitFor();
        const search = async (q: string): Promise<void> => {
          await page.click(".menu-btn");
          await page.locator("#shell-menu").waitFor({ state: "visible" });
          await page.fill("#shell-menu input[type=search]", q);
          await page.press("#shell-menu input[type=search]", "Enter");
          await eventually("the search answered", async () => !/Searching/.test((await page.locator("#shell-menu .menu-note").textContent()) ?? ""));
        };
        await search("cdot");
        const row = page.locator("#shell-menu .menu-hits a.row", { hasText: "Limits by hand " + name }).first();
        await row.waitFor();
        assert((await row.locator("b .imath svg").count()) === 1, "the row's LaTeX is not drawn");
        const rowWords = await row.innerText();
        assert(!rowWords.includes("\\"), "the row shows raw LaTeX: " + rowWords);
        assert(rowWords.includes("Limits by hand " + name) && !rowWords.includes(pg), "the row does not name its page by its title: " + rowWords);
        await shot("search-maths");
        await page.keyboard.press("Escape");
        await search("limit");
        const x = page.locator("#shell-menu .menu-explainers a.row");
        await x.first().waitFor();
        assert((await x.count()) === 1, (await x.count()) + " explainer rows");
        assert((await x.getAttribute("href")) === "/paj.html#x/" + explainer, "the explainer row opens " + (await x.getAttribute("href")));
        assert((await x.innerText()).trim() === FAKE_EXPLAINER.title, "the explainer row is not just its title: " + (await x.innerText()));
        await shot("search-explainers");
        await page.keyboard.press("Escape");
        await search("warming");
        assert((await page.locator("#shell-menu .menu-hits").isHidden()), "Lean's own status was found as a note");
        await page.keyboard.press("Escape");
        noErrors(watch, "search " + name);
      });

      await suite.step("fixes " + name + ": a Lean statement Lean did not check offers Check again as its one primary action", async () => {
        await page.goto(base + "/?page=" + pg);
        const id = "lean-" + name;
        await pressDot(page, '#overlay .handle[aria-controls="card-' + id + '"]');
        const card = page.locator("#card-" + id);
        await card.waitFor({ state: "visible" });
        const again = card.locator('button[data-act="check-lean"]');
        assert((await again.innerText()).trim() === "Check again", "the card's action is " + (await again.innerText()));
        assert((await primaries(page, "#card-" + id)) === 1, "the card has " + (await primaries(page, "#card-" + id)) + " primary actions");
        await shot("lean-check-again");
        const [res] = await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/canvas/region/" + id + "/check-lean")), again.click()]);
        assert(res.status() === 200, "Check again answered " + res.status());
        // No math service on a test server: Lean still did not check it, and it says so, with Check again offered again.
        await eventually("the card drawn again", async () => (await card.locator('button[data-act="check-lean"]').innerText()).trim() === "Check again");
        assert(/^Not checked by Lean/.test(((await card.locator(".result-foot .k").textContent()) ?? "").trim()), "the card's line: " + (await card.locator(".result-foot .k").textContent()));
        noErrors(watch, "check again " + name);
      });

      await suite.step("fixes " + name + ": checked lines stand with their = under one another; the back chip says where it goes", async () => {
        const id = "steps-" + name;
        const latex = "x^2 - 4 = 0 \\\\ x^2 = 4 \\\\ x = 2";
        await region(page, base, pg, id, { x: 60, y: 420, w: 260, h: 150 }, { kind: "latex", latex });
        await region(page, base, pg, id, { x: 60, y: 420, w: 260, h: 150 }, { kind: "latex", latex, steps: [{ from: 0, to: 1, verdict: "equal" }, { from: 1, to: 2, verdict: "not-equal" }] });
        await page.goto(base + "/?page=" + pg + "&back=" + pg);
        const rhs = page.locator('#overlay [data-plate="' + id + '"] .checked-lines .tex.rhs');
        await eventually("three checked lines", async () => (await rhs.count()) === 3);
        const lefts = await rhs.evaluateAll((es) => es.map((e) => Math.round(e.getBoundingClientRect().left)));
        assert(Math.max(...lefts) - Math.min(...lefts) <= 1, "the = do not line up: " + lefts.join(", "));
        await shot("steps-aligned");
        const chip = page.locator("#back-chip");
        await chip.waitFor({ state: "visible" });
        assert((await chip.getAttribute("aria-label")) === "Back to the page you came from", "the back chip is named " + (await chip.getAttribute("aria-label")));
        noErrors(watch, "steps and back " + name);
      });

      await suite.step("fixes " + name + ": a kept explainer draws \\lim as one upright word", async () => {
        await page.goto(base + "/paj.html#x/" + explainer);
        await page.locator(".paj-player svg").first().waitFor();
        // The second step writes \\lim on its card: go to it (one scene a step), then scrub until it is on the stage.
        await page.getByRole("button", { name: "Next scene" }).click();
        await eventually("the second step", async () => (await page.locator('.paj-chips [aria-current="step"]').getAttribute("data-scene")) === "1");
        const scrub = page.getByLabel("Position in scene");
        const max = Number((await scrub.getAttribute("max")) ?? "0");
        assert(max > 0, "the scrubber has no length");
        let found = false;
        for (let i = 1; i <= 60 && !found; i++) {
          await scrub.fill(String(Math.round((max * i) / 60)));
          const texts = await page.locator(".paj-player svg text").allTextContents();
          assert(!(texts.includes("l") && texts.includes("i") && texts.includes("m")), "lim is drawn as letters: " + texts.join(" "));
          found = texts.includes("lim");
        }
        assert(found, "\\lim is never drawn as one word on the stage");
        const style = await page.locator(".paj-player svg text", { hasText: /^lim$/ }).first().evaluate((t) => getComputedStyle(t).fontStyle);
        assert(style === "normal", "lim is drawn " + style);
        await shot("explainer-lim");
        noErrors(watch, "lim " + name);
      });

      await suite.step("fixes " + name + ": My hand saves by itself; Start over sits in the hand's settings, asks once, clears the whole hand, and Undo brings it back", async () => {
        await page.goto(base + "/hand.html#walk");
        await page.locator("#walk:not([hidden])").waitFor();
        await writeAndNext(page);
        await page.click(".walk-close");
        await page.locator("#walk").waitFor({ state: "hidden" });
        await eventually("saved by itself", async () => Object.values((await stored(page, base)).progress?.entries ?? {}).some((e) => e.status === "accepted"), 10_000);
        const chips = page.locator(".glyph-chip");
        const n = await chips.count();
        assert(n > 0, "no shape on Your hand after writing a word");
        await page.locator("details.more", { hasText: "Settings for your hand" }).locator("summary").click();
        await page.getByRole("button", { name: "Start over with the whole hand" }).click();
        const words = page.locator("#restart-words");
        assert(/^Clear all \d+ shapes? you trained\?$/.test((await words.innerText()).trim()), "the confirm says " + (await words.innerText()));
        await shot("hand-start-over-ask", true);
        await page.getByRole("button", { name: "Keep them" }).click();
        assert((await chips.count()) === n, "Keep them cleared shapes");
        await page.getByRole("button", { name: "Start over with the whole hand" }).click();
        // The destructive act is the red button inside its confirm.
        assert(await page.locator("#restart-yes.btn.danger").isVisible(), "Clear the whole hand is not the danger button");
        await page.getByRole("button", { name: "Clear the whole hand" }).click();
        await eventually("no shape left", async () => (await chips.count()) === 0);
        // Then a note with one action, Undo, which takes the focus and brings every shape back.
        await page.locator("#hand-toast:not([hidden])").waitFor();
        assert(((await page.textContent("#hand-toast .t")) ?? "") === "Cleared " + n + (n === 1 ? " shape." : " shapes."), "the note says " + (await page.textContent("#hand-toast .t")));
        assert((await page.evaluate(() => document.activeElement?.id)) === "restart-undo", "Undo does not have the focus");
        await page.click("#restart-undo");
        await eventually("every shape back", async () => (await chips.count()) === n);
        await page.locator("#hand-toast").waitFor({ state: "hidden" });
        await page.getByRole("button", { name: "Start over with the whole hand" }).click();
        await page.getByRole("button", { name: "Clear the whole hand" }).click();
        await eventually("no shape left", async () => (await chips.count()) === 0);
        await eventually("the cleared hand is saved", async () => !Object.values((await stored(page, base)).progress?.entries ?? {}).some((e) => e.status === "accepted"), 10_000);
        assert(await page.locator("#restart").isHidden(), "Start over shows on an empty hand");
        await shot("hand-cleared", true);
        noErrors(watch, "start over " + name);
      });
      await ctx.close();
    }
  } finally {
    await server.stop();
  }
}
