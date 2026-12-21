/**
 * The notebook page, an endless canvas: drawing with a synthesised pen, undo and redo, a reload,
 * pan and zoom by keyboard, the menu button (by keyboard, and dragged to another corner), zen
 * showing nothing but the button, a section kept as an image with no model, a portal and its
 * jump, a held straight line that snaps and a slow letter that does not, a new page and a rename.
 * The ≡ button and its panel are the app shell's (shell.ts): `.menu-btn` and `#shell-menu`.
 */
import type { Page } from "playwright";
import { assert, eventually, noErrors, type Suite } from "./harness.ts";
import { type PenPoint, penLetter, penLine, playStroke, playTimedStroke } from "./strokes.ts";

let nextPointer = 10;

export async function draw(page: Page, points: readonly PenPoint[], pointerType: "pen" | "touch" = "pen"): Promise<void> {
  await page.evaluate(playStroke, { selector: "#ink", points: [...points], pointerType, pointerId: nextPointer++ });
}

/** Draws on the page's clock: `stepMs` between points, then a hold of `holdMs` before the pen lifts. */
async function drawTimed(page: Page, points: readonly PenPoint[], stepMs: number, holdMs: number): Promise<void> {
  await page.evaluate(playTimedStroke, { selector: "#ink", points: [...points], pointerType: "pen" as const, pointerId: nextPointer++, stepMs, holdMs });
}

/** A pen tap: down and up at one point. */
async function tap(page: Page, x: number, y: number): Promise<void> {
  await draw(page, [{ x, y, pressure: 0.4 }, { x, y, pressure: 0.4 }]);
}

interface StoredStroke {
  readonly id: string;
  readonly shape?: unknown;
  readonly written?: { readonly id: string };
}

async function storedStrokes(page: Page, base: string, pageId: string): Promise<StoredStroke[]> {
  const res = await page.request.get(base + "/api/strokes?page=" + pageId);
  return ((await res.json()) as { strokes?: StoredStroke[] }).strokes ?? [];
}

const storedCount = async (page: Page, base: string, pageId: string): Promise<number> => (await storedStrokes(page, base, pageId)).length;

const currentPage = (page: Page): string => new URL(page.url()).searchParams.get("page") ?? "p1";

/** The number of strokes the canvas names in its label, "Canvas, 3 strokes". */
async function drawnCount(page: Page): Promise<number> {
  const label = (await page.getAttribute("#ink", "aria-label")) ?? "";
  const m = /Canvas, (\d+) stroke/.exec(label);
  return m ? Number(m[1]) : -1;
}

async function viewOf(page: Page): Promise<{ x: number; y: number; scale: number }> {
  const v = ((await page.getAttribute("#ink", "data-view")) ?? "0,0,1").split(",").map(Number);
  return { x: v[0] ?? 0, y: v[1] ?? 0, scale: v[2] ?? 1 };
}

/** Points in canvas units, moved to where they are on screen now; the view is read from the page. */
async function onScreen(page: Page, points: readonly PenPoint[]): Promise<PenPoint[]> {
  const v = await viewOf(page);
  return points.map((p) => ({ ...p, x: (p.x - v.x) * v.scale, y: (p.y - v.y) * v.scale }));
}

interface CanvasAnswer {
  readonly regions: { id: string; state: string; result?: { kind: string } }[];
  readonly portals: { id: string }[];
}

async function canvasOf(page: Page, base: string, pageId: string): Promise<CanvasAnswer> {
  const res = await page.request.get(base + "/api/canvas?page=" + pageId);
  assert(res.ok(), "GET /api/canvas answered " + res.status());
  return (await res.json()) as CanvasAnswer;
}

/** The shell's ≡ button and its panel. */
export const MENU = ".menu-btn";
export const PANEL = "#shell-menu";

export async function openMenu(page: Page): Promise<void> {
  if ((await page.getAttribute(MENU, "aria-expanded")) !== "true") await page.click(MENU);
  await page.locator(PANEL).waitFor({ state: "visible" });
}

export async function closeMenu(page: Page): Promise<void> {
  if ((await page.getAttribute(MENU, "aria-expanded")) === "true") {
    await page.focus(MENU);
    await page.keyboard.press("Escape");
  }
  await page.locator(PANEL).waitFor({ state: "hidden" });
}

/**
 * Presses a section's dot. At rest a section is only its content and its dot takes no press: a finger's tap on the
 * section (just inside its top-right corner, where the dot sits) brings its frame and its dot first, as on the iPad.
 */
export async function pressDot(page: Page, selector: string): Promise<void> {
  const dot = page.locator(selector).first();
  await dot.waitFor({ state: "attached" });
  const notes: string[] = [];
  for (let i = 0; i < 3 && (await dot.evaluate((h) => h.classList.contains("rest"))); i++) {
    notes.push(
      await dot.evaluate((h, id) => {
        const r = h.getBoundingClientRect();
        const ink = document.querySelector("#ink")!;
        const x = r.left + r.width / 2 - 12;
        const y = r.top + r.height / 2 + 12;
        const said: string[] = [];
        for (const [type, buttons] of [["pointerdown", 1], ["pointerup", 0]] as const) {
          said.push(type + ":" + ink.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: id, pointerType: "touch", isPrimary: true, button: 0, buttons, pressure: buttons ? 0.5 : 0, width: 10, height: 10, clientX: x, clientY: y })));
        }
        const top = document.elementFromPoint(x, y) as HTMLElement | null;
        return said.join(",") + " top " + (top?.tagName ?? "") + "#" + (top?.id ?? "") + " rest " + h.classList.contains("rest") + " active " + (document.activeElement?.id ?? "") + " pick " + !!document.querySelector("#agent-pick:not([hidden])");
      }, 7000 + nextPointer++),
    );
  }
  // Just after the Pencil wrote, a finger on the glass is taken for the palm: then the keyboard reaches the dot, as it always can.
  if (await dot.evaluate((h) => h.classList.contains("rest"))) {
    await page.focus("#ink");
    for (let i = 0; i < 80 && !(await dot.evaluate((h) => h === document.activeElement)); i++) await page.keyboard.press("Tab");
    if (!(await dot.evaluate((h) => h === document.activeElement))) throw new Error("neither a tap nor Tab brings the section's dot: " + notes.join(" | "));
  }
  await dot.click();
}

/** Opens a converted section's card by its dot: cards are closed at rest. */
export async function openCard(page: Page, region: string): Promise<void> {
  const card = page.locator("#card-" + region);
  if (await card.isVisible()) return;
  const dot = '#overlay .handle[aria-controls="card-' + region + '"]';
  await pressDot(page, dot);
  await eventually("the card opens by its dot", async () => card.isVisible(), 5000).catch(async (e: unknown) => {
    const why = await page.evaluate((d) => {
      const h = document.querySelector(d) as HTMLElement | null;
      return JSON.stringify({ dot: h?.className, expanded: h?.getAttribute("aria-expanded"), active: document.activeElement?.id || document.activeElement?.className, pick: !!document.querySelector("#agent-pick:not([hidden])"), cards: [...document.querySelectorAll("#overlay .result")].map((c) => c.id + ":" + (c as HTMLElement).hidden) });
    }, dot);
    throw new Error(String(e) + " " + why);
  });
}

/**
 * Picks a tool as a person would. With the tools on the page, the pill holds the Pen, the Eraser and Select (pressed
 * only when not in hand: a press on the tool in hand opens its panel); the menu does not repeat them. Marking a section
 * by its box is the menu's alone, with the tools off the page (the pill's way is Select, then Convert): so for it the
 * tools are taken off the page first; the Text tool too (the pill's Text opens a box where the pen was instead).
 */
export async function chooseTool(page: Page, tool: string): Promise<void> {
  if (await page.locator("#toolpill").isVisible()) {
    if (tool === "pen" || tool === "eraser" || tool === "select") {
      const b = page.locator('#toolpill [data-tool="' + tool + '"]');
      if ((await b.getAttribute("aria-pressed")) !== "true") await b.click();
      return;
    }
    // Marking a section, and the Text tool that places a box where it is tapped, are the menu's with the tools off the
    // page (with them on, the pill's Text opens a box where the pen was): so for these the tools are taken off first.
    if (tool === "section" || tool === "text") {
      await openMore(page);
      await page.click("#tools-switch");
      await page.locator("#toolpill").waitFor({ state: "hidden" });
    }
  }
  await openMenu(page);
  // Marking a section is in the daily row; the other tools are behind the panel's closed More.
  if (!(await page.locator(PANEL + ' [data-tool="' + tool + '"]').isVisible())) await openMore(page);
  await page.click(PANEL + ' [data-tool="' + tool + '"]');
  await closeMenu(page);
}

/**
 * Opens ≡ › More › Pen, the pen's whole view: from the menu with the tools off the page; with them on the page, the
 * pill's Pen panel reaches it ("All pen settings"), as the menu does not list it again.
 */
export async function openPenRow(page: Page): Promise<void> {
  if (await page.locator("#toolpill").isVisible()) {
    if (await page.locator("#pen-more").isVisible()) return;
    const b = page.locator('#toolpill [data-tool="pen"]');
    if ((await b.getAttribute("aria-pressed")) !== "true") await b.click();
    await b.click();
    await page.click('#pen-pop [data-act="pen-all"]');
    await page.locator("#pen-more .pen-pad").waitFor({ state: "visible" });
    return;
  }
  await openMore(page);
  if (!(await page.locator("#pen-more").evaluate((d: HTMLDetailsElement) => d.open))) await page.click("#pen-more > summary");
}

/**
 * The pen's tip, from its panel: the pill's Pen panel with the tools on the page, else ≡ › More › Pen. The pencil is a
 * tip of the pen, never a tool of its own.
 */
export async function chooseTip(page: Page, tip: "pen" | "pencil" | "fineliner"): Promise<void> {
  await chooseTool(page, "pen");
  if (await page.locator("#toolpill").isVisible()) {
    await page.click('#toolpill [data-tool="pen"]');
    await page.click('#pen-pop [data-tip="' + tip + '"]');
    await page.keyboard.press("Escape");
    await page.locator("#pen-pop").waitFor({ state: "hidden" });
    return;
  }
  await openPenRow(page);
  await page.click('#nb-pen [data-tip="' + tip + '"]');
  await closeMenu(page);
}

/** Opens the notebook panel's closed More (the other tools, colours, the pill, this page, pen and paper); the panel opens first. */
export async function openMore(page: Page): Promise<void> {
  await openMenu(page);
  if (!(await page.locator("#nb-more").evaluate((d: HTMLDetailsElement) => d.open))) await page.click("#nb-more > summary");
}

/** Opens one of the panel's closed rows (paper on the first level; page-more, pen-more (settings opens it) and erased-ink inside More). */
export async function openRow(page: Page, id: string): Promise<void> {
  // Fingers, clean-up and how much ink are in the one "Pen and fingers" row now (ink-page.ts fingerSets).
  if (id === "settings") return openPenRow(page);
  await openMenu(page);
  if (id !== "paper") await openMore(page);
  if (!(await page.locator("#" + id).evaluate((d: HTMLDetailsElement) => d.open))) await page.click("#" + id + " > summary");
}

/** Runs in the page: what can be seen in the app besides the canvas (its layers and overlay). */
function visibleChrome(): string[] {
  const out: string[] = [];
  for (const e of document.querySelectorAll<HTMLElement>("#app > *, body > *")) {
    if (e.id === "app" || e.id === "main" || e.tagName === "SCRIPT") continue;
    const r = e.getBoundingClientRect();
    const s = getComputedStyle(e);
    if (r.width <= 1 || r.height <= 1 || s.display === "none" || s.visibility === "hidden" || e.classList.contains("sr")) continue;
    // The skip link is placed off screen until it is focused.
    if (r.bottom <= 0) continue;
    out.push(e.id || e.className || e.tagName.toLowerCase());
  }
  if (document.querySelector("#overlay")!.children.length > 0) out.push("overlay items");
  return out;
}

/** The three strokes the later steps work on, one above another, clear of the menu button. */
const THREE = [penLine([60, 180], [260, 190]), penLine([60, 260], [260, 280]), penLine([60, 340], [260, 330])];

export async function notebookSteps(suite: Suite, page: Page, base: string, watch: { take(): string[] }): Promise<void> {
  await suite.step("notebook opens as a whole-screen canvas; on a tablet with the tools on the page, turned off, zen shows nothing but the menu button", async () => {
    // The root is the Library now; a note opens at its address, as old links did.
    await page.goto(base + "/?page=p1");
    await page.waitForLoadState("networkidle");
    await page.locator("#ink").waitFor();
    // A touch screen this size is a tablet: the tools start on the page.
    const first = await page.evaluate(visibleChrome);
    assert(first.some((s) => s.includes("menu-btn")) && first.some((s) => s.includes("toolpill")), "a tablet does not start with the tools on the page: " + first.join(", "));
    await openMore(page);
    await page.click("#tools-switch");
    await closeMenu(page);
    const seen = await page.evaluate(visibleChrome);
    assert(seen.length === 1 && seen[0]!.includes("menu-btn"), "visible besides the canvas: " + seen.join(", "));
    const box = await page.locator("#ink").boundingBox();
    const size = page.viewportSize();
    assert(box !== null && size !== null && box.width === size.width && box.height === size.height, "the canvas does not fill the screen");
    noErrors(watch, "opening /");
  });

  await suite.step("three pen strokes are drawn and stored, thinned", async () => {
    for (const s of THREE) await draw(page, s);
    await eventually("three strokes on the canvas", async () => (await drawnCount(page)) === 3);
    await eventually("three strokes on the server", async () => (await storedCount(page, base, "p1")) === 3);
    noErrors(watch, "drawing");
  });

  await suite.step("undo and redo from the panel", async () => {
    await openMenu(page);
    await page.click("#undo");
    await eventually("two strokes after undo", async () => (await drawnCount(page)) === 2 && (await storedCount(page, base, "p1")) === 2);
    await openMore(page);
    await page.click("#redo");
    await eventually("three strokes after redo", async () => (await drawnCount(page)) === 3 && (await storedCount(page, base, "p1")) === 3);
    await closeMenu(page);
    noErrors(watch, "undo and redo");
  });

  await suite.step("strokes come back after a reload", async () => {
    await page.reload();
    await eventually("three strokes after reload", async () => (await drawnCount(page)) === 3);
    noErrors(watch, "reload");
  });

  await suite.step("arrows pan, plus and minus zoom, and 0 fits everything, by keyboard", async () => {
    await page.focus("#ink");
    const v0 = await viewOf(page);
    await page.keyboard.press("ArrowRight");
    await eventually("the view moved right", async () => (await viewOf(page)).x > v0.x + 10);
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("+");
    await eventually("zoomed in", async () => (await viewOf(page)).scale > v0.scale * 1.2);
    await page.keyboard.press("-");
    await eventually("zoomed back", async () => Math.abs((await viewOf(page)).scale - v0.scale) < 0.01);
    for (let i = 0; i < 12; i++) await page.keyboard.press("ArrowDown");
    await page.keyboard.press("0");
    await eventually("everything in view", async () => {
      const v = await viewOf(page);
      const size = page.viewportSize()!;
      return v.x <= 60 && v.y <= 180 && v.x + size.width / v.scale >= 260 && v.y + size.height / v.scale >= 340;
    });
    noErrors(watch, "keyboard view");
  });

  await suite.step("the menu button opens by keyboard, closes with Escape, and drags to another corner", async () => {
    await page.focus(MENU);
    await page.keyboard.press("Enter");
    await page.locator(PANEL).waitFor({ state: "visible" });
    assert((await page.getAttribute(MENU, "aria-expanded")) === "true", "aria-expanded is not true");
    await page.keyboard.press("Escape");
    await page.locator(PANEL).waitFor({ state: "hidden" });
    assert(await page.evaluate(() => document.activeElement?.classList.contains("menu-btn") === true), "the focus did not come back to the menu button");
    const b = (await page.locator(MENU).boundingBox())!;
    const size = page.viewportSize()!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(size.width / 3, size.height * 0.6, { steps: 8 });
    await page.mouse.move(40, size.height - 40, { steps: 8 });
    await page.mouse.up();
    await eventually("the button sits bottom left", async () => {
      const a = await page.locator(MENU).boundingBox();
      return a !== null && a.x < size.width / 2 && a.y > size.height / 2;
    });
    assert((await page.getAttribute(MENU, "aria-expanded")) === "false", "a drag opened the panel");
    await eventually("the corner is kept by the server", async () => {
      const res = await page.request.get(base + "/api/settings");
      return ((await res.json()) as { chrome?: { corner?: string } }).chrome?.corner === "bl";
    });
    await page.reload();
    await page.locator("#ink").waitFor();
    await eventually("still bottom left after a reload", async () => {
      const a = await page.locator(MENU).boundingBox();
      return a !== null && a.x < size.width / 2 && a.y > size.height / 2;
    });
    noErrors(watch, "menu button");
  });

  await suite.step("a section round the strokes is kept as an image with no model", async () => {
    await chooseTool(page, "section");
    // A drag from corner to corner round the three strokes, wherever the reload left the view.
    await draw(page, await onScreen(page, penLine([40, 160], [300, 360], 16)));
    await page.locator("#overlay .handle").first().waitFor();
    // Marking a section opens its convert sheet: a kind is picked, then the one button converts.
    await page.locator("#region-menu").waitFor();
    await page.click('#region-menu [data-want="image"]');
    await page.click('#region-menu [data-act="convert"]');
    await eventually("the section is converted on the server", async () => {
      const c = await canvasOf(page, base, "p1");
      return c.regions.length === 1 && c.regions[0]!.state === "converted" && c.regions[0]!.result?.kind === "image";
    }, 15_000);
    // At rest the picture stands in place of the ink, with no card round it: the ink drawn again on the paper, with no ground.
    await page.locator("#overlay [data-plate] svg.picture-ink path").first().waitFor();
    noErrors(watch, "section as image");
  });

  await suite.step("a portal is made with two taps and its arrow jumps there and back", async () => {
    await chooseTool(page, "portal");
    await tap(page, 400, 600);
    await page.locator("#portal-bar").waitFor({ state: "visible" });
    await page.focus("#ink");
    for (let i = 0; i < 10; i++) await page.keyboard.press("ArrowDown");
    await tap(page, 300, 300);
    await page.locator("#overlay .chip.portal").waitFor();
    await eventually("the portal is on the server", async () => (await canvasOf(page, base, "p1")).portals.length === 1);
    for (let i = 0; i < 10; i++) await page.keyboard.press("ArrowUp");
    const before = await viewOf(page);
    await page.locator("#overlay .chip.portal").click();
    // data-view is in canvas units; the jump is measured on screen (417 pixels here), whatever the zoom.
    await eventually("the view jumped", async () => {
      const v = await viewOf(page);
      return Math.abs(v.y - before.y) * v.scale > 300;
    });
    await page.locator("#back-chip").waitFor({ state: "visible" });
    await page.click("#back-chip");
    await eventually("back where it was", async () => Math.abs((await viewOf(page)).y - before.y) < 1);
    await chooseTool(page, "pen");
    noErrors(watch, "portal");
  });

  await suite.step("a straight line held still snaps to a clean line, and undo brings back the ink as written", async () => {
    const pageId = currentPage(page);
    const before = (await storedStrokes(page, base, pageId)).length;
    await drawTimed(page, penLine([60, 500], [420, 504], 20), 8, 1000);
    let clean: StoredStroke | undefined;
    await eventually("a clean line is stored", async () => {
      const list = await storedStrokes(page, base, pageId);
      clean = list.length === before + 1 ? list[list.length - 1] : undefined;
      return clean?.shape !== undefined && clean.written !== undefined;
    });
    await page.focus("#ink");
    await page.keyboard.press("Control+z");
    await eventually("the ink as written is back", async () => {
      const list = await storedStrokes(page, base, pageId);
      const last = list[list.length - 1];
      return list.length === before + 1 && last?.id === clean!.written!.id && last.shape === undefined;
    });
    noErrors(watch, "snap and undo");
  });

  await suite.step("a letter written slowly, with a pause at its foot, is not cleaned up", async () => {
    const pageId = currentPage(page);
    const before = (await storedStrokes(page, base, pageId)).length;
    await drawTimed(page, penLetter(80, 620), 120, 1000);
    await eventually("the letter is stored", async () => (await storedStrokes(page, base, pageId)).length === before + 1);
    const last = (await storedStrokes(page, base, pageId)).pop();
    assert(last?.shape === undefined && last?.written === undefined, "the slow letter was redrawn as a shape");
    noErrors(watch, "slow letter");
  });

  await suite.step("the eraser rubs out where it passes: the stroke it crosses is cut in two, and undo gives it back", async () => {
    const pageId = currentPage(page);
    // A stroke of its own: the strokes above are under their kept picture, hidden, and the eraser leaves hidden ink alone.
    const was = await storedCount(page, base, pageId);
    await draw(page, await onScreen(page, penLine([520, 260], [720, 270])));
    await eventually("the stroke to erase is stored", async () => (await storedCount(page, base, pageId)) === was + 1);
    const before = was + 1;
    await chooseTool(page, "eraser");
    await draw(page, await onScreen(page, penLine([620, 230], [620, 300])));
    // The precise eraser (the first way): the crossed stroke gives way to its two ends.
    await eventually("the stroke cut in two", async () => (await storedCount(page, base, pageId)) === before + 1);
    await page.focus("#ink");
    await page.keyboard.press("Control+z");
    await eventually("the stroke is back", async () => (await storedCount(page, base, pageId)) === before);
    await chooseTool(page, "pen");
    noErrors(watch, "eraser");
  });

  await suite.step("a new page is made from the panel and renamed", async () => {
    await openMenu(page);
    // The link names the page open now (the start page writes it in): the new page is another.
    const was = new URL(page.url()).searchParams.get("page");
    await Promise.all([page.waitForURL((u) => u.searchParams.get("page") !== null && u.searchParams.get("page") !== was), page.click("#page-new")]);
    await page.waitForLoadState("networkidle");
    await page.locator("#ink").waitFor();
    await openMenu(page);
    await page.click("#page-rename");
    await page.fill("#rename-input", "Algebra practice");
    await page.press("#rename-input", "Enter");
    await eventually("the title changes", async () => (await page.title()) === "Lära: Algebra practice");
    const res = await page.request.get(base + "/api/pages");
    const titles = ((await res.json()) as { pages: { title: string }[] }).pages.map((p) => p.title);
    assert(titles.includes("Algebra practice"), "server titles: " + titles.join(", "));
    assert((await drawnCount(page)) === 0, "the new page is not empty");
    await closeMenu(page);
    noErrors(watch, "new page and rename");
  });
}
