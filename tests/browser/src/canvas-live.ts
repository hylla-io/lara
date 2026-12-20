/**
 * What a check on the live notebook found, kept as steps at iPad (1180 by 820) and phone (390 by 844)
 * sizes. Results come from the canvas API and the math service's verdicts from a route, as a reader
 * and the service would give them; no model and no service runs.
 *
 * - LaTeX written as lines with plain newlines, and with \\\\, is drawn as stacked lines lined up at
 *   the equals sign, and offers "Check my steps";
 * - after the check each line's mark sits in a gutter left of the line and never covers it;
 * - an open card never covers another section's dot, never ends beside another section, and opening
 *   it does not scroll the paper;
 * - a graph's edge keeps its arrowhead; Lean's words say the true state; a Lean statement breaks
 *   only between its pieces; a portal to this page says so.
 */
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { pressDot } from "./notebook.ts";

const SIZES = [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const;

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
const overlap = (a: Box, b: Box): boolean => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;

const NEWLINES = "2x + 3 = 7\n2x = 4\nx = 2";
const BREAKS = "2x + 3 = 7 \\\\ 2x = 5 \\\\ x = 2.5";
const TIMED_OUT = "Lean did not check this: it ran past its time limit. Lean is likely still warming up; convert again in a minute.";

async function boxOf(page: Page, selector: string): Promise<Box> {
  const b = await page.locator(selector).first().boundingBox();
  assert(b, "no box for " + selector);
  return b;
}

/**
 * Whether the middle of an element is what the screen shows there, and not something over it. A section's dot at rest
 * takes no pointer until its section is tapped; it is looked at as it is then.
 */
const onTop = (page: Page, selector: string): Promise<boolean> =>
  page.locator(selector).evaluate((e) => {
    const el = e as HTMLElement;
    const was = el.style.pointerEvents;
    el.style.pointerEvents = "auto";
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    el.style.pointerEvents = was;
    return hit !== null && (hit === el || el.contains(hit));
  });

async function region(page: Page, base: string, pg: string, id: string, rect: { x: number; y: number; w: number; h: number }, result: Record<string, unknown>): Promise<void> {
  const put = await page.request.put(base + "/api/canvas/region", { data: { page: pg, region: { id, rect, strokeIds: ["ink-" + id] } } });
  assert(put.ok(), "PUT region answered " + put.status());
  const res = await page.request.post(base + "/api/canvas/region/" + id + "/result", { data: { page: pg, result } });
  assert(res.ok(), "POST result answered " + res.status() + " " + (await res.text()));
}

export async function canvasLiveSteps(suite: Suite, browser: Browser, base: string, shots: string): Promise<void> {
  for (const [name, viewport] of SIZES) {
    const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    const watch = watchPage(page);
    const pg = "live-" + name;
    const x0 = name === "ipad" ? 80 : 30;
    const w = name === "ipad" ? 260 : 200;
    const rects = { lines: { x: x0, y: 110, w, h: 170 }, breaks: { x: x0, y: 420, w, h: 170 } };
    const ids = { lines: "nl-" + name, breaks: "bs-" + name };
    const plate = (id: string): string => '#overlay [data-plate="' + id + '"]';
    const dot = (id: string): string => '#overlay .handle[aria-controls="card-' + id + '"]';
    const card = (id: string): string => "#card-" + id;
    const shot = (what: string): Promise<Buffer> => page.screenshot({ path: join(shots, name + "-live-" + what + ".png") });

    await suite.step("live (" + name + "): lines written with newlines or \\\\ are drawn stacked, lined up at the equals sign", async () => {
      await region(page, base, pg, ids.lines, rects.lines, { kind: "latex", latex: NEWLINES });
      await region(page, base, pg, ids.breaks, rects.breaks, { kind: "latex", latex: BREAKS });
      await page.goto(base + "/?page=" + pg);
      await page.locator(plate(ids.breaks) + " svg.math").waitFor();
      for (const id of [ids.lines, ids.breaks]) {
        const svg = page.locator(plate(id) + " svg.math");
        const texts = await svg.locator("text").evaluateAll((ts) => ts.map((t) => ({ s: t.textContent ?? "", x: Number(t.getAttribute("x")), y: Number(t.getAttribute("y")) })));
        const baselines = new Set(texts.map((t) => Math.round(t.y)));
        assert(baselines.size === 3, id + ": the lines are not stacked in three: " + JSON.stringify(texts));
        const equals = new Set(texts.filter((t) => t.s === "=").map((t) => Math.round(t.x)));
        assert(equals.size === 1, id + ": the equals signs are not lined up: " + JSON.stringify([...equals]));
        assert(!texts.some((t) => t.s.includes("\\")), id + ": a backslash is drawn");
        const label = (await svg.getAttribute("aria-label")) ?? "";
        assert(label.includes("; then "), id + ": the spoken form does not go line by line: " + label);
      }
      await shot("lines-rest");
      noErrors(watch, "stacked lines " + name);
    });

    await suite.step("live (" + name + "): Check my steps is offered for newline lines; each mark sits left of its line and covers none of it", async () => {
      const stored = ((await (await page.request.get(base + "/api/canvas?page=" + pg)).json()) as { regions: { id: string; result: Record<string, unknown> }[] }).regions.find((r) => r.id === ids.lines)!;
      const steps = [{ from: 0, to: 1, verdict: "equal" }, { from: 1, to: 2, verdict: "not-equal" }];
      await page.route("**/api/canvas/region/" + ids.lines + "/check-steps", (route) =>
        route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ pairs: steps, lines: ["2x + 3 = 7", "2x = 4", "x = 2"], region: { ...stored, result: { ...stored.result, steps } } }) }),
      );
      await pressDot(page, dot(ids.lines));
      await page.locator(card(ids.lines)).waitFor({ state: "visible" });
      const check = page.locator(card(ids.lines) + ' [data-act="check-steps"]');
      assert((await check.textContent()) === "Check my steps", "the newline lines offer no Check my steps");
      await check.click();
      const marks = page.locator(plate(ids.lines) + " .between");
      await eventually("two marks", async () => (await marks.count()) === 2);
      const rows = page.locator(plate(ids.lines) + " .lines li");
      assert((await rows.count()) === 3, "not three checked lines");
      for (let i = 0; i < 3; i++) {
        const row = rows.nth(i);
        // A line cut at its "=" is two pictures; the first is the line's left edge.
        const tex = await row.locator("svg.math").first().boundingBox();
        const mark = await row.locator(".gutter").boundingBox();
        assert(tex && mark, "line " + (i + 1) + " has no picture or gutter");
        assert(mark.x + mark.width <= tex.x + 0.5, "line " + (i + 1) + "'s mark reaches into the line: " + JSON.stringify([mark, tex]));
        for (const other of await page.locator(plate(ids.lines) + " .between, " + plate(ids.lines) + " .why").all()) {
          const b = await other.boundingBox();
          assert(b && !overlap(b, tex), "a mark or its words cover line " + (i + 1));
        }
      }
      const labels = await marks.evaluateAll((l) => l.map((m) => m.getAttribute("aria-label")));
      assert(labels.join("|") === "Line 2 follows from line 1|Line 3 does not follow from line 2", "marks: " + labels.join("|"));
      assert(((await page.locator(card(ids.lines) + " .result-foot").textContent()) ?? "").startsWith("1 of 2 steps follow. Line 3 does not."), "the summary does not say which line");
      await shot("lines-checked");
      noErrors(watch, "check my steps " + name);
    });

    await suite.step("live (" + name + "): the open card covers no dot, sits by its own section, and opening it scrolls nothing", async () => {
      const where = async (): Promise<string> => page.evaluate(() => [document.querySelector("#ink")?.getAttribute("data-view"), document.scrollingElement?.scrollTop, document.querySelector("#overlay")?.scrollTop].join("/"));
      await page.keyboard.press("Escape");
      await page.locator(card(ids.lines)).waitFor({ state: "hidden" });
      const before = await where();
      await pressDot(page, dot(ids.lines));
      const c = await boxOf(page, card(ids.lines));
      assert((await where()) === before, "opening the card scrolled the paper: " + before + " then " + (await where()));
      for (const id of [ids.lines, ids.breaks]) assert(!overlap(c, await boxOf(page, dot(id))), "the card covers the dot of " + id);
      assert(await onTop(page, dot(ids.breaks)), "the other section's dot is covered");
      const own = rects.lines;
      const s2 = rects.breaks;
      const docked = Math.abs(c.y + c.height - (viewport.height - 8)) < 2;
      const byOwn = c.y < s2.y || docked;
      assert(byOwn, "the card of section 1 sits beside section 2: " + JSON.stringify([c, own, s2]));
      assert(c.y >= 0 && c.y + c.height <= viewport.height + 1, "the card runs off the screen: " + JSON.stringify(c));
      await shot("card-open");
      // The other dot opens its own card, and this one closes.
      await pressDot(page, dot(ids.breaks));
      await page.locator(card(ids.breaks)).waitFor({ state: "visible" });
      assert(await page.locator(card(ids.lines)).isHidden(), "the first card stayed open");
      assert(((await page.locator(card(ids.breaks) + ' [data-act="check-steps"]').textContent()) ?? "") === "Check my steps", "the \\\\ lines offer no Check my steps");
      const c2 = await boxOf(page, card(ids.breaks));
      for (const id of [ids.lines, ids.breaks]) assert(!overlap(c2, await boxOf(page, dot(id))), "the second card covers the dot of " + id);
      await shot("card-two");
      const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert(over === 0, "the page scrolls sideways by " + over + " px");
      await page.keyboard.press("Escape");
      noErrors(watch, "card place " + name);
    });

    await suite.step("live (" + name + "): a graph keeps its arrows; Lean says its true state; a portal to this page says so", async () => {
      const gp = "live2-" + name;
      const g = "gr-" + name;
      const no = "ln-" + name;
      const late = "lt-" + name;
      await region(page, base, gp, g, { x: x0, y: 100, w: 280, h: 90 }, { kind: "graph", graph: { nodes: [{ id: "n1", label: "A" }, { id: "n2", label: "B" }], edges: [{ from: "n1", to: "n2" }] } });
      await region(page, base, gp, no, { x: x0, y: 260, w: 180, h: 70 }, { kind: "lean", latex: "2+2=4", lean: { statement: "theorem two_plus_two : 2 + 2 = 4", checked: "no", by: "Lean" } });
      await region(page, base, gp, late, { x: x0, y: 430, w: 180, h: 70 }, { kind: "lean", latex: "2+2=4", lean: { statement: "theorem add : (2 : ℕ) + 2 = 4", checked: "not-run" }, note: TIMED_OUT });
      const portal = await page.request.put(base + "/api/canvas/portal", { data: { page: gp, portal: { id: "po-" + name, from: { x: x0 + 300, y: 600 }, to: { page: gp, x: x0, y: 100 }, by: "person" } } });
      assert(portal.ok(), "PUT portal answered " + portal.status());
      await page.goto(base + "/?page=" + gp);
      await page.locator(plate(g) + " svg.graph").waitFor();
      const heads = await page.locator(plate(g) + " svg.graph path.head").count();
      assert(heads === 1, "the graph's edge has " + heads + " arrowheads");
      // The Lean statement keeps "theorem two_plus_two" and ": 2 + 2 = 4" each whole.
      for (const piece of await page.locator(plate(no) + " .lean-statement span").all()) {
        assert((await piece.evaluate((e) => e.getClientRects().length)) === 1, "a piece of the Lean statement wraps: " + (await piece.textContent()));
      }
      const chip = (await page.getAttribute("#overlay .chip.portal", "aria-label")) ?? "";
      assert(chip === "Portal to a place on this page", "the portal chip says: " + chip);
      // The arrow alone says nothing: its tooltip says what pressing it does, and it is a 44 px target.
      const tip = (await page.getAttribute("#overlay .chip.portal", "title")) ?? "";
      assert(tip === "Go to a place on this page", "the portal chip's tooltip: " + tip);
      const chipHit = await boxOf(page, "#overlay .chip.portal");
      assert(chipHit.width >= 44 && chipHit.height >= 44, "the portal chip is under 44 px: " + JSON.stringify(chipHit));
      await shot("graph-lean-rest");
      await pressDot(page, dot(no));
      const footNo = ((await page.locator(card(no) + " .result-foot .k").textContent()) ?? "").trim();
      assert(footNo === "Lean did not accept this statement and gave no reason.", "a stored no says: " + footNo);
      await shot("lean-no");
      await pressDot(page, dot(late));
      // A portal chip under the open card is either clear of it or drawn under it, never over its controls.
      const lateCard = await boxOf(page, card(late));
      const chipBox = await boxOf(page, "#overlay .chip.portal");
      if (overlap(lateCard, chipBox)) assert(!(await onTop(page, "#overlay .chip.portal")), "the portal chip is drawn over the open card");
      for (const id of [g, no, late]) assert(await onTop(page, dot(id)), "the dot of " + id + " is covered");
      const footLate = ((await page.locator(card(late) + " .result-foot .k").textContent()) ?? "").trim();
      // One verb with the card's button: an older note's "convert again" reads as "Check again".
      assert(footLate === 'Not checked by Lean: it ran past its time limit. Lean is likely still warming up. Try "Check again" in a minute.', "a time-out says: " + footLate);
      assert(!/convert again in a minute/i.test((await page.locator(card(late)).textContent()) ?? ""), "the card's note says convert again beside Check again");
      // The reason is said once, in the summary: nowhere else in the card.
      const said = ((await page.locator(card(late)).textContent()) ?? "").split("time limit").length - 1;
      assert(said === 1, "the reason is said " + said + " times");
      assert(!/0 errors|Checked by Lean/.test((await page.locator("#overlay").textContent()) ?? ""), "something reads as a pass");
      await shot("lean-late");
      await pressDot(page, dot(g));
      await page.locator(card(g)).waitFor({ state: "visible" });
      await shot("graph-card");
      noErrors(watch, "graph, lean, portal " + name);
    });
    await ctx.close();
  }
}
