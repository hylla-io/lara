/**
 * Weak points found in pictures of explainers and the notebook, on the live-check server (the six real explainers
 * copied, a fake tutor, no network), at 1180x820 and 390x844:
 * - the Cauchy number line's step ends on the document's own words, never "And 6 points are marked.";
 * - its crowded points 1/4, 1/5 and 1/6 are dots that do not run into one another;
 * - the unit circle ends at a visible angle, its name shown;
 * - on a phone an open Lean card covers no other section's dot, even where it must dock (the dot of the section
 *   under it lies where the docked card would sit).
 */
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { pressDot } from "./notebook.ts";
import { liveServer } from "./livecheck.ts";

const TRIG = "c761c6bc-8638-46c7-954b-0d5ad976ac19";
const CAUCHY = "fac5aa16-33c0-4841-8b18-6497530bee61";

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
const overlap = (a: Box, b: Box): boolean => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;

async function region(page: Page, base: string, pg: string, id: string, rect: { x: number; y: number; w: number; h: number }, result: Record<string, unknown>): Promise<void> {
  const put = await page.request.put(base + "/api/canvas/region", { data: { page: pg, region: { id, rect, strokeIds: ["ink-" + id] } } });
  assert(put.ok(), "PUT region answered " + put.status());
  const res = await page.request.post(base + "/api/canvas/region/" + id + "/result", { data: { page: pg, result } });
  assert(res.ok(), "POST result answered " + res.status() + " " + (await res.text()));
}

export async function explainSceneSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  // The real explainers come from the repository's data folder (livecheck.ts): without it, one failed step says so.
  let server: Awaited<ReturnType<typeof liveServer>>;
  try {
    server = await liveServer();
  } catch (e) {
    await suite.step("explain scenes: its server starts with the six real explainers from data/explainers", async () => {
      throw new Error("could not start: " + (e as Error).message);
    });
    return;
  }
  try {
    for (const [name, viewport] of [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const) {
      const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2 });
      const page = await ctx.newPage();
      const watch = watchPage(page);
      const shot = (what: string) => page.screenshot({ path: join(shots, name + "-scenes-" + what + ".png") });
      const base = server.base;
      const current = page.locator('.paj-chips [aria-current="step"]');
      const caption = page.locator(".paj-captions [aria-current=true]");

      await suite.step("scenes " + name + ": the Cauchy line's step ends on its own words, its crowded dots apart", async () => {
        await page.goto(base + "/paj.html#x/" + CAUCHY + "?view=watch");
        await page.locator(".paj-player svg").first().waitFor();
        await page.locator(".paj-chips button").nth(3).click();
        await eventually("the number line's step", async () => (await current.getAttribute("data-scene")) === "3");
        await page.getByLabel("Position in scene").fill("1000");
        await eventually("the step's own last words", async () => /fourth term/.test((await caption.textContent()) ?? ""));
        const all = ((await page.locator(".paj-captions").textContent()) ?? "").replace(/\s+/g, " ");
        assert(!/points are marked/.test(all), "a caption still counts the points: " + all);
        const dots = await page.locator(".paj-player svg circle").evaluateAll((cs) => cs.map((c) => { const r = c.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; }));
        const onLine = dots.filter((d) => d.width > 2);
        const ys = new Map<number, Box[]>();
        for (const d of onLine) ys.set(Math.round(d.y + d.height / 2), [...(ys.get(Math.round(d.y + d.height / 2)) ?? []), d]);
        const row = [...ys.values()].sort((a, b) => b.length - a.length)[0] ?? [];
        assert(row.length >= 6, "the six points are not drawn as dots on one line: " + JSON.stringify(onLine));
        for (let i = 0; i < row.length; i++) for (let j = i + 1; j < row.length; j++) assert(!overlap(row[i]!, row[j]!), "two point dots overlap: " + JSON.stringify([row[i], row[j]]));
        await shot("cauchy-line");
        noErrors(watch, "cauchy " + name);
      });

      await suite.step("scenes " + name + ": the unit circle ends at a visible angle with its name", async () => {
        await page.goto(base + "/paj.html#x/" + TRIG + "?view=watch");
        await page.locator(".paj-player svg").first().waitFor();
        await page.locator(".paj-chips button").nth(1).click();
        await eventually("the unit circle's step", async () => (await current.getAttribute("data-scene")) === "1");
        await page.getByLabel("Position in scene").fill("1000");
        await eventually("the angle named", async () => (await page.locator(".paj-player svg text").allTextContents()).some((w) => w.trim() === "x"));
        await shot("trig-end");
        noErrors(watch, "trig " + name);
      });

      if (name === "phone") {
        await suite.step("scenes phone: an open Lean card covers no other section's dot", async () => {
          const pg = "scenes-lean";
          const dot = (id: string): string => '#overlay .handle[aria-controls="card-' + id + '"]';
          const card = (id: string): string => "#card-" + id;
          await region(page, base, pg, "sg", { x: 30, y: 100, w: 280, h: 90 }, { kind: "graph", graph: { nodes: [{ id: "n1", label: "A" }, { id: "n2", label: "B" }], edges: [{ from: "n1", to: "n2" }] } });
          await region(page, base, pg, "sno", { x: 30, y: 260, w: 180, h: 70 }, { kind: "lean", latex: "2+2=4", lean: { statement: "theorem two_plus_two : 2 + 2 = 4", checked: "no", by: "Lean" } });
          await region(page, base, pg, "slate", { x: 30, y: 640, w: 180, h: 70 }, { kind: "lean", latex: "2+2=4", lean: { statement: "theorem add : (2 : ℕ) + 2 = 4", checked: "not-run" }, note: "Lean did not check this: it ran past its time limit." });
          await page.goto(base + "/?page=" + pg);
          await page.locator(dot("slate")).waitFor();
          for (const open of ["sno", "slate", "sg"]) {
            await pressDot(page, dot(open));
            await page.locator(card(open)).waitFor({ state: "visible" });
            const c = await page.locator(card(open)).boundingBox();
            assert(c, "no box for the card of " + open);
            for (const id of ["sg", "sno", "slate"]) {
              const d = await page.locator(dot(id)).boundingBox();
              assert(d && !overlap(c, d), "the open card of " + open + " covers the dot of " + id + ": " + JSON.stringify([c, d]));
            }
            assert(c.y >= 0 && c.y + c.height <= viewport.height + 1, "the card runs off the screen: " + JSON.stringify(c));
            await shot("lean-" + open);
            await page.keyboard.press("Escape");
            await page.locator(card(open)).waitFor({ state: "hidden" });
          }
          noErrors(watch, "lean card " + name);
        });
      }
      await ctx.close();
    }
  } finally {
    await server.stop();
  }
}
