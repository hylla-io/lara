/**
 * What a real-model check on the live app found, each checked on its own lara-server in this process (a fake tutor
 * model whose calls a ledger records with a cost, no network, the course fixture, and the six real agent-made
 * explainers copied into its data folder), at 1180x820 and 390x844:
 * - Watch plays one scene a step: step chips, previous and next (arrow keys too), the step's own caption, and a step
 *   with no picture shows its words and maths on the stage (4);
 * - "$7x + 9$" is maths, never money, in Watch and Read (2); titles and gists with maths are drawn in the list, the
 *   trail and the Read heading (3);
 * - a new idea the course holds ("Functions") is linked, not listed as new (6);
 * - Lean's words say only what Lean established: proved, false, undecided, or read but not tried (1);
 * - an answer and a new explainer say what they cost, once, and the Tutor page today's total; the unit chip goes to
 *   the unit; an empty hand shows no "start over" (7, 8).
 */
import { tempDir } from "./test-tmp.ts";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";

import { dirname, join } from "node:path";
import type { Browser, Page } from "playwright";
import type { LedgerEntry, Model, Request } from "../../../packages/uttag/src/index.ts";
import { builtCourse } from "../../../apps/lara-server/src/course-fixture.ts";
import { startServer as startLara } from "../../../apps/lara-server/src/index.ts";
import { FAKE_EXPLAINER } from "./explainers.ts";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { pressDot } from "./notebook.ts";

const REAL_EXPLAINERS = join(import.meta.dir, "..", "..", "..", "data", "explainers");
const CONTRAPOSITIVE = "04b917df-86f7-4763-8458-2d7bd4a0e891";
const TRIG = "c761c6bc-8638-46c7-954b-0d5ad976ac19";
const CAUCHY = "fac5aa16-33c0-4841-8b18-6497530bee61";
const DERIVATIVE = "a6b56d16-81b4-4c23-a27a-d393e75dcccf";
const KNOWN_IDEA = "0f000000-0000-4000-8000-000000000001";

export async function liveServer(): Promise<{ base: string; stop(): Promise<void> }> {
  const data = await tempDir("lara-livecheck-browser-");
  for (const [name, text] of builtCourse().files) {
    const path = join(data, "course", name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  }
  // The six real explainers, read from the repository's data folder and copied: nothing there is written.
  await mkdir(join(data, "explainers"), { recursive: true });
  for (const f of await readdir(REAL_EXPLAINERS)) if (f.endsWith(".json")) await writeFile(join(data, "explainers", f), await readFile(join(REAL_EXPLAINERS, f), "utf8"));
  const known = { v: 1, id: KNOWN_IDEA, madeAt: 1, model: "fake", for: { place: null, question: "q" }, doc: { ...FAKE_EXPLAINER, concepts: [], newIdeas: [{ name: "Functions" }, { name: "Squeeze theorem" }] } };
  await writeFile(join(data, "explainers", KNOWN_IDEA + ".json"), JSON.stringify(known) + "\n");
  const ledger: LedgerEntry[] = [];
  const model: Model = {
    id: "fake-tutor",
    async complete(request: Request) {
      const json = request.tag?.startsWith("explainer") ? FAKE_EXPLAINER : { blocks: [{ kind: "text", text: "Yes, $7x + 9$ is odd when $x$ is even." }] };
      ledger.push({ at: Date.now(), tag: request.tag ?? "tutor", model: "fake-tutor", inputTokens: 1, outputTokens: 1, costUsd: 0.0412, outcome: "ok" });
      return { text: JSON.stringify(json), json, usage: { inputTokens: 1, outputTokens: 1, costUsd: 0.0412 }, model: "fake-tutor" };
    },
  };
  const running = await startLara({
    port: 0, tailscale: false, allowHosts: [], dev: false, dataDir: data, log: () => undefined,
    env: () => undefined,
    fetch: (async () => {
      throw new Error("no network in the browser test");
    }) as unknown as typeof globalThis.fetch,
    tutorModel: model,
    tutorCost: { kind: "list-price-subscription", now: () => Date.now(), entries: async () => ledger },
  });
  return {
    base: "http://127.0.0.1:" + running.port,
    async stop() {
      running.stop();
      await rm(data, { recursive: true, force: true });
    },
  };
}

async function region(page: Page, base: string, pg: string, id: string, rect: { x: number; y: number; w: number; h: number }, result: Record<string, unknown>): Promise<void> {
  const put = await page.request.put(base + "/api/canvas/region", { data: { page: pg, region: { id, rect, strokeIds: ["ink-" + id] } } });
  assert(put.ok(), "PUT region answered " + put.status());
  const res = await page.request.post(base + "/api/canvas/region/" + id + "/result", { data: { page: pg, result } });
  assert(res.ok(), "POST result answered " + res.status() + " " + (await res.text()));
}

const sideways = (page: Page): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

export async function liveCheckSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  // The six real explainers live in the repository's data folder, which a fresh checkout does not have: that is one
  // failed step that says so, not a crash that stops every step after it.
  let server: Awaited<ReturnType<typeof liveServer>>;
  try {
    server = await liveServer();
  } catch (e) {
    await suite.step("livecheck: its server starts with the six real explainers from data/explainers", async () => {
      throw new Error("could not start: " + (e as Error).message);
    });
    return;
  }
  try {
    for (const [name, viewport] of [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const) {
      const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2, colorScheme: name === "ipad" ? "light" : "dark" });
      const page = await ctx.newPage();
      const watch = watchPage(page);
      const shot = (what: string, full = false) => page.screenshot({ path: join(shots, name + "-livecheck-" + what + ".png"), fullPage: full });
      const base = server.base;
      const current = page.locator('.paj-chips [aria-current="step"]');

      await suite.step("livecheck " + name + ": the Explainers list, the trail and the Read heading draw a title's maths, never raw LaTeX", async () => {
        await page.goto(base + "/paj.html");
        await page.locator("#my-explainers a.row").first().waitFor();
        const rows = await page.locator("#my-explainers").innerText();
        assert(!rows.includes("$") && !rows.includes("\\"), "a list row shows raw LaTeX: " + rows.slice(0, 300));
        const trigRow = page.locator('#my-explainers a[data-explainer="' + TRIG + '"]');
        assert((await trigRow.locator("b svg").count()) >= 1, "the title with maths is not drawn in its row");
        assert((await page.locator('#my-explainers a[data-explainer="' + CONTRAPOSITIVE + '"] span svg').count()) >= 2, "the gist's maths is not drawn in its row");
        // A row is one line of words: its maths stays in the line, never a block that breaks the row.
        assert((await page.locator("#my-explainers .bmath").count()) === 0, "a list row breaks on a display formula");
        await shot("list", true);
        await page.goto(base + "/paj.html#x/" + TRIG + "?view=read");
        await page.locator("#read-h svg").first().waitFor();
        // The heading's maths is the heading's size, not a body-size picture in a large line.
        const scale = await page.locator("#read-h svg").first().evaluate((s) => s.getBoundingClientRect().height / parseFloat(getComputedStyle(s.closest("h1")!).fontSize));
        assert(scale > 0.8, "the heading's maths is drawn at " + scale.toFixed(2) + " of the heading's size");
        // Focused by the page on arrival, the heading shows no ring: rings are for what a keyboard reaches.
        assert((await page.locator("#read-h").evaluate((h) => getComputedStyle(h).outlineStyle)) === "none", "the heading the page focused shows a ring");
        const heading = await page.locator("#read-h").innerText();
        assert(!heading.includes("$") && !heading.includes("\\"), "the Read heading shows raw LaTeX: " + heading);
        const crumb = page.locator(".bar .crumbs [aria-current]");
        assert((await crumb.locator("svg").count()) >= 1, "the trail does not draw the title's maths");
        assert(!((await crumb.innerText()).includes("$")), "the trail shows a dollar sign");
        assert(!(await page.title()).includes("$"), "the page title shows a dollar sign: " + (await page.title()));
        await shot("read-title");
        noErrors(watch, "titles " + name);
      });

      await suite.step("livecheck " + name + ": the contrapositive's \"$7x + 9$\" is maths in Read, never money", async () => {
        await page.goto(base + "/paj.html#x/" + CONTRAPOSITIVE + "?view=read");
        const example = page.locator("#read-steps > li").nth(3);
        await example.locator("svg").first().waitFor();
        const text = (await example.innerText()).replace(/\s+/g, " ");
        assert(!text.includes("$"), "Read shows a dollar sign in the example: " + text);
        assert(/ is even, then /.test(text), "the words around the maths run together: " + text);
        assert((await example.locator("p svg").count()) >= 3, "the example's formulas are not drawn");
        await shot("read-contrapositive", true);
        noErrors(watch, "read money " + name);
      });

      await suite.step("livecheck " + name + ": Watch is one scene a step: chips, previous and next, arrow keys, and the step's own caption", async () => {
        await page.goto(base + "/paj.html#x/" + CONTRAPOSITIVE + "?view=watch");
        await page.locator(".paj-player svg").first().waitFor();
        const chips = page.locator(".paj-chips button");
        await eventually("eight step chips", async () => (await chips.count()) === 8);
        // Chapters: short titles, never a cut sentence; a formula in a chip is the chip's size; the row fades where it has more.
        for (const c of (await chips.allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim())) assert(c.length <= 36 && !/\b(the|a|an|of|is|for|to|as|by)$/i.test(c), "a chip reads as a cut sentence: " + c);
        // The formula's own em against the chip's words: its largest glyph's font size, scaled as the picture is shown. A
        // box's height is no measure: a bare "$x$" is as large as the words and still lower than a line of them.
        const chipMath = await page.locator(".paj-chips button svg").evaluateAll((ss) =>
          ss.map((s) => {
            const svg = s as SVGSVGElement;
            const shown = svg.getBoundingClientRect().height / svg.viewBox.baseVal.height;
            const glyph = Math.max(...[...svg.querySelectorAll("text")].map((t) => parseFloat(getComputedStyle(t).fontSize)));
            return (glyph * shown) / parseFloat(getComputedStyle(svg.closest("button")!).fontSize);
          }),
        );
        assert(chipMath.length > 0, "no chip draws maths");
        assert(chipMath.every((k) => k > 0.95 && k < 1.1), "a chip's maths is not the size of its words: " + chipMath.map((k) => k.toFixed(2)).join(", "));
        const fade = await page.locator(".paj-chips ol").evaluate((o) => ({ over: o.scrollWidth > o.clientWidth + 2, right: o.hasAttribute("data-more-right"), cls: o.classList.contains("fade-x") }));
        assert(fade.cls && fade.right === fade.over, "the chip row does not fade where it has more: " + JSON.stringify(fade));
        assert(await chips.first().isVisible(), "the step chips are hidden");
        assert(await page.getByRole("button", { name: "Next scene" }).isVisible(), "Next is hidden");
        assert(((await current.getAttribute("data-scene")) ?? "") === "0", "the first step is not the current one");
        // A step with no picture: its words and maths are on the stage, not an empty dark stage.
        await page.getByLabel("Position in scene").fill("1000");
        const drawn = await page.locator(".paj-player svg path, .paj-player svg text").count();
        assert(drawn > 20, "the first step, which has no picture, draws " + drawn + " shapes");
        await shot("watch-words");
        // The example's chip: its caption is the example's, with "$7x + 9$" drawn.
        await chips.nth(3).click();
        await eventually("step 4 current", async () => (await current.getAttribute("data-scene")) === "3");
        // Paused, a step opens on its finished picture; its caption from the start is the example's.
        assert(Number(await page.getByLabel("Position in scene").inputValue()) > 0, "a step opened while paused shows an empty stage");
        await page.getByLabel("Position in scene").fill("0");
        const caption = page.locator(".paj-captions [aria-current=true]");
        await eventually("the example's caption", async () => /is even/.test((await caption.textContent()) ?? ""));
        const said = ((await caption.textContent()) ?? "").replace(/\s+/g, " ");
        assert(!said.includes("$") && !/iseven/.test(said), "the caption runs maths and words together: " + said);
        assert((await caption.locator("svg").count()) >= 1, "the caption's maths is not drawn");
        // The stage stays where it was: moving the chip row into sight scrolls nothing else.
        const stage = await page.locator(".paj-player svg").first().boundingBox();
        assert(stage && stage.x >= -1 && stage.x + stage.width <= viewport.width + 1, "the stage is pushed sideways: " + JSON.stringify(stage));
        await page.getByLabel("Position in scene").fill("1000");
        assert((await page.locator(".paj-player svg path, .paj-player svg text").count()) > 10, "the example step, which has no picture, shows nothing");
        await shot("watch-example");
        await page.getByRole("button", { name: "Next scene" }).click();
        await eventually("step 5 current", async () => (await current.getAttribute("data-scene")) === "4");
        await page.getByRole("button", { name: "Previous scene" }).click();
        await eventually("back to step 4", async () => (await current.getAttribute("data-scene")) === "3");
        await page.getByRole("button", { name: "Play" }).focus();
        await page.keyboard.press("ArrowRight");
        await eventually("the arrow key steps on", async () => (await current.getAttribute("data-scene")) === "4");
        await page.keyboard.press("Home");
        await eventually("Home goes to step 1", async () => (await current.getAttribute("data-scene")) === "0");
        assert((await sideways(page)) <= 0, "watch scrolls sideways");
        noErrors(watch, "watch steps " + name);
      });

      await suite.step("livecheck " + name + ": pictures read: the Cauchy number line and the derivative's rewrite rows", async () => {
        await page.goto(base + "/paj.html#x/" + CAUCHY + "?view=watch");
        await page.locator(".paj-player svg").first().waitFor();
        await page.locator(".paj-chips button").nth(3).click();
        await eventually("the number line's step", async () => (await current.getAttribute("data-scene")) === "3");
        await page.getByLabel("Position in scene").fill("1000");
        const crumbs = await page.locator(".bar .crumbs li").evaluateAll((ls) => ls.map((l) => { const r = l.getBoundingClientRect(); return [r.left, r.right, getComputedStyle(l).display]; }));
        const shown = crumbs.filter((c) => c[2] !== "none") as [number, number, string][];
        for (let i = 1; i < shown.length; i++) assert(shown[i]![0] >= shown[i - 1]![1] - 0.5, "the long title runs over the crumb before it: " + JSON.stringify(shown));
        await shot("cauchy-line");
        await page.goto(base + "/paj.html#x/" + DERIVATIVE + "?view=watch");
        await page.locator(".paj-player svg").first().waitFor();
        await page.locator(".paj-chips button").nth(4).click();
        await eventually("the rewrite's step", async () => (await current.getAttribute("data-scene")) === "4");
        await page.getByLabel("Position in scene").fill("1000");
        await shot("derivative-rewrite");
        await page.goto(base + "/paj.html#x/" + TRIG + "?view=watch");
        await page.locator(".paj-player svg").first().waitFor();
        await page.locator(".paj-chips button").nth(1).click();
        await eventually("the unit circle's step", async () => (await current.getAttribute("data-scene")) === "1");
        await page.getByLabel("Position in scene").fill("1000");
        const words = await page.locator(".paj-player svg text").allTextContents();
        assert(!words.some((w) => w.includes("θ")), "the unit circle names its angle θ where the document writes x");
        await shot("trig-circle");
        noErrors(watch, "pictures " + name);
      });

      await suite.step("livecheck " + name + ": a new idea the course holds is linked as a concept; only the unknown one is listed", async () => {
        await page.goto(base + "/paj.html#x/" + KNOWN_IDEA + "?view=read");
        await page.locator("#read-h").waitFor();
        const more = (await page.locator("#read-more").innerText()).replace(/\s+/g, " ");
        assert(/Not in your course yet/i.test(more) && /Squeeze theorem/.test(more), "the unknown idea is not listed: " + more);
        assert(!/Functions/.test(more.split(/Not in your course yet/i)[1] ?? ""), "a known idea is listed as not in the course: " + more);
        await page.locator("#read-more .xr-about a", { hasText: /function/i }).waitFor();
        noErrors(watch, "new ideas " + name);
      });

      await suite.step("livecheck " + name + ": Lean says only what it established: proved, false, undecided, or read and not tried", async () => {
        const pg = "lean-" + name;
        const x0 = name === "ipad" ? 80 : 30;
        const cases: [string, Record<string, unknown>, string][] = [
          ["pr", { statement: "theorem t : 2 + 2 = 4", checked: "yes", by: "Lean", truth: { verdict: "proved", tactic: "rfl" } }, "Lean proved this."],
          ["rf", { statement: "theorem t : 2 + 2 = 5", checked: "yes", by: "Lean", truth: { verdict: "refuted", tactic: "norm_num" } }, "Lean shows this is false."],
          ["un", { statement: "theorem t (x : ℝ) : x ^ 2 > 0", checked: "yes", by: "Lean", truth: { verdict: "unknown" } }, "Lean can read this statement. It could not decide whether it is true."],
          ["rd", { statement: "theorem t : 2 + 2 = 5", checked: "yes", by: "Lean" }, "Lean can read this statement. It has not checked whether it is true."],
        ];
        for (const [i, [id, lean]] of cases.entries()) await region(page, base, pg, id + "-" + name, { x: x0, y: 100 + i * 170, w: 200, h: 70 }, { kind: "lean", latex: "2+2", lean });
        await page.goto(base + "/?page=" + pg);
        for (const [id, , words] of cases) {
          const rid = id + "-" + name;
          await pressDot(page, '#overlay .handle[aria-controls="card-' + rid + '"]');
          await page.locator("#card-" + rid).waitFor({ state: "visible" });
          const foot = ((await page.locator("#card-" + rid + " .result-foot .k").textContent()) ?? "").trim();
          assert(foot === words, rid + " says " + foot);
          const again = await page.locator("#card-" + rid + ' [data-act="check-lean"]').count();
          assert((again === 1) === (id === "un" || id === "rd"), rid + ": Check again is " + (again === 1 ? "offered" : "missing"));
          if (id === "rf") {
            assert(/proved its negation with the tactic norm_num/.test(await page.locator("#card-" + rid + " .card-facts").innerText()), "the card does not name the tactic");
            await shot("lean-false");
          }
          await page.keyboard.press("Escape");
        }
        assert(!/accepts/.test((await page.locator("#overlay").textContent()) ?? ""), "a card still says Lean accepts");
        noErrors(watch, "lean words " + name);
      });

      await suite.step("livecheck " + name + ": an answer says what it cost, once; the Tutor page says today's total; the unit chip goes to the unit", async () => {
        await page.goto(base + "/tutor.html#unit=" + encodeURIComponent("unit/calculus-1/1"));
        const chip = page.locator("#about-name");
        await chip.waitFor({ state: "visible" });
        assert((await chip.getAttribute("href")) === "/course.html#/track/calculus-1/1", "the unit chip goes to " + (await chip.getAttribute("href")));
        await page.fill("#q", "Is it odd?");
        await page.click("#ask");
        const cost = page.locator(".msg.tutor .cost");
        await cost.waitFor();
        assert((await cost.innerText()).trim() === "This cost about $0.04 at list price, on your subscription.", "the cost line says " + (await cost.innerText()));
        assert((await page.locator(".msg.tutor .cost").count()) === 1, "the cost is said more than once");
        // Said once on the page: under the answer just given, so not again as today's total under the box.
        const goes = await page.locator(".xr-under .goes").innerText();
        assert(!/Today:/.test(goes), "the cost is said twice: " + goes);
        assert(!/fake-|\/|_KEY|\$0\.0000/.test(goes), "the line names a raw id: " + goes);
        await shot("tutor-cost");
        await page.reload();
        await page.locator(".msg.tutor").first().waitFor();
        assert((await page.locator(".msg.tutor .cost").count()) === 0, "the cost is said again after a reload");
        // With no answer just given, the line says today's total.
        const later = await page.locator(".xr-under .goes").innerText();
        assert(/Today: \d+ calls?, about \$\d\.\d\d at list price, on your subscription\./.test(later), "today's total is not said: " + later);
        // A question asked again with the same answer is one exchange.
        const asks = (await page.locator(".msg.you").allInnerTexts()).map((t) => t.trim());
        assert(new Set(asks).size === asks.length, "the same exchange shows twice: " + asks.join(" | "));
        noErrors(watch, "cost " + name);
      });

      await suite.step("livecheck " + name + ": a new explainer says what it cost under it, once", async () => {
        await page.goto(base + "/paj.html#make?concept=c%2Flimit");
        await page.locator("#make-go").click();
        await page.waitForURL(/\/paj\.html#x\/[0-9a-f-]+/);
        const line = page.locator("#stage-cost, #read-cost").filter({ hasText: /cost/ });
        await line.first().waitFor();
        assert(/^This cost about \$0\.04 at list price, on your subscription\.$/.test((await line.first().innerText()).trim()), "the explainer's cost says " + (await line.first().innerText()));
        await page.reload();
        await page.locator("#stage-view:not([hidden]) .paj-player svg, #read-view:not([hidden]) #read-h").first().waitFor();
        assert((await page.locator("#stage-cost:visible, #read-cost:visible").count()) === 0, "the explainer's cost is said again after a reload");
        noErrors(watch, "explainer cost " + name);
      });

      await suite.step("livecheck " + name + ": an empty hand shows no Start over with nothing in it", async () => {
        await page.goto(base + "/hand.html#hand");
        await page.locator("#place-h").waitFor();
        await page.locator("details.more", { hasText: "Settings for your hand" }).locator("summary").click();
        assert(await page.locator("#restart").isHidden(), "Start over shows on an empty hand");
        await shot("hand-empty");
        noErrors(watch, "empty hand " + name);
      });
      await ctx.close();
    }
  } finally {
    await server.stop();
  }
}
