/**
 * Converted sections' results and cards, at iPad and phone sizes: at rest only the results show,
 * each in place of its own ink (from its top-left, fitted to its box), with every card closed; a section's dot opens its one card, which
 * covers no ink or result and repeats no result; Escape, the dot, a tap on the paper and the pen
 * close it, the focus going back to the dot; a result shown in place of the ink stays inside its
 * own section and covers no other ink or result; and a stroke
 * written with sharp corners is drawn the same after a reload, once the device has thinned it,
 * as it was while it was written. Results come from the canvas API, as a reader's would.
 */
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { assert, eventually, noErrors, settle, type Suite, watchPage } from "./harness.ts";
import { pressDot } from "./notebook.ts";
import { type PenPoint, playStroke } from "./strokes.ts";

const SIZES = [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const;

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
const overlap = (a: Box, b: Box): boolean => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;

/** "x² + 1 = 5" in straight runs of close samples that meet at sharp corners, as a quick hand writes it. */
const GLYPHS: readonly (readonly (readonly [number, number])[])[][] = [
  [[[0, 0.35], [0.55, 1]], [[0.55, 0.35], [0, 1]]],
  [[[0.75, 0.15], [0.87, 0.02], [1.05, 0], [1.2, 0.08], [1.2, 0.25], [0.75, 0.6], [1.25, 0.6]]],
  [[[1.35, 0.62], [1.9, 0.62]], [[1.625, 0.35], [1.625, 0.9]]],
  [[[2.25, 0.15], [2.45, 0]], [[2.45, 0], [2.45, 1]]],
  [[[2.8, 0.5], [3.35, 0.5]], [[2.8, 0.75], [3.35, 0.75]]],
  [[[4.2, 0], [3.73, 0]], [[3.73, 0], [3.7, 0.45], [3.95, 0.38], [4.15, 0.48], [4.23, 0.68], [4.15, 0.9], [3.93, 1], [3.65, 0.92]]],
];
const WIDTH = 4.25;

function written(x0: number, y0: number, h: number): PenPoint[][] {
  return GLYPHS.flat().map((poly) => {
    const pts: PenPoint[] = [];
    for (let i = 0; i + 1 < poly.length; i++) {
      const [ax, ay] = poly[i]!;
      const [bx, by] = poly[i + 1]!;
      const n = Math.max(4, Math.round((Math.hypot(bx - ax, by - ay) * h) / 4));
      for (let k = i === 0 ? 0 : 1; k <= n; k++) pts.push({ x: x0 + (ax + ((bx - ax) * k) / n) * h, y: y0 + (ay + ((by - ay) * k) / n) * h, pressure: 0.5 });
    }
    return pts;
  });
}

let pointer = 500;
async function write(page: Page, strokes: readonly PenPoint[][]): Promise<void> {
  for (const points of strokes) await page.evaluate(playStroke, { selector: "#ink", points: [...points], pointerType: "pen" as const, pointerId: pointer++ });
}

/** The ids the server holds; a stroke reaches it only after the device has thinned it. */
async function storedIds(page: Page, base: string, pageId: string, want: number): Promise<string[]> {
  let ids: string[] = [];
  await eventually("the server holds " + want + " strokes", async () => {
    ids = ((await (await page.request.get(base + "/api/strokes?page=" + pageId)).json()) as { strokes: { id: string }[] }).strokes.map((s) => s.id);
    return ids.length === want;
  }, 15_000);
  return ids;
}

/** The paper's ink as a mask, one character a device pixel. */
const inkMask = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>("#ink-paper")!;
    const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
    let out = "";
    for (let i = 3; i < d.length; i += 4) out += d[i]! > 160 ? "1" : "0";
    return out;
  });

const boxOf = async (page: Page, selector: string): Promise<Box> => {
  const b = await page.locator(selector).boundingBox();
  assert(b, "no box for " + selector);
  return b;
};

/** Whether the middle of an element is what the screen shows there, and not something over it. */
const onTop = (page: Page, selector: string): Promise<boolean> =>
  page.locator(selector).evaluate((e) => {
    const r = e.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return hit !== null && (hit === e || e.contains(hit));
  });

export async function canvasCardSteps(suite: Suite, browser: Browser, base: string, shots: string): Promise<void> {
  for (const [name, viewport] of SIZES) {
    const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    const watch = watchPage(page);
    const h = name === "ipad" ? 80 : 50;
    const x0 = name === "ipad" ? 80 : 30;
    const rows = name === "ipad" ? [180, 420] : [220, 420];
    const pg = "cards-" + name;
    const sections: Box[] = rows.map((y) => ({ x: x0 - 12, y: y - 12, width: WIDTH * h + 24, height: h + 24 }));

    await suite.step("ink (" + name + "): a stroke with sharp corners looks the same after a reload as it did while it was written", async () => {
      await page.goto(base + "/?page=" + pg);
      await page.locator("#ink").waitFor();
      const strokes = rows.map((y) => written(x0, y, h));
      for (const s of strokes) await write(page, s);
      await storedIds(page, base, pg, strokes.flat().length);
      const view = await page.getAttribute("#ink", "data-view");
      const before = await inkMask(page);
      await page.reload();
      await page.locator("#ink").waitFor();
      await eventually("the ink is drawn again", async () => (await inkMask(page)).includes("1"));
      assert((await page.getAttribute("#ink", "data-view")) === view, "the view moved on the reload");
      const after = await inkMask(page);
      const cols = await page.evaluate(() => document.querySelector<HTMLCanvasElement>("#ink-paper")!.width);
      // Ink in one mask with no ink within a device pixel of it in the other: the line moved, not its antialiased edge.
      const strays = (a: string, b: string): number => {
        let n = 0;
        for (let i = 0; i < a.length; i++) {
          if (a[i] !== "1") continue;
          let near = false;
          for (let dy = -1; dy <= 1 && !near; dy++) for (let dx = -1; dx <= 1 && !near; dx++) near = b[i + dy * cols + dx] === "1";
          if (!near) n++;
        }
        return n;
      };
      let ink = 0;
      for (let i = 0; i < before.length; i++) if (before[i] === "1") ink++;
      const moved = strays(before, after) + strays(after, before);
      // Corners rounded by thinning put 2 to 7 in a hundred of this ink elsewhere; drawn the same, none is.
      assert(ink > 1000, "too little ink to compare: " + ink);
      assert(moved / ink < 0.005, "the reloaded ink lies elsewhere than the written ink in " + moved + " of " + ink + " pixels");
      noErrors(watch, "reload " + name);
    });

    const card = (i: number): string => '#overlay .result[data-region="c' + i + "-" + name + '"]';
    const plateOf = (i: number): string => '#overlay [data-plate="c' + i + "-" + name + '"]';
    const dot = (i: number): string => '#overlay .handle[aria-controls="card-c' + i + "-" + name + '"]';
    const openCards = (): Promise<number> => page.locator("#overlay .result:not([hidden])").count();

    await suite.step("cards (" + name + "): at rest no card shows; each result stands in place of its own ink and covers no other section", async () => {
      const ids = await storedIds(page, base, pg, rows.length * GLYPHS.flat().length);
      const per = GLYPHS.flat().length;
      for (const [i, s] of sections.entries()) {
        const id = "c" + i + "-" + name;
        await page.request.put(base + "/api/canvas/region", { data: { page: pg, region: { id, rect: { x: s.x, y: s.y, w: s.width, h: s.height }, strokeIds: ids.slice(i * per, (i + 1) * per) } } });
        await page.request.post(base + "/api/canvas/region/" + id + "/result", { data: { page: pg, result: i === 0 ? { kind: "latex", latex: "x^2+1=5" } : { kind: "text", text: "x squared plus one is five" } } });
      }
      await page.reload();
      await page.locator(plateOf(1)).waitFor();
      await page.locator(plateOf(0) + " svg.math").waitFor();
      // The page's own reads (the stored hand, the reader) can make a result again when they land; measured after them.
      assert(await settle(page), "the notebook's first reads are still out");
      for (const i of [0, 1]) await page.locator(plateOf(i)).waitFor({ state: "visible" });
      assert((await openCards()) === 0, "a card shows at rest");
      const plates = [await boxOf(page, plateOf(0)), await boxOf(page, plateOf(1))];
      for (const [i, p] of plates.entries()) {
        const s = sections[i]!;
        assert(Math.abs(p.x - s.x) <= 1 && Math.abs(p.y - s.y) <= 1 && Math.abs(p.width - s.width) <= 1 && p.height >= s.height - 1, "result " + (i + 1) + " does not stand in place of its ink: " + JSON.stringify([p, s]));
        for (const [j, t] of sections.entries()) if (j !== i) assert(!overlap(p, t), "result " + (i + 1) + " covers another section");
      }
      // The ink under a result is hidden, not gone: the paper shows no ink where the results stand.
      assert(!(await inkMask(page)).includes("1"), "ink shows under a result in its place");
      assert(!overlap(plates[0]!, plates[1]!), "the two results overlap");
      // Both shows the result once: on the paper, not again in a card.
      const times = await page.locator("#overlay").evaluate((o) => (o.textContent ?? "").split("x squared plus one is five").length - 1);
      assert(times === 1, "the result shows " + times + " times");
      await page.screenshot({ path: join(shots, name + "-cards-rest.png") });
      noErrors(watch, "at rest " + name);
    });

    await suite.step("cards (" + name + "): a dot opens its card beside its ink; a second dot closes the first; the card repeats no result", async () => {
      await pressDot(page, dot(0));
      await page.locator(card(0)).waitFor({ state: "visible" });
      assert((await page.getAttribute(dot(0), "aria-expanded")) === "true", "the dot does not say its card is open");
      // No closed More row listing its contents, and no view switch: that is on the section's frame, one tap from a tap on
      // the section, and shows with the open card; one plain list at the foot.
      assert((await page.locator(card(0) + " details.more").count()) === 0, "the card still has a More row");
      assert((await page.locator(card(0) + " .view-seg").count()) === 0, "the card repeats the frame's view switch");
      assert(await page.locator('#frame-switch[data-region="' + (await page.locator(card(0)).getAttribute("data-region")) + '"]').isVisible(), "the frame's view switch does not show with the open card");
      assert((await page.locator(card(0) + " .card-acts").count()) === 1, "the card has no plain list");
      await pressDot(page, dot(1));
      await page.locator(card(1)).waitFor({ state: "visible" });
      assert(await page.locator(card(0)).isHidden(), "the first card stayed open");
      assert((await openCards()) === 1, "more than one card is open");
      assert((await page.getAttribute(dot(0), "aria-expanded")) === "false", "the first dot still says open");
      assert(await onTop(page, "#frame-switch"), "the frame's view switch is hidden under the card");
      const c = await boxOf(page, card(1));
      for (const s of sections) assert(!overlap(c, s), "the card covers a section's ink: " + JSON.stringify([c, s]));
      for (const i of [0, 1]) assert(!overlap(c, await boxOf(page, plateOf(i))), "the card covers result " + (i + 1));
      assert(!((await page.locator(card(1)).textContent()) ?? "").includes("x squared"), "the card repeats the result");
      await page.screenshot({ path: join(shots, name + "-cards-open.png") });
      noErrors(watch, "dots " + name);
    });

    await suite.step("cards (" + name + "): Escape closes the card and the focus goes back to its dot; Enter opens it; the dot, a tap on the paper and the pen close it", async () => {
      await page.keyboard.press("Escape");
      await page.locator(card(1)).waitFor({ state: "hidden" });
      assert(await page.locator(dot(1)).evaluate((d) => d === document.activeElement), "the focus did not go back to the dot");
      await page.keyboard.press("Enter");
      await page.locator(card(1)).waitFor({ state: "visible" });
      assert(await page.locator(card(1)).evaluate((c) => c.contains(document.activeElement)), "the focus did not go into the open card");
      await pressDot(page, dot(1));
      await page.locator(card(1)).waitFor({ state: "hidden" });
      const empty = { x: viewport.width - 20, y: 150 };
      await pressDot(page, dot(0));
      await page.locator(card(0)).waitFor({ state: "visible" });
      await page.evaluate(playStroke, { selector: "#ink", points: [{ ...empty, pressure: 0.4 }, { ...empty, pressure: 0.4 }], pointerType: "touch" as const, pointerId: pointer++ });
      await page.locator(card(0)).waitFor({ state: "hidden" });
      await pressDot(page, dot(0));
      await page.locator(card(0)).waitFor({ state: "visible" });
      await write(page, [[{ x: empty.x - 40, y: empty.y, pressure: 0.5 }, { x: empty.x - 20, y: empty.y + 4, pressure: 0.5 }, { x: empty.x, y: empty.y + 8, pressure: 0.5 }]]);
      await page.locator(card(0)).waitFor({ state: "hidden" });
      assert((await openCards()) === 0, "a card stayed open after the pen wrote");
      noErrors(watch, "closing " + name);
    });

    await suite.step("cards (" + name + "): a result in place of the ink stays in its section and covers no other ink or result", async () => {
      await pressDot(page, dot(0));
      await page.locator(card(0)).waitFor({ state: "visible" });
      await page.locator(plateOf(0) + ":not(.near) svg.math").waitFor();
      const p = await boxOf(page, plateOf(0));
      const s = sections[0]!;
      assert(p.y >= s.y - 1 && p.y + p.height <= s.y + s.height + 1 && p.x >= s.x - 1 && p.x + p.width <= s.x + s.width + 1, "the result reaches out of its section: " + JSON.stringify(p));
      const math = await boxOf(page, plateOf(0) + " svg.math");
      assert(math.height > s.height * 0.3 && math.y + math.height <= s.y + s.height + 1, "the result is not fitted to its section: " + JSON.stringify(math));
      const below = await boxOf(page, plateOf(1));
      // Beside or under its section where it fits; on a phone with no clear span that holds it, a bottom sheet with its own
      // scroll (the critic's pass): then it covers neither its own section nor its dot, and stays wholly on the screen.
      const cb = await boxOf(page, card(0));
      if (name === "phone" && (await page.locator(card(0)).evaluate((e) => e.classList.contains("docked")))) {
        assert(!overlap(cb, s) && !overlap(cb, await boxOf(page, dot(0))), "the docked card covers the section it is about, or its dot: " + JSON.stringify([cb, s]));
        assert(cb.y >= 0 && cb.y + cb.height <= viewport.height + 0.5, "the docked card runs off the screen: " + JSON.stringify(cb));
        assert(await page.locator(card(0)).evaluate((e) => e.scrollHeight <= e.clientHeight + 1 || getComputedStyle(e).overflowY === "auto" || getComputedStyle(e).overflowY === "scroll"), "the docked card is cut with no scroll of its own");
      } else for (const box of [sections[1]!, below]) assert(!overlap(cb, box), "the Result card covers the section below or its result: " + JSON.stringify([cb, box]));
      assert(!overlap(p, below) && !overlap(p, sections[1]!), "the result covers the section below or its result");
      await page.screenshot({ path: join(shots, name + "-cards-result.png") });
      const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert(over === 0, "the page scrolls sideways by " + over + " px");
      // Show my ink: the ink is back and the result leaves the paper; again, and it stands in place once more.
      await page.click('#frame-switch [data-act="show-ink"]');
      await page.locator(plateOf(0)).waitFor({ state: "detached" });
      await eventually("the ink shows again", async () => (await inkMask(page)).includes("1"));
      await page.click('#frame-switch [data-act="show-ink"]');
      await page.locator(plateOf(0) + ":not(.near)").waitFor();
      // Side by side: Both, in the same switch.
      await page.click('#frame-switch [data-act="show-both"]');
      await page.locator(plateOf(0) + ".near").waitFor();
      await page.click('#frame-switch [data-act="show-both"]');
      await page.locator(plateOf(0) + ":not(.near)").waitFor();
      noErrors(watch, "result in place " + name);
    });
    await ctx.close();
  }
}
