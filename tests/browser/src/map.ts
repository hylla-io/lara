/**
 * The map page: with an empty graph it explains in plain words where a map comes from; with a
 * small graph PUT through the API it shows the concepts as nodes, the list alternative, a
 * concept's own view and a working grade button; every control is reached by keyboard with a
 * name. "Check my steps" is asked only when /api/config says the math service is ready.
 */
import type { Page } from "playwright";
import { assert, eventually, noErrors, type Suite } from "./harness.ts";
import { checkKeyboard } from "./keyboard.ts";

const by = [{ by: "agent", id: "browser-suite" }];

const concept = (id: string) => ({
  id,
  title: "Concept " + id,
  kind: "definition",
  one_line: "What " + id + " is.",
  short: "More about " + id + ".",
  deep: [{ kind: "text", text: "Detail." }],
  spans: [{ source: "book", chapter: "1" }],
  evidence: "source",
});

/** A small karta graph: a, then b after a, then c after b. No problems, so no answers. */
export function fixtureGraph(): Record<string, unknown> {
  return {
    format: "karta",
    version: 1,
    sources: [{ id: "book", title: "Book", authors: ["A. Author"], licence: "owned-private", redistributable: false }],
    concepts: ["a", "b", "c"].map(concept),
    edges: [
      { from: "a", to: "b", kind: "prereq", assertedBy: by },
      { from: "b", to: "c", kind: "prereq", assertedBy: by },
    ],
    problems: [],
    lessons: [],
    tours: [],
    scenes: [],
    merges: [],
  };
}

/** The empty-graph step needs a server that holds no graph yet, so it runs before the PUT. */
export async function mapSteps(suite: Suite, page: Page, base: string, watch: { take(): string[] }): Promise<void> {
  await suite.step("map: /map.html opens with no error and explains an empty graph", async () => {
    await page.goto(base + "/map.html");
    await page.locator("#map-note").filter({ hasText: "There is no concept map yet." }).waitFor();
    await page.waitForLoadState("networkidle");
    noErrors(watch, "opening /map.html");
  });

  await suite.step("map: a graph PUT through the API shows as nodes", async () => {
    const res = await page.request.put(base + "/api/graph", { data: { graph: fixtureGraph() } });
    assert(res.status() === 200, "PUT /api/graph answered " + res.status() + ": " + (await res.text()).slice(0, 300));
    await page.reload();
    await eventually("three concept nodes", async () => (await page.locator("#map-canvas button.node").count()) === 3);
    await page.locator("#map-note").filter({ hasText: "3 concepts" }).waitFor();
    noErrors(watch, "the map with a graph");
  });

  await suite.step("map: the list alternative shows the concepts in study order", async () => {
    await page.click("#show-list");
    assert((await page.getAttribute("#show-list", "aria-pressed")) === "true", "the List button is not pressed");
    await page.locator("#map-list").waitFor({ state: "visible" });
    const items = await page.locator("#study-list li a").allTextContents();
    assert(JSON.stringify(items) === JSON.stringify(["Concept a", "Concept b", "Concept c"]), "study order: " + items.join(", "));
    noErrors(watch, "the list");
  });

  await suite.step("map: every control is reached by keyboard and has a name", async () => {
    await checkKeyboard(page, "map");
    noErrors(watch, "map keyboard");
  });

  await suite.step("map: a concept's view opens and a grade button saves", async () => {
    await page.locator("#study-list li a", { hasText: "Concept a" }).click();
    await page.waitForURL(/\?concept=a$/);
    await page.locator("#concept").waitFor({ state: "visible" });
    await page.locator("#concept", { hasText: "What a is." }).waitFor();
    const grades = page.getByRole("group", { name: "Grade yourself" });
    await grades.getByRole("button", { name: "Good", exact: true }).click();
    await page.locator("#concept p.note", { hasText: "Saved" }).first().waitFor();
    const mastery = await page.request.get(base + "/api/graph");
    const body = (await mastery.json()) as { mastered?: unknown };
    assert(Array.isArray(body.mastered) && body.mastered.includes("a"), "the grade did not reach the server");
    await checkKeyboard(page, "concept");
    noErrors(watch, "the concept view");
  });

  await suite.step("map: check my steps, only when the math service is ready", async () => {
    const config = (await (await page.request.get(base + "/api/config")).json()) as { math?: { ready?: unknown } };
    if (config.math?.ready !== true) {
      console.log("     (skipped: /api/config says the math service is not ready)");
      return;
    }
    const res = await page.request.post(base + "/api/math/check-steps", { data: { steps: ["x+x", "2x", "3x"], syntax: "latex" } });
    assert(res.status() === 200, "check-steps answered " + res.status());
    const reply = (await res.json()) as { pairs?: { verdict?: unknown }[] };
    assert(Array.isArray(reply.pairs) && reply.pairs.length === 2, "check-steps gave no verdict per step");
    noErrors(watch, "check my steps");
  });
}
