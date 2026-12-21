/**
 * Text big enough to read on the iPad: at 1180x820 every visible text node on the notebook (its menu open, a section's
 * card open, the pen's panel open, the convert panel, the agent at a section), the Library, Settings and My hand renders
 * at 12 px or more, computed. A text node counts when it has words, is drawn (not display none, not hidden, not a
 * screen reader's clipped line) and lies on the screen. On the fake world of the tutorials (a reader, a tutor and an
 * agent that are fakes), so the lines that say where things go are the real ones. On the way, the convert panel's and
 * the card's line of where the picture goes says the model only, with OpenRouter and the companies behind a closed
 * "Where it goes"; and a text section's card shows no empty box. Nothing leaves this Mac.
 *
 *   bun src/text-size.ts [--shots <folder>]
 */
import { join } from "node:path";
import { type Browser, type Page, webkit } from "playwright";
import { startWorld } from "../../../tutorials/world.ts";
import { assert, eventually, noErrors, Suite, watchPage } from "./harness.ts";
import { chooseTool, closeMenu, draw, openCard, openMenu, openMore } from "./notebook.ts";
import { penLine } from "./strokes.ts";
import { shotsDir } from "./test-tmp.ts";

const IPAD = { width: 1180, height: 820 };
/** The smallest text a person is asked to read. */
const MIN_PX = 12;

/**
 * Text that may be smaller, each with its reason. A line matches by the start of its element path.
 * None is needed now; a superscript inside typeset math would go here.
 */
const EXCEPTIONS: readonly { readonly path: RegExp; readonly why: string }[] = [];

/** Runs in the page: every visible text under the minimum, as "path: text (size)". */
function smallText(min: number): string[] {
  const out: string[] = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const vw = innerWidth;
  const vh = innerHeight;
  const pathOf = (e: Element): string => {
    const parts: string[] = [];
    for (let at: Element | null = e; at !== null && at !== document.body && parts.length < 5; at = at.parentElement) {
      parts.unshift(at.tagName.toLowerCase() + (at.id ? "#" + at.id : "") + (typeof at.className === "string" && at.className.trim() !== "" ? "." + at.className.trim().split(/\s+/).join(".") : ""));
    }
    return parts.join(" > ");
  };
  for (let n = walk.nextNode(); n !== null; n = walk.nextNode()) {
    const text = (n.textContent ?? "").trim();
    if (text === "") continue;
    const e = n.parentElement;
    if (e === null || e.closest("script, style, template, noscript") !== null) continue;
    if (!e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    // A screen reader's line: clipped to a point.
    let clipped = false;
    for (let at: Element | null = e; at !== null; at = at.parentElement) {
      const r = at.getBoundingClientRect();
      const s = getComputedStyle(at);
      if ((r.width <= 1 || r.height <= 1) && (s.overflow === "hidden" || s.clip !== "auto" || s.clipPath !== "none")) clipped = true;
    }
    if (clipped) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    const r = range.getBoundingClientRect();
    if (r.width < 1 || r.height < 1 || r.right <= 0 || r.bottom <= 0 || r.left >= vw || r.top >= vh) continue;
    const px = parseFloat(getComputedStyle(e).fontSize);
    if (px < min) out.push(pathOf(e) + ": " + JSON.stringify(text.slice(0, 60)) + " (" + px + " px)");
  }
  return out;
}

/** Fails with every small text the page shows now that no exception names. */
async function readable(page: Page, where: string): Promise<void> {
  const found = (await page.evaluate(smallText, MIN_PX)).filter((line) => !EXCEPTIONS.some((x) => x.path.test(line)));
  assert(found.length === 0, where + ": text under " + MIN_PX + " px:\n" + found.join("\n"));
}

/** A text section with its ink, made and given its result by the API, as a conversion would leave it. */
async function textSection(page: Page, base: string, pg: string, id: string): Promise<void> {
  const ink = "ink-" + id;
  const xy = [100, 470, 180, 460, 260, 480, 340, 470, 420, 476];
  const stroke = { v: 1, id: ink, tool: "pen", color: "#222222", baseWidth: 2, seed: 7, device: "pencil", xy, t: xy.filter((_, i) => i % 2 === 0).map((_, i) => i * 8), p: xy.filter((_, i) => i % 2 === 0).map(() => 0.5) };
  const kept = await page.request.post(base + "/api/strokes?page=" + pg, { data: stroke });
  assert(kept.ok(), "POST stroke answered " + kept.status());
  const put = await page.request.put(base + "/api/canvas/region", { data: { page: pg, region: { id, rect: { x: 80, y: 420, w: 360, h: 120 }, strokeIds: [ink] } } });
  assert(put.ok(), "PUT region answered " + put.status());
  const res = await page.request.post(base + "/api/canvas/region/" + id + "/result", { data: { page: pg, result: { kind: "text", text: "the square of a real number is never negative" } } });
  assert(res.ok(), "POST result answered " + res.status());
}

/** Runs in the page: the boxes inside an element that show and hold neither words nor a control. */
function emptyBoxes(root: Element): string[] {
  const out: string[] = [];
  for (const e of root.querySelectorAll<HTMLElement>("*")) {
    const r = e.getBoundingClientRect();
    if (r.width < 12 || r.height < 12 || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    if ((e.textContent ?? "").trim() !== "" || e.matches("button, a, input, select, textarea, svg, img, canvas, output, hr") || e.querySelector("button, a, input, select, textarea, svg, img, canvas, output") !== null) continue;
    out.push(e.tagName.toLowerCase() + "." + e.className + " " + [r.left, r.top, r.width, r.height].map(Math.round).join(","));
  }
  return out;
}

/**
 * A line that says where something goes says the model, high; OpenRouter and the companies wait behind a closed
 * "Where it goes", reached by the keyboard, 44 points tall, opened by Enter.
 */
async function plainRoute(page: Page, scope: string, lineSel: string, says: string, shot: string): Promise<void> {
  const line = ((await page.locator(lineSel).first().textContent()) ?? "").trim();
  assert(line.includes(says) && !/OpenRouter|Wafer|Together/.test(line), "the line is not plain: " + JSON.stringify(line));
  const details = page.locator(scope + " details.route").first();
  assert(!(await details.evaluate((d: HTMLDetailsElement) => d.open)), "Where it goes is open at rest");
  const summary = details.locator("summary");
  assert(((await summary.textContent()) ?? "").trim() === "Where it goes", "the disclosure is named " + JSON.stringify(await summary.textContent()));
  const box = (await summary.boundingBox())!;
  assert(box.height >= 44 && box.width >= 44, "Where it goes is under 44 points: " + JSON.stringify(box));
  await summary.focus();
  assert(await summary.evaluate((s) => s === document.activeElement), "the keyboard does not reach Where it goes");
  await page.keyboard.press("Enter");
  await eventually("Where it goes opens", async () => details.evaluate((d: HTMLDetailsElement) => d.open));
  const route = ((await details.locator("p").textContent()) ?? "").trim();
  assert(route === "Through OpenRouter, on Wafer, Sail Research and Together.", "the route says " + JSON.stringify(route));
  await page.screenshot({ path: shot });
  await page.keyboard.press("Enter");
  await eventually("Where it goes closes", async () => !(await details.evaluate((d: HTMLDetailsElement) => d.open)));
}

export async function textSizeSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const world = await startWorld();
  const base = world.base;
  const ctx = await browser.newContext({ viewport: IPAD, hasTouch: true, deviceScaleFactor: 2 });
  for (const s of world.initScripts) await ctx.addInitScript(s);
  const page = await ctx.newPage();
  const watch = watchPage(page);
  try {
    await suite.step("text size: the notebook, its menu open, a section's convert panel, its card, the agent at it and the pen's panel; the lines of where things go plain, the card with no empty box", async () => {
      const pg = "sizes";
      await page.goto(base + "/?page=" + pg);
      await page.locator("#ink").waitFor();
      await draw(page, penLine([120, 200], [380, 210]));
      await readable(page, "the notebook at rest");
      await openMenu(page);
      await readable(page, "the notebook's menu");
      await page.keyboard.press("Escape");
      // The convert panel of a section just marked.
      await chooseTool(page, "section");
      await draw(page, penLine([100, 180], [400, 240], 16));
      await page.locator("#region-menu").waitFor();
      await readable(page, "the convert panel");
      // The model and what one read costs, before converting (OpenRouter's prices are in no table here: not known); then
      // what goes there, naming the model no second time.
      await plainRoute(page, "#region-menu", "#region-menu-price", "Qwen 3.8 27B · price not known", join(shots, "text-size-convert-panel-route.png"));
      assert(((await page.textContent("#region-menu-goes")) ?? "") === "Only a picture of this section goes there, nothing else on the page. Your ink stays.", "the line under the price: " + (await page.textContent("#region-menu-goes")));
      await page.keyboard.press("Escape");
      await page.locator("#region-menu").waitFor({ state: "detached" });
      await chooseTool(page, "pen");
      // A text section's card: its one plain list and its Read by line.
      await textSection(page, base, pg, "said");
      await page.reload();
      await page.locator("#ink").waitFor();
      await openCard(page, "said");
      await readable(page, "a text section's card");
      // Nothing empty in the card: every box there holds words or a control.
      const empty = await page.locator("#card-said").evaluate(emptyBoxes);
      assert(empty.length === 0, "the card shows empty boxes: " + empty.join("; "));
      await plainRoute(page, "#card-said", "#card-said .read-by", "Read by Qwen 3.8 27B.", join(shots, "text-size-card-route.png"));
      await page.click('#card-said [data-act="ask"]');
      await page.locator("#note-tutor").waitFor({ state: "visible" });
      await eventually("the line of what is sent", async () => ((await page.textContent("#note-goes")) ?? "") !== "");
      await readable(page, "the agent at a section");
      await page.click('#note-tutor [data-act="close-tutor"]');
      await page.locator("#note-tutor").waitFor({ state: "hidden" });
      if (await page.locator("#card-said").isVisible()) await page.keyboard.press("Escape");
      // The pen's panel, from the pill: marking a section took the tools off the page; they come back.
      if (await page.locator("#toolpill").isHidden()) {
        await openMore(page);
        await page.click("#tools-switch");
        await closeMenu(page);
      }
      await page.locator("#toolpill").waitFor({ state: "visible" });
      const pen = page.locator('#toolpill [data-tool="pen"]');
      if ((await pen.getAttribute("aria-pressed")) !== "true") await pen.click();
      await pen.click();
      await page.locator("#pen-pop").waitFor({ state: "visible" });
      await readable(page, "the pen's panel");
      await page.screenshot({ path: join(shots, "text-size-pen-panel.png") });
      await page.keyboard.press("Escape");
      await page.locator("#pen-pop").waitFor({ state: "hidden" });
      // The eraser's panel the same way.
      const eraser = page.locator('#toolpill [data-tool="eraser"]');
      await eraser.click();
      await eraser.click();
      await page.locator("#eraser-pop").waitFor({ state: "visible" });
      await readable(page, "the eraser's panel");
      await page.keyboard.press("Escape");
      noErrors(watch, "the notebook");
    });

    for (const [path, name, ready] of [["/", "the Library", "main"], ["/settings.html", "Settings", "main"], ["/hand.html", "My hand", "main"]] as const) {
      await suite.step("text size: " + name, async () => {
        await page.goto(base + path);
        await page.locator(ready).first().waitFor();
        await page.waitForLoadState("networkidle");
        await readable(page, name);
        await page.screenshot({ path: join(shots, "text-size-" + name.replace(/\W+/g, "-").toLowerCase() + ".png") });
        noErrors(watch, name);
      });
    }
  } finally {
    await ctx.close();
    await world.stop();
  }
}

if (import.meta.main) {
  const shotsAt = process.argv.indexOf("--shots");
  const shots = shotsAt >= 0 ? process.argv[shotsAt + 1]! : await shotsDir("lara-text-size-");
  const browser = await webkit.launch();
  const suite = new Suite();
  try {
    await textSizeSteps(suite, browser, shots);
  } finally {
    await browser.close();
  }
  process.exit(suite.failed.length > 0 ? 1 : 0);
}
