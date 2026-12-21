/**
 * A converted section is one object, and only what is meant to show is drawn (the iPad photos of a converted page):
 * - At rest a converted picture is only its content: no dashed box, no dot; on dark paper the picture is the ink, light
 *   on the dark paper, never a rectangle of an older paper's colour.
 * - The photo's bug: a lasso over a converted picture takes the section whole ("1 section selected"); dragged, the
 *   picture moves, no hidden ink appears, and the server's section and its strokes moved by the same delta; one undo
 *   puts it all back.
 * - A finger tap shows its light frame and one small handle (44 points); a tap elsewhere takes them away; the
 *   keyboard's focus on the handle picks it, Tab reaches the frame, arrow keys and Enter move it.
 * - A section marked and never filled goes when marking ends; Undo brings it back; opening the page clears it again.
 * - A page of 300 converted sections pans with only the results near the view in the page (measured, reported).
 * At iPad (1180x820) and phone (390x844) sizes, dark paper and light, on a lara-server of its own.
 *
 *   bun src/section-objects.ts [--shots <folder>] [--only <word>]
 */
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { testTmpBase } from "./test-tmp.ts";
import { join } from "node:path";
import { type Browser, type Page, webkit } from "playwright";
import { assert, eventually, noErrors, settle, Suite, watchPage } from "./harness.ts";
import { chooseTool, closeMenu, draw, openMenu } from "./notebook.ts";
import { startServer } from "./server.ts";
import { type PenPoint, penLine, penLoop } from "./strokes.ts";
import { PALM_AFTER_MS } from "../../../apps/lara-sida/src/canvas-palm.ts";

const SIZES = [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const;
const DARK_PAPER = "#26282e";

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}
interface Region {
  readonly id: string;
  readonly state: string;
  readonly rect: Rect;
  readonly strokeIds: readonly string[];
  readonly result?: { kind: string };
  readonly show?: string;
}
interface StrokeJson {
  readonly id: string;
  readonly xy: readonly number[];
}

async function regions(page: Page, base: string, pg: string): Promise<Region[]> {
  return ((await (await page.request.get(base + "/api/canvas?page=" + pg)).json()) as { regions: Region[] }).regions;
}
async function strokes(page: Page, base: string, pg: string): Promise<StrokeJson[]> {
  return ((await (await page.request.get(base + "/api/strokes?page=" + pg)).json()) as { strokes: StrokeJson[] }).strokes;
}
/** The top-left of the given strokes' points, in page units. */
function inkCorner(list: readonly StrokeJson[]): { x: number; y: number } {
  let x = Infinity;
  let y = Infinity;
  for (const s of list) for (let i = 0; i + 1 < s.xy.length; i += 2) (x = Math.min(x, s.xy[i]!)), (y = Math.min(y, s.xy[i + 1]!));
  return { x, y };
}

/** The canvas's view as the page keeps it (x, y, scale). */
async function viewOf(page: Page): Promise<string> {
  return (await page.getAttribute("#ink", "data-view")) ?? "";
}
/** Asserts an element is wholly on the screen. */
async function onScreen(page: Page, selector: string, what: string): Promise<void> {
  const b = await page.locator(selector).boundingBox();
  const vp = page.viewportSize()!;
  assert(b !== null && b.x >= 0 && b.y >= 0 && b.x + b.width <= vp.width && b.y + b.height <= vp.height, what + " is not on the screen: " + JSON.stringify(b) + " in " + JSON.stringify(vp));
}

/** A cat's face, as three strokes in a w-wide box at x0, y0: the head with ears, two eyes, the mouth. */
function cat(x0: number, y0: number, w: number): PenPoint[][] {
  const p = (x: number, y: number): PenPoint => ({ x: x0 + x * w, y: y0 + y * w, pressure: 0.5 });
  const head: PenPoint[] = [];
  for (let i = 0; i <= 24; i++) {
    const a = Math.PI * (0.15 + (1.7 * i) / 24);
    head.push(p(0.5 + 0.38 * Math.sin(a), 0.55 - 0.38 * Math.cos(a)));
  }
  const ears = [p(0.18, 0.3), p(0.12, 0.02), p(0.35, 0.2), p(0.65, 0.2), p(0.88, 0.02), p(0.82, 0.3)];
  const mouth = [p(0.38, 0.7), p(0.45, 0.65), p(0.5, 0.7), p(0.55, 0.65), p(0.62, 0.7)];
  return [head, ears, mouth];
}

/** Runs in the page: how many of the paper's pixels in a screen box hold ink or a mark (alpha over 40). */
function paperMarks(box: { x: number; y: number; w: number; h: number }): number {
  const c = document.querySelector<HTMLCanvasElement>("#ink-paper")!;
  const k = c.width / c.getBoundingClientRect().width;
  const x = Math.max(0, Math.floor(box.x * k));
  const y = Math.max(0, Math.floor(box.y * k));
  const w = Math.min(c.width - x, Math.ceil(box.w * k));
  const h = Math.min(c.height - y, Math.ceil(box.h * k));
  if (w <= 0 || h <= 0) return 0;
  const d = c.getContext("2d")!.getImageData(x, y, w, h).data;
  let n = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i]! > 40) n++;
  return n;
}

/** Runs in the page: a finger's quick tap at a point of the canvas. */
/** Runs in every document: keeps the time of the Pencil's last lift, on the page's clock. */
function recordPenLifts(): void {
  for (const type of ["pointerup", "pointercancel"]) {
    addEventListener(type, (e) => {
      if ((e as PointerEvent).pointerType === "pen") (window as unknown as { penUpAt: number }).penUpAt = e.timeStamp;
    }, true);
  }
}

/** The palm guard's window after the Pencil's last lift has passed, read on the page's clock: a finger now is a finger. */
async function pastPalmWindow(page: Page): Promise<void> {
  await page.waitForFunction((ms) => performance.now() - ((window as unknown as { penUpAt?: number }).penUpAt ?? -Infinity) > ms, PALM_AFTER_MS);
}

function fingerTap(args: { x: number; y: number; id: number }): void {
  const t = document.querySelector("#ink")!;
  const o = t.getBoundingClientRect();
  for (const [type, buttons] of [["pointerdown", 1], ["pointerup", 0]] as const) {
    t.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: args.id, pointerType: "touch", isPrimary: true, button: 0, buttons, pressure: buttons ? 0.5 : 0, width: 10, height: 10, clientX: o.left + args.x, clientY: o.top + args.y }));
  }
}

/** WCAG contrast of two #rrggbb or rgb() colours. */
function contrastOf(a: string, b: string): number {
  const rgb = (s: string): number[] => {
    const m = /^#([0-9a-f]{6})$/i.exec(s.trim());
    if (m) return [0, 2, 4].map((i) => parseInt(m[1]!.slice(i, i + 2), 16));
    return (s.match(/[\d.]+/g) ?? ["0", "0", "0"]).slice(0, 3).map(Number);
  };
  const lum = (c: number[]): number => {
    const [r, g, bl] = c.map((v) => {
      const x = v / 255;
      return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [x, y] = [lum(rgb(a)), lum(rgb(b))].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
}

let pointer = 9000;

export async function sectionObjectSteps(suite: Suite, browser: Browser, shots: string, only: string | null = null): Promise<void> {
  const server = await startServer();
  const base = server.base;
  try {
    for (const [name, viewport] of SIZES) {
      for (const scheme of ["dark", "light"] as const) {
        if (only !== null && !(name + " " + scheme).includes(only) && only !== "objects") continue;
        const tag = name + "-" + scheme;
        const pg = "objects-" + tag;
        const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2, colorScheme: scheme });
        // Dark paper, as on the iPad in the photo; light is the app's own paper.
        if (scheme === "dark") await ctx.addInitScript((k) => localStorage.setItem(k, JSON.stringify({ colour: "dark", style: "plain" })), "lara-paper:" + pg);
        await ctx.addInitScript(recordPenLifts);
        const page = await ctx.newPage();
        const watch = watchPage(page);
        const w = name === "ipad" ? 180 : 120;
        const x0 = name === "ipad" ? 220 : 60;
        const top = 220;
        const box: Rect = { x: x0 - 20, y: top - 20, w: w + 40, h: w + 40 };
        const handle = (id: string): string => '#overlay .handle[aria-controls="card-' + id + '"]';
        let id = "";

        await suite.step("objects (" + tag + "): a converted picture at rest is only its content: no box, no dot; its ink follows the paper", async () => {
          await page.goto(base + "/?page=" + pg);
          await page.locator("#ink").waitFor();
          for (const s of cat(x0, top, w)) await draw(page, s);
          await eventually("three strokes kept", async () => (await strokes(page, base, pg)).length === 3, 15_000);
          await chooseTool(page, "section");
          await draw(page, penLine([box.x, box.y], [box.x + box.w, box.y + box.h], 16));
          await page.locator("#region-menu").waitFor();
          await page.click('#region-menu [data-want="image"]');
          await page.click('#region-menu [data-act="convert"]');
          await eventually("kept as a picture", async () => (await regions(page, base, pg))[0]?.state === "converted", 15_000);
          id = (await regions(page, base, pg))[0]!.id;
          // Marking ends: the page is the paper again.
          await chooseTool(page, "pen");
          const svg = page.locator('#overlay [data-plate="' + id + '"] svg.picture-ink');
          await svg.waitFor();
          const dot = await page.locator(handle(id)).evaluate((h) => [getComputedStyle(h).opacity, h.className, document.activeElement === h, h.getAttribute("aria-expanded")].join(" "));
          assert(dot.startsWith("0 "), "the section's dot shows at rest: " + dot);
          assert((await page.locator(handle(id)).evaluate((h) => getComputedStyle(h).pointerEvents)) === "none", "the hidden dot takes presses");
          // No dashed box and no hidden ink on the paper where the section is.
          const marks = await page.evaluate(paperMarks, { x: box.x - 4, y: box.y - 4, w: box.w + 8, h: box.h + 8 });
          assert(marks === 0, "the paper shows " + marks + " pixels of outline or hidden ink under the picture");
          // The picture is the ink, on transparent ground, in the paper's ink colour.
          const fill = await svg.locator("path").first().getAttribute("fill");
          const paper = scheme === "dark" ? DARK_PAPER : await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--paper").trim() || "#ffffff");
          assert(fill !== null && contrastOf(fill, paper) >= 3, "the picture's ink does not stand out on the paper: " + fill + " on " + paper);
          assert((await svg.locator("rect").count()) === 0, "the picture has a ground");
          await page.screenshot({ path: join(shots, tag + "-objects-rest.png") });
          noErrors(watch, "rest " + tag);
        });

        await suite.step("objects (" + tag + "): a lasso over the converted picture takes it whole; dragged, the picture moves with its hidden ink, no ink appears, one undo", async () => {
          await chooseTool(page, "select");
          // Round the picture, from outside it, as the photo's lasso was drawn.
          await draw(page, penLoop(box.x - 24, box.y - 24, box.w + 48, box.h + 48));
          await eventually("one section selected", async () => (await page.textContent("#select-count")) === "1 section selected");
          assert(!(await page.locator("#select-smooth").isVisible()), "a stroke tool shows for a section");
          // The one selection bar, for a section: Move is by drag; Convert again…, Agent, Delete, ✕.
          const offered = await page.locator("#select-bar button").evaluateAll((bs) => bs.filter((b) => (b as HTMLElement).offsetParent !== null).map((b) => b.getAttribute("aria-label") ?? b.textContent!.trim()));
          assert(JSON.stringify(offered) === JSON.stringify(["Convert again…", "Type here", "Guides", "Duplicate", "Agent", "Delete", "Done: clear the selection"]), "a section's bar offers " + offered.join(", "));
          const before = (await regions(page, base, pg))[0]!;
          const inkBefore = inkCorner((await strokes(page, base, pg)).filter((s) => before.strokeIds.includes(s.id)));
          const [dx, dy] = name === "ipad" ? [260, 120] : [40, 260];
          const cx = box.x + box.w / 2;
          const cy = box.y + box.h / 2;
          await draw(page, penLine([cx, cy], [cx + dx, cy + dy], 20));
          await eventually("the section moved on the server", async () => {
            const r = (await regions(page, base, pg))[0]!;
            return Math.abs(r.rect.x - (before.rect.x + dx)) < 0.05 && Math.abs(r.rect.y - (before.rect.y + dy)) < 0.05;
          }, 15_000);
          const after = (await regions(page, base, pg))[0]!;
          const visible = await strokes(page, base, pg);
          // Its ink moved with it, by the same delta, still its own; the ink left behind is hidden, nothing deleted.
          assert(visible.length === 3, "the page shows " + visible.length + " strokes, not the 3 it had");
          assert(after.strokeIds.every((s) => !before.strokeIds.includes(s)) && after.strokeIds.length === 3, "the section's ink was not moved with it");
          const inkAfter = inkCorner(visible.filter((s) => after.strokeIds.includes(s.id)));
          assert(Math.abs(inkAfter.x - inkBefore.x - dx) < 0.05 && Math.abs(inkAfter.y - inkBefore.y - dy) < 0.05, "the ink moved by another delta than the section: " + JSON.stringify([inkBefore, inkAfter, dx, dy]));
          // On screen: the picture is at the new place, and no ink shows anywhere (the moved ink stays hidden under it).
          await eventually("the picture is at its new place", async () => {
            const b = await page.locator('#overlay [data-plate="' + id + '"]').boundingBox();
            return b !== null && Math.abs(b.x - after.rect.x) < 2 && Math.abs(b.y - after.rect.y) < 2;
          });
          await eventually("no ink on the paper", async () => (await page.evaluate(paperMarks, { x: 0, y: 0, w: viewport.width, h: viewport.height })) === 0);
          await page.screenshot({ path: join(shots, tag + "-objects-moved.png") });
          // One undo puts it all back.
          await page.click("#select-done");
          await page.focus("#ink");
          await page.keyboard.press("Control+z");
          await eventually("the move undone on the server", async () => {
            const r = (await regions(page, base, pg))[0]!;
            return Math.abs(r.rect.x - before.rect.x) < 0.05 && Math.abs(r.rect.y - before.rect.y) < 0.05;
          }, 15_000);
          assert((await strokes(page, base, pg)).length === 3, "the undo left another number of strokes");
          await eventually("no ink on the paper after the undo", async () => (await page.evaluate(paperMarks, { x: 0, y: 0, w: viewport.width, h: viewport.height })) === 0);
          noErrors(watch, "move " + tag);
        });

        await suite.step("objects (" + tag + "): a selected section's Guides opens guides over its box, and Type here types just under it; each gives the pen back; Enter in Select offers them by keys", async () => {
          const r = (await regions(page, base, pg))[0]!;
          const lasso = async (): Promise<void> => {
            await chooseTool(page, "select");
            await draw(page, penLoop(box.x - 24, box.y - 24, box.w + 48, box.h + 48));
            await eventually("one section selected", async () => (await page.textContent("#select-count")) === "1 section selected");
          };
          // Guides: a box of lines over the section, with its bar; Done leaves the page as it was.
          await lasso();
          await page.click("#select-guides");
          await page.locator(".guide-bar").waitFor({ state: "visible" });
          assert(!(await page.locator("#select-bar").isVisible()), "the selection bar stayed under the guides");
          // The guides are for writing inside: the pen is back in hand, as before Select.
          assert((await page.getAttribute('#toolpill [data-tool="pen"]', "aria-pressed")) === "true" || (await page.locator("#toolpill").isHidden()), "Guides did not give the pen back");
          await page.screenshot({ path: join(shots, tag + "-objects-section-guides.png") });
          await page.click("#guides-done");
          await page.locator(".guide-bar").waitFor({ state: "hidden" });
          // Type here: a text box just under the section; saved, it is a typed block below it; one Undo takes it away.
          await lasso();
          await page.click("#select-type");
          await page.locator("#new-text").waitFor({ state: "visible" });
          const tb = (await page.locator(".new-text").boundingBox())!;
          const plate = (await page.locator('#overlay [data-plate="' + id + '"]').boundingBox())!;
          assert(tb.y >= plate.y + plate.height - 2, "Type here opened over the section, not under it: " + JSON.stringify([tb, plate]));
          await page.locator("#new-text").fill("Under the picture");
          await page.locator(".new-text").getByRole("button", { name: "Save" }).click();
          await page.locator("#overlay [data-plate]", { hasText: "Under the picture" }).waitFor();
          await eventually("a typed block under the section on the server", async () => {
            const all = await regions(page, base, pg);
            const t = all.find((x) => x.id !== id);
            return all.length === 2 && t !== undefined && t.rect.y >= r.rect.y + r.rect.h;
          }, 15_000);
          // The typed block is taken away again (by the Mac's API: what is tested here is where it was put), so the steps
          // after start from the one section.
          const typed = (await regions(page, base, pg)).find((x) => x.id !== id)!;
          const gone = await page.request.delete(base + "/api/canvas/region/" + typed.id + "?page=" + pg);
          assert(gone.ok(), "the typed block was not removed: " + gone.status());
          await page.reload();
          await page.locator("#ink").waitFor();
          await eventually("one section again", async () => (await regions(page, base, pg)).length === 1, 15_000);
          // Guides for a part are the Select bar's alone (Paper rules the whole page): ≡ › Paper has no Guides of its own.
          await openMenu(page);
          if (!(await page.locator("#paper").evaluate((d: HTMLDetailsElement) => d.open))) await page.click("#paper > summary");
          assert((await page.locator("#paper").getByRole("button", { name: /Guides/ }).count()) === 0, "Paper still offers Guides for a part");
          await closeMenu(page);
          // By keys: Enter in Select puts a box at the middle of the view; its bar offers Type here and Guides.
          await chooseTool(page, "select");
          await page.focus("#ink");
          await page.keyboard.press("Enter");
          await page.locator("#select-bar[data-empty]").waitFor({ state: "visible" });
          assert(await page.locator("#select-guides").isVisible(), "Enter in Select offers no Guides");
          await page.click("#select-done");
          await chooseTool(page, "pen");
          noErrors(watch, "section bar " + tag);
        });

        await suite.step("objects (" + tag + "): a finger tap shows the frame and one 44-point handle; a tap elsewhere takes them away; the keyboard picks and moves it", async () => {
          await chooseTool(page, "pen");
          const r = (await regions(page, base, pg))[0]!;
          // A finger landing within the palm window after the last step's Pencil lift is a palm, and picks nothing.
          await pastPalmWindow(page);
          await page.evaluate(fingerTap, { x: r.rect.x + r.rect.w / 2, y: r.rect.y + r.rect.h / 2, id: pointer++ });
          await page.locator("#agent-pick").waitFor({ state: "visible" });
          await eventually("its handle shows", async () => (await page.locator(handle(id)).evaluate((h) => getComputedStyle(h).opacity)) === "1");
          const hb = (await page.locator(handle(id)).boundingBox())!;
          assert(hb.width >= 44 && hb.height >= 44, "the handle is smaller than 44 points: " + JSON.stringify(hb));
          await page.screenshot({ path: join(shots, tag + "-objects-picked.png") });
          // With the frame, its view switch: My ink is one more tap. The handle opens its card (its list: Convert again…),
          // which does not repeat the switch.
          assert(await page.locator('#frame-switch[data-region="' + id + '"] [data-act="show-ink"]').isVisible(), "the frame shows no My ink");
          await page.click(handle(id));
          await page.locator("#card-" + id).waitFor({ state: "visible" });
          assert((await page.locator("#card-" + id + ' [data-act="show-ink"]').count()) === 0, "the card repeats the frame's switch");
          await page.keyboard.press("Escape");
          await page.locator("#card-" + id).waitFor({ state: "hidden" });
          // A tap elsewhere: only the content again.
          await page.evaluate(fingerTap, { x: viewport.width - 30, y: viewport.height - 120, id: pointer++ });
          await page.locator("#agent-pick").waitFor({ state: "detached" });
          await eventually("its handle hides", async () => (await page.locator(handle(id)).evaluate((h) => getComputedStyle(h).opacity)) === "0");
          // The keyboard: the handle's focus picks it; Tab reaches the frame; arrows and Enter move it, one undo.
          await page.focus("#ink");
          for (let i = 0; i < 60 && !(await page.locator(handle(id)).evaluate((h) => h === document.activeElement)); i++) await page.keyboard.press("Tab");
          assert(await page.locator(handle(id)).evaluate((h) => h === document.activeElement), "Tab never reaches the section's handle");
          await page.locator("#agent-pick").waitFor({ state: "visible" });
          assert((await page.locator(handle(id)).evaluate((h) => getComputedStyle(h).opacity)) === "1", "the focused handle does not show");
          await page.keyboard.press("Tab");
          assert(await page.evaluate(() => document.activeElement?.id === "agent-pick"), "Tab from the handle does not reach the frame");
          for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
          await page.keyboard.press("Enter");
          await eventually("moved by the keys on the server", async () => Math.abs((await regions(page, base, pg))[0]!.rect.x - (r.rect.x + 30)) < 0.05, 15_000);
          await page.keyboard.press("Escape");
          await page.focus("#ink");
          await page.keyboard.press("Control+z");
          await eventually("the key move undone", async () => Math.abs((await regions(page, base, pg))[0]!.rect.x - r.rect.x) < 0.05, 15_000);
          noErrors(watch, "picked " + tag);
        });

        await suite.step("objects (" + tag + "): a section marked and never filled goes when marking ends; Undo brings it back; opening the page clears it again", async () => {
          await chooseTool(page, "section");
          const ex = name === "ipad" ? 700 : 40;
          await draw(page, penLine([ex, 560], [ex + 140, 660], 16));
          await page.locator("#region-menu").waitFor();
          await eventually("two sections on the server", async () => (await regions(page, base, pg)).length === 2);
          await page.keyboard.press("Escape");
          await page.locator("#region-menu").waitFor({ state: "detached" });
          await chooseTool(page, "pen");
          await eventually("the empty section is gone", async () => (await regions(page, base, pg)).length === 1, 15_000);
          await page.focus("#ink");
          await page.keyboard.press("Control+z");
          await eventually("Undo made it again", async () => (await regions(page, base, pg)).length === 2, 15_000);
          await page.reload();
          await page.locator("#ink").waitFor();
          await eventually("opening the page cleared it", async () => (await regions(page, base, pg)).length === 1, 15_000);
          noErrors(watch, "empty " + tag);
        });

        await suite.step("objects (" + tag + "): Duplicate copies the section with its picture and its hidden ink as one step; Delete takes section, result and ink as one step; one undo each", async () => {
          await chooseTool(page, "select");
          const r = (await regions(page, base, pg))[0]!;
          const pad = 24;
          const sel = async (): Promise<void> => {
            const now = (await regions(page, base, pg))[0]!;
            await draw(page, penLoop(now.rect.x - pad, now.rect.y - pad, now.rect.w + 2 * pad, now.rect.h + 2 * pad));
            try {
              await eventually("one section selected", async () => (await page.textContent("#select-count")) === "1 section selected");
            } catch (e) {
              await page.screenshot({ path: join(shots, tag + "-objects-select-failed.png") });
              throw new Error((e as Error).message + "; the bar says " + JSON.stringify(await page.textContent("#select-count")) + "; plates " + (await page.locator("#overlay [data-plate]").count()) + "; " + (await page.getAttribute("#ink", "aria-label")));
            }
          };
          await sel();
          // One row, at every size: on a phone the count is a badge and the other actions are named icons.
          const bar = (await page.locator("#select-bar").boundingBox())!;
          assert(bar.height < 64 && bar.x >= 0 && bar.x + bar.width <= viewport.width, "the select bar is not one row on the screen: " + JSON.stringify(bar));
          const mids = await page.locator("#select-bar > :is(button, .sel-badge):visible").evaluateAll((list) => list.map((b) => { const r = b.getBoundingClientRect(); return Math.round(r.top + r.height / 2); }));
          assert(new Set(mids).size === 1, "the select bar's items are on more than one row: " + JSON.stringify(mids));
          for (const nm of ["Duplicate", "Agent", "Delete", "Done: clear the selection"]) assert(await page.getByRole("button", { name: nm, exact: true }).isVisible(), "no visible button named " + nm);
          for (const b of await page.locator("#select-bar > button:visible").all()) {
            const bb = (await b.boundingBox())!;
            assert(bb.width >= 44 && bb.height >= 44, "a select bar button is under 44 points: " + JSON.stringify(bb));
          }
          await page.screenshot({ path: join(shots, tag + "-objects-select-bar.png") });
          await page.click("#select-duplicate");
          await eventually("the copy on the server", async () => (await regions(page, base, pg)).length === 2, 15_000);
          const both = await regions(page, base, pg);
          const copy = both.find((x) => x.id !== r.id)!;
          assert(copy.state === "converted" && copy.result?.kind === "image", "the copy is not a converted picture: " + JSON.stringify(copy));
          // Clear of the original, never on it: below it by its own height and a gap, or to its right; and in view.
          const dx = copy.rect.x - r.rect.x;
          const dy = copy.rect.y - r.rect.y;
          const below = Math.abs(dx) < 0.5 && dy >= r.rect.h + 4 && dy <= r.rect.h + 60;
          const right = Math.abs(dy) < 0.5 && dx >= r.rect.w + 4 && dx <= r.rect.w + 60;
          assert(below || right, "the copy is not clear of the original, below or to the right: " + JSON.stringify([r.rect, copy.rect]));
          assert(copy.strokeIds.length === r.strokeIds.length && copy.strokeIds.every((s) => !r.strokeIds.includes(s)), "the copy's ink is not its own");
          // Duplicate done, the pen is back in hand (as before Select); the copy's picture is drawn.
          await eventually("the copy's picture drawn, the pen back", async () => (await page.locator('#overlay [data-plate="' + copy.id + '"]').count()) === 1 && (await page.locator("#select-bar").isHidden()) && ((await page.locator("#toolpill").isHidden()) || (await page.getAttribute('#toolpill [data-tool="pen"]', "aria-pressed")) === "true"));
          const plates = await Promise.all([r.id, copy.id].map(async (x) => (await page.locator('#overlay [data-plate="' + x + '"]').boundingBox())!));
          const [a, b] = plates as [NonNullable<(typeof plates)[0]>, NonNullable<(typeof plates)[0]>];
          assert(!(a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height), "the copy's picture lies on the original's: " + JSON.stringify(plates));
          await onScreen(page, '#overlay [data-plate="' + copy.id + '"]', "the copy");
          await page.screenshot({ path: join(shots, tag + "-objects-duplicated.png") });
          await page.focus("#ink");
          await page.keyboard.press("Control+z");
          await eventually("one undo takes the copy away", async () => (await regions(page, base, pg)).length === 1, 15_000);
          await eventually("the page shows one section again", async () => (await page.locator("#overlay [data-plate]").count()) === 1, 15_000);
          assert((await strokes(page, base, pg)).length === 3, "the copy's ink stayed after the undo");
          // Delete: the section, its result and its ink, one step.
          await chooseTool(page, "select");
          await sel();
          await page.click("#select-delete");
          await eventually("the section deleted on the server", async () => (await regions(page, base, pg)).length === 0, 15_000);
          assert((await strokes(page, base, pg)).length === 0, "the section's ink stayed");
          await eventually("nothing on the paper", async () => (await page.evaluate(paperMarks, { x: 0, y: 0, w: viewport.width, h: viewport.height })) === 0);
          await page.focus("#ink");
          await page.keyboard.press("Control+z");
          await eventually("one undo brings section, result and ink back", async () => {
            const back = await regions(page, base, pg);
            return back.length === 1 && back[0]!.result?.kind === "image" && (await strokes(page, base, pg)).length === 3;
          }, 15_000);
          await page.locator('#overlay [data-plate] svg.picture-ink').first().waitFor();
          noErrors(watch, "duplicate and delete " + tag);
        });
        await ctx.close();
      }
    }


    if (only === null || only === "open") {
      await suite.step("objects: opening a page of 300 converted sections loads only the ink that shows (payload and time to first ink, measured)", async () => {
        const pg = "held-300";
        const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true, deviceScaleFactor: 2 });
        const page = await ctx.newPage();
        try {
          const watch = watchPage(page);
          const n = 300;
          const per = 6;
          // A real stroke (linje's fixture, a written letter), copied into each section's box: the ink a section hides is real-sized.
          const real = JSON.parse(await readFile(join(import.meta.dir, "../../../packages/linje/src/fixtures/stroke-v1.json"), "utf8")) as StrokeJson & Record<string, unknown>;
          const rx = Math.min(...real.xy.filter((_, k) => k % 2 === 0));
          const ry = Math.min(...real.xy.filter((_, k) => k % 2 === 1));
          const at = (id: string, x: number, y: number): Record<string, unknown> => ({ ...real, id, xy: real.xy.map((v, k) => Math.round((k % 2 === 0 ? v - rx + x : v - ry + y) * 100) / 100) });
          const ops: unknown[] = [];
          // Forty loose strokes in view: the ink the page shows at once.
          for (let k = 0; k < 40; k++) ops.push({ op: "add", stroke: at("loose-" + k, 40 + (k % 10) * 40, 60 + Math.floor(k / 10) * 40) });
          for (let i = 0; i < n; i++) for (let k = 0; k < per; k++) ops.push({ op: "add", stroke: at("h" + i + "-" + k, (i % 20) * 260 + 10 + k * 30, 400 + Math.floor(i / 20) * 140 + 20) });
          for (let i = 0; i < ops.length; i += 200) assert((await page.request.post(base + "/api/ops", { data: { page: pg, ops: ops.slice(i, i + 200) } })).ok(), "POST /api/ops failed");
          for (let i = 0; i < n; i++) {
            const rid = "h" + i;
            const strokeIds = Array.from({ length: per }, (_, k) => "h" + i + "-" + k);
            await page.request.put(base + "/api/canvas/region", { data: { page: pg, region: { id: rid, rect: { x: (i % 20) * 260, y: 400 + Math.floor(i / 20) * 140, w: 220, h: 90 }, strokeIds } } });
            await page.request.post(base + "/api/canvas/region/" + rid + "/result", { data: { page: pg, result: { kind: "latex", latex: "y_{" + i + "} = " + i } } });
          }
          let bytes = 0;
          let strokeBytes = 0;
          page.on("response", (r) => {
            if (!r.url().includes("/api/")) return;
            void r.body().then((b) => {
              bytes += b.length;
              if (r.url().includes("/api/strokes")) strokeBytes += b.length;
            }, () => undefined);
          });
          // Opening a page only reads: not one write (a section saved back, a view kept) goes out for merely looking.
          const writes: string[] = [];
          const onWrite = (q: { method(): string; url(): string }): void => void (q.method() !== "GET" && writes.push(q.method() + " " + q.url()));
          page.on("request", onWrite);
          await page.goto(base + "/?page=" + pg + "&at=0,0,1");
          await eventually("the first ink on the paper", async () => page.evaluate(() => performance.getEntriesByName("lara-first-ink").length > 0), 20_000);
          await page.waitForLoadState("networkidle");
          const firstInk = await page.evaluate(() => performance.getEntriesByName("lara-first-ink")[0]!.startTime);
          const label = (await page.getAttribute("#ink", "aria-label")) ?? "";
          const line = "page open, 300 converted sections of " + per + " strokes and 40 loose: " + (bytes / 1024).toFixed(0) + " KB from /api/ (" + (strokeBytes / 1024).toFixed(0) + " KB of strokes), first ink at " + firstInk.toFixed(0) + " ms; " + label;
          console.log("measured " + line);
          assert(label === "Canvas, 40 strokes, 300 sections", "the page loaded more than the ink that shows: " + label);
          assert(await settle(page), "the page did not settle after opening");
          page.off("request", onWrite);
          assert(writes.length === 0, "opening the page wrote: " + writes.join(" "));
          assert(strokeBytes < 400 * 1024, "the page's strokes took " + strokeBytes + " bytes: the hidden ink came with it");
          await page.screenshot({ path: join(shots, "objects-held-300-open.png") });
          // Show my ink: that section's ink is fetched then, and only it; hidden again, it leaves the page.
          const asked: string[] = [];
          page.on("request", (q) => void (q.url().includes("/api/strokes/section") && asked.push(q.url())));
          const plate = (await page.locator('#overlay [data-plate="h0"]').boundingBox())!;
          await page.evaluate(fingerTap, { x: plate.x + plate.width / 2, y: plate.y + plate.height / 2, id: pointer++ });
          await eventually("its handle shows", async () => (await page.locator('#overlay .handle[aria-controls="card-h0"]').evaluate((h) => getComputedStyle(h).opacity)) === "1");
          await page.locator('#overlay .handle[aria-controls="card-h0"]').click();
          await page.locator("#card-h0").waitFor({ state: "visible" });
          // The card is on the screen: pressing it never scrolls the overlay, which would pan the page away (the bug: the
          // card was pushed down past every section below, far off the screen, and the press panned to sections 200+).
          await onScreen(page, "#card-h0", "the open card");
          const view0 = await viewOf(page);
          await page.click('#frame-switch[data-region="h0"] [data-act="show-ink"]');
          await eventually("its 6 strokes fetched and drawn", async () => ((await page.getAttribute("#ink", "aria-label")) ?? "").startsWith("Canvas, 46 strokes"), 15_000);
          assert((await viewOf(page)) === view0, "Show my ink moved the view: " + view0 + " to " + (await viewOf(page)));
          assert(asked.length === 1 && asked[0]!.includes("region=h0"), "the ink was asked for " + asked.length + " times: " + asked.join(" "));
          await page.screenshot({ path: join(shots, "objects-held-300-show-ink.png") });
          await page.click('#frame-switch[data-region="h0"] [data-act="show-ink"]');
          await eventually("hidden again, it leaves the page", async () => ((await page.getAttribute("#ink", "aria-label")) ?? "").startsWith("Canvas, 40 strokes"), 15_000);
          assert((await viewOf(page)) === view0, "hiding the ink again moved the view");
          await page.keyboard.press("Escape");
          await page.locator("#card-h0").waitFor({ state: "hidden" });
          // The toggle's last PUT is on the server before the page is left (else leaving cancels it).
          await eventually("the result shown again, on the server", async () => (await regions(page, base, pg)).find((x) => x.id === "h0")?.show === "result", 15_000);

          // In the thick of the page (a section with sections all round it): no card button and no select action moves the view.
          await page.goto(base + "/?page=" + pg + "&at=1410,1145,1");
          await page.locator('#overlay [data-plate="h105"]').waitFor();
          await page.waitForLoadState("networkidle");
          const v = await viewOf(page);
          const [vx, vy] = v.split(",").map(Number) as [number, number];
          const sec = { x: 1300 - vx, y: 1100 - vy, w: 220, h: 90 };
          const pickH105 = async (): Promise<void> => {
            await page.evaluate(fingerTap, { x: sec.x + sec.w / 2, y: sec.y + sec.h / 2, id: pointer++ });
            await eventually("its handle shows", async () => (await page.locator('#overlay .handle[aria-controls="card-h105"]').evaluate((h) => getComputedStyle(h).opacity)) === "1");
            await page.locator('#overlay .handle[aria-controls="card-h105"]').click();
            await page.locator("#card-h105").waitFor({ state: "visible" });
            await onScreen(page, "#card-h105", "the open card in the thick of the page");
          };
          const still = async (what: string): Promise<void> => assert((await viewOf(page)) === v, what + " moved the view: " + v + " to " + (await viewOf(page)));
          await pickH105();
          await page.screenshot({ path: join(shots, "objects-held-300-card-mid.png") });
          await page.click('#frame-switch[data-region="h105"] [data-act="show-ink"]');
          await eventually("its 6 strokes drawn", async () => ((await page.getAttribute("#ink", "aria-label")) ?? "").startsWith("Canvas, 46 strokes"), 15_000);
          await still("Show my ink");
          await page.screenshot({ path: join(shots, "objects-held-300-show-ink-mid.png") });
          await page.click('#frame-switch[data-region="h105"] [data-act="show-ink"]');
          await eventually("hidden again", async () => ((await page.getAttribute("#ink", "aria-label")) ?? "").startsWith("Canvas, 40 strokes"), 15_000);
          await still("Hiding my ink");
          // Convert again: a row of the card's list; the convert sheet opens beside the section.
          await page.click('#card-h105 [data-act="convert-again"]');
          await page.locator("#region-menu").waitFor({ state: "visible" });
          await onScreen(page, "#region-menu", "the convert sheet");
          await still("Convert again");
          await page.keyboard.press("Escape");
          await page.locator("#region-menu").waitFor({ state: "detached" });
          await still("Closing the convert sheet");
          // Duplicate, then Delete and its Undo, from the select bar.
          await chooseTool(page, "select");
          const lasso = async (why: string): Promise<void> => {
            await draw(page, penLoop(sec.x - 14, sec.y - 14, sec.w + 28, sec.h + 28));
            try {
              await eventually("one section selected (" + why + ")", async () => (await page.textContent("#select-count")) === "1 section selected");
            } catch (e) {
              await page.screenshot({ path: join(shots, "objects-held-300-select-failed.png") });
              const box = { x: sec.x - 14, y: sec.y - 14, w: sec.w + 28, h: sec.h + 28 };
              const shown = await page.locator("#overlay [data-plate]").evaluateAll((list, b) => list.flatMap((p) => { const r = p.getBoundingClientRect(); return r.right > b.x && r.left < b.x + b.w && r.bottom > b.y && r.top < b.y + b.h ? [(p as HTMLElement).dataset.plate + "@" + [r.left, r.top, r.width, r.height].map(Math.round).join(",")] : []; }), box);
              const near = (await regions(page, base, pg)).filter((x) => x.rect.x + x.rect.w > 1286 && x.rect.x < 1534 && x.rect.y + x.rect.h > 1086 && x.rect.y < 1204).map((x) => x.id + "@" + [x.rect.x, x.rect.y, x.rect.w, x.rect.h].join(","));
              console.log("select failed: plates in the lasso " + JSON.stringify(shown) + "; server regions there " + JSON.stringify(near) + "; view " + (await viewOf(page)) + " (was " + v + ")");
              throw new Error((e as Error).message + "; the bar says " + JSON.stringify(await page.textContent("#select-count")) + ", hidden " + (await page.locator("#select-bar").isHidden()) + "; tool " + (await page.getAttribute("#ink", "aria-label")));
            }
          };
          await lasso("to duplicate");
          await still("Selecting");
          await page.click("#select-duplicate");
          await eventually("the copy on the server", async () => (await regions(page, base, pg)).length === n + 1, 15_000);
        const copyId = (await regions(page, base, pg)).find((x) => !/^h\d+$/.test(x.id))!.id;
          // Duplicate done, the pen is back in hand (as before Select), the bar gone.
          await eventually("the pen back after Duplicate", async () => (await page.locator("#select-bar").isHidden()) && (await page.getAttribute('#toolpill [data-tool="pen"]', "aria-pressed")) === "true");
          await still("Duplicate");
          await page.focus("#ink");
          await page.keyboard.press("Control+z");
          await eventually("one undo takes the copy away", async () => (await regions(page, base, pg)).length === n, 15_000);
          await still("Undo of the duplicate");
          await chooseTool(page, "select");
          await lasso("to delete");
          await page.click("#select-delete");
          await eventually("the section deleted on the server", async () => !(await regions(page, base, pg)).some((x) => x.id === "h105"), 15_000);
          await still("Delete");
          await page.focus("#ink");
          await page.keyboard.press("Control+z");
          // The undo makes the section again in its place (under a new id, as the agent engine's undo of a remove does).
          await eventually("one undo brings it back", async () => {
            const back = await regions(page, base, pg);
            return back.length === n && back.some((x) => x.state === "converted" && Math.abs(x.rect.x - 1300) < 0.5 && Math.abs(x.rect.y - 1100) < 0.5);
          }, 15_000);
          await eventually("its result on the paper again", async () => (await page.locator("#overlay [data-plate]").evaluateAll((list) => list.some((p) => (p.textContent ?? "").includes("105")))));
          await still("Undo of the delete");
          await page.screenshot({ path: join(shots, "objects-held-300-after-undo.png") });
          noErrors(watch, "held 300");
        } finally {
          // A step that fails leaves no page open to write into the steps after it.
          await ctx.close();
        }
      });
    }

    if (only === null || only === "open" || only === "storage") {
      for (const [name, viewport] of SIZES) {
        for (const scheme of ["light", "dark"] as const) {
          await suite.step("storage (" + name + " " + scheme + "): Settings says the kept ink against Keep at most, when the next goes, and what each thing takes; the two choices are kept for every device", async () => {
            const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2, colorScheme: scheme });
            const page = await ctx.newPage();
            const watch = watchPage(page);
            await page.goto(base + "/settings.html");
            await page.locator("#storage-kept").waitFor({ state: "visible" });
            const kept = (await page.textContent("#storage-kept-size")) ?? "";
            assert(/^[\d.]+ (KB|MB)$/.test(kept), "the kept ink reads " + JSON.stringify(kept));
            const line = (await page.textContent("#storage-kept-line")) ?? "";
            // Erased ink (undone or rubbed out) is kept by the same choices and said in the same line.
            assert(/^(The original ink of \d+ converted sections?( and \d+ erased strokes?)?, kept out of sight\.( .+)?|\d+ erased strokes?, kept out of sight\.( .+)?|No original ink is kept now: .+)$/.test(line), "the kept line reads " + JSON.stringify(line));
            const rows = await page.locator("#storage-rows dt").allTextContents();
            assert(JSON.stringify(rows) === JSON.stringify(["Notes", "Pictures", "Previews", "Explainers"]), "the rows are " + rows.join(", "));
            assert((await page.textContent("#ink-cap-value")) === "200 MB" && (await page.textContent("#ink-cap-words")) === "About 140 pages of writing.", "the cap reads " + (await page.textContent("#ink-cap-value")) + " / " + (await page.textContent("#ink-cap-words")));
            for (const id of ["#ink-cap", "#ink-original"]) {
              const b = (await page.locator(id).boundingBox())!;
              assert(b.height >= 44, id + " is lower than 44 points: " + b.height);
            }
            await page.locator("#storage-sect").scrollIntoViewIfNeeded();
            await page.screenshot({ path: join(shots, name + "-" + scheme + "-storage.png") });
            if (name === "ipad" && scheme === "light") {
              const settingsNow = async (): Promise<{ cap?: unknown; original?: unknown }> => ((await (await page.request.get(base + "/api/settings")).json()) as { ink: { cap?: unknown; original?: unknown } }).ink;
              // The keyboard moves the slider stop by stop; the words follow; let go, it is kept.
              await page.focus("#ink-cap");
              await page.keyboard.press("End");
              await eventually("No limit kept", async () => (await settingsNow()).cap === "none");
              assert((await page.getAttribute("#ink-cap", "aria-valuetext")) === "No limit, all of it, as long as your Mac has room", "the slider's words: " + (await page.getAttribute("#ink-cap", "aria-valuetext")));
              await page.keyboard.press("Home");
              await eventually("50 MB kept", async () => (await settingsNow()).cap === 50);
              await page.keyboard.press("ArrowRight");
              await page.keyboard.press("ArrowRight");
              await eventually("200 MB kept again", async () => (await settingsNow()).cap === 200);
              await page.selectOption("#ink-original", "1y");
              await eventually("a year kept", async () => (await settingsNow()).original === "1y");
              assert((await page.textContent("#storage-said")) === "Saved.", "said " + (await page.textContent("#storage-said")));
              await page.selectOption("#ink-original", "30d");
              await eventually("30 days again", async () => (await settingsNow()).original === "30d");
              // A choice that keeps less asks once, with what it removes now (the Mac's preview, given here); Keep it changes nothing.
              const preview = (url: URL): boolean => url.pathname === "/api/storage" && url.search !== "";
              await page.route(preview, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ v: 1, keptInk: {}, preview: { sections: 12, bytes: 30_000_000 } }) }));
              await page.selectOption("#ink-original", "7d");
              await page.locator("#ink-confirm").waitFor({ state: "visible" });
              const words = (await page.textContent("#ink-confirm-words")) ?? "";
              assert(words.startsWith("This removes the kept original ink of 12 sections (30 MB) for good."), "the question reads " + JSON.stringify(words));
              assert((await page.evaluate(() => document.activeElement?.id)) === "ink-confirm-no", "Keep it is not where the focus is");
              await page.keyboard.press("Escape");
              await page.locator("#ink-confirm").waitFor({ state: "hidden" });
              await page.locator("#storage-said", { hasText: "Nothing changed." }).waitFor();
              assert((await settingsNow()).original === "30d" && (await page.inputValue("#ink-original")) === "30d", "Keep it changed the choice");
              await page.selectOption("#ink-original", "7d");
              await page.locator("#ink-confirm").waitFor({ state: "visible" });
              await page.click("#ink-confirm-yes");
              await eventually("7 days kept once asked", async () => (await settingsNow()).original === "7d");
              // "Do not keep it": the one place to drop ink once converted; asked first like every choice that keeps less.
              await page.selectOption("#ink-original", "0d");
              await page.locator("#ink-confirm").waitFor({ state: "visible" });
              await page.click("#ink-confirm-no");
              await page.locator("#storage-said", { hasText: "Nothing changed." }).waitFor();
              assert((await settingsNow()).original === "7d", "Keep it changed the choice");
              await page.selectOption("#ink-original", "0d");
              await page.locator("#ink-confirm").waitFor({ state: "visible" });
              await page.click("#ink-confirm-yes");
              await eventually("Do not keep it kept once asked", async () => (await settingsNow()).original === "0d");
              await page.locator("#storage-said", { hasText: "Saved. Converted ink goes a day from now." }).waitFor();
              await page.unroute(preview);
              await page.selectOption("#ink-original", "30d");
              await eventually("30 days once more", async () => (await settingsNow()).original === "30d");
            }
            noErrors(watch, "storage " + name + " " + scheme);
            await ctx.close();
          });
        }
      }
    }

    if (only === null || only === "pan") {
      await suite.step("objects: a page of 300 converted sections pans with only the results near the view in the page", async () => {
        const pg = "three-hundred";
        const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true, deviceScaleFactor: 2 });
        const page = await ctx.newPage();
        const watch = watchPage(page);
        const n = 300;
        for (let i = 0; i < n; i++) {
          const rid = "s" + i;
          const x = (i % 20) * 260;
          const y = Math.floor(i / 20) * 140;
          await page.request.put(base + "/api/canvas/region", { data: { page: pg, region: { id: rid, rect: { x, y, w: 200, h: 80 }, strokeIds: ["ink-" + i] } } });
          await page.request.post(base + "/api/canvas/region/" + rid + "/result", { data: { page: pg, result: { kind: "latex", latex: "x_{" + i + "}^2 + \\frac{" + i + "}{2} = " + (i * i) } } });
        }
        await page.goto(base + "/?page=" + pg + "&at=0,0,1");
        await page.locator('#overlay [data-plate="s0"]').waitFor();
        // From the start of the page's load to the first result on the paper, and the page's work until it settles.
        const open = await page.evaluate(() => performance.now());
        await page.waitForLoadState("networkidle");
        const attached = await page.locator("#overlay [data-plate]").count();
        // A pan of 4000 units to the right and 1500 down in 120 frames, by the wheel, as a trackpad gives it.
        const timing = await page.evaluate(async () => {
          const ink = document.querySelector("#ink")!;
          const o = ink.getBoundingClientRect();
          const frames: number[] = [];
          let last = performance.now();
          performance.mark("pan-start");
          for (let i = 0; i < 120; i++) {
            ink.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaX: 34, deltaY: 12, clientX: o.left + 500, clientY: o.top + 400 }));
            await new Promise((r) => requestAnimationFrame(r));
            const now = performance.now();
            frames.push(now - last);
            last = now;
          }
          performance.mark("pan-end");
          performance.measure("pan", "pan-start", "pan-end");
          const sorted = [...frames].sort((a, b) => a - b);
          const q = (p: number): number => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;
          return { p50: q(0.5), p95: q(0.95), max: sorted[sorted.length - 1]!, total: performance.getEntriesByName("pan")[0]!.duration, plates: document.querySelectorAll("#overlay [data-plate]").length };
        });
        const line = "300 sections: first result " + open.toFixed(0) + " ms after load began; " + attached + " results in the page at open, " + timing.plates + " after the pan; frame p50 " + timing.p50.toFixed(1) + " ms, p95 " + timing.p95.toFixed(1) + " ms, max " + timing.max.toFixed(1) + " ms, pan " + timing.total.toFixed(0) + " ms";
        console.log("measured " + line);
        assert(attached < n / 2, "results far from the view are in the page: " + attached + " of " + n);
        assert(timing.plates < n / 2, "results far from the view stayed in the page after the pan: " + timing.plates);
        assert(timing.p95 < 34, "the pan misses its frames: " + line);
        // Results made as the view came near are only their content: no card opened with them.
        await eventually("every result near the view is made", async () => page.evaluate(() => document.querySelectorAll("#overlay [data-plate]").length >= 20));
        assert((await page.locator("#overlay .result:not([hidden])").count()) === 0, "a card shows that no dot opened");
        await page.screenshot({ path: join(shots, "objects-300-after-pan.png") });
        noErrors(watch, "300 sections");
        await ctx.close();
      });
    }
  } finally {
    await server.stop();
  }
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const i = argv.indexOf("--shots");
  const shots = i >= 0 ? argv[i + 1]! : await mkdtemp(join(testTmpBase(), "lara-objects-shots-"));
  await mkdir(shots, { recursive: true });
  const o = argv.indexOf("--only");
  const only = o >= 0 ? (argv[o + 1] ?? null) : null;
  const browser = await webkit.launch({ headless: true });
  const suite = new Suite();
  try {
    await sectionObjectSteps(suite, browser, shots, only);
  } finally {
    await browser.close();
  }
  console.log("screenshots: " + shots);
  console.log(suite.outcomes.length - suite.failed.length + " passed, " + suite.failed.length + " failed");
  process.exit(suite.failed.length === 0 ? 0 : 1);
}
