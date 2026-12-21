/**
 * The notebook's tools as the owner met them on his iPad, each on its own lara-server in this
 * process (no network, no model):
 * - paper: lines, grid and dots show on all six papers, in a calm contrast (1.25:1 to 2:1 against
 *   the paper, measured from the paper layer's own pixels), and move with the page.
 * - delete: the last page of a project is deleted at once (page.remove); one fresh empty page takes its
 *   place, and Undo (page.restore) brings the page back.
 * - rhythm: the ≡ panel and its rows (More, Paper, Pen, Projects) and the Agent sheet keep one
 *   spacing: rows 44 to 48 px, gaps from one small set, equal left edges.
 * - pill: the tools on the page by default on a tablet: Pen (named and drawn by its tip), Eraser (named by its way),
 *   Select, Text, Undo, Redo; a second tap on Pen or Eraser opens its size, dragged in points; the selection's bar
 *   (Convert…, Type here, Guides, Agent, Delete, ✕; the first time, Convert… opens the sheet), and an empty box's
 *   (Type here, Guides).
 * - erase: the precise eraser cuts a stroke in two; its size is kept for every device.
 * Screenshots at 1180x820 and 390x844, light and dark.
 *
 * Run alone: bun src/notebook-tools.ts [--shots <folder>] [--only paper|delete|rhythm|pill|erase]
 */
import { mkdir, mkdtemp } from "node:fs/promises";
import { testTmpBase } from "./test-tmp.ts";
import { join } from "node:path";
import { type Browser, type Page, webkit } from "playwright";
import { assert, eventually, noErrors, Suite, watchPage } from "./harness.ts";
import { closeMenu, openMenu, openPenRow } from "./notebook.ts";
import { feelServer } from "./notebook-feel.ts";

const SIZES = [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const;
const SCHEMES = ["light", "dark"] as const;

async function open(browser: Browser, viewport: { width: number; height: number }, scheme: "light" | "dark") {
  const ctx = await browser.newContext({ viewport, colorScheme: scheme, deviceScaleFactor: 2, hasTouch: true });
  const page = await ctx.newPage();
  return { ctx, page, watch: watchPage(page) };
}

async function fresh(page: Page, base: string, pageId: string): Promise<void> {
  await page.goto(base + "/?page=" + pageId);
  await page.waitForLoadState("networkidle");
  await page.locator("#ink").waitFor();
}

// ---- paper ------------------------------------------------------------------------------------------

/**
 * Runs in the page: the paper layer's pixels over the paper's colour, each as its contrast with the
 * paper (WCAG). Returns how many pixels differ from the paper, and the largest contrast among them.
 */
function rulingContrast(): { marks: number; max: number; paper: string } {
  const main = document.querySelector<HTMLElement>("#main")!;
  const bg = getComputedStyle(main).backgroundColor;
  const m = /rgba?\(([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)/.exec(bg)!;
  const p = [Number(m[1]), Number(m[2]), Number(m[3])];
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const lum = (c: number[]) => 0.2126 * lin(c[0]!) + 0.7152 * lin(c[1]!) + 0.0722 * lin(c[2]!);
  const lp = lum(p);
  const canvas = document.querySelector<HTMLCanvasElement>("#ink-paper")!;
  const d = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
  let marks = 0;
  let max = 1;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3]! / 255;
    if (a === 0) continue;
    const c = [0, 1, 2].map((k) => d[i + k]! * a + p[k]! * (1 - a));
    const l = lum(c);
    const ratio = (Math.max(l, lp) + 0.05) / (Math.min(l, lp) + 0.05);
    if (ratio > 1.02) marks++;
    if (ratio > max) max = ratio;
  }
  return { marks, max, paper: bg };
}

const PAPER_COLOURS = ["auto", "white", "cream", "grey", "dark", "black"] as const;
const PAPER_STYLES = ["lines", "grid", "dots"] as const;

export async function paperSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const s = await feelServer();
  try {
    for (const scheme of SCHEMES) {
      await suite.step("paper (iPad, " + scheme + "): lines, grid and dots show on all six papers at 1.25:1 to 2:1, and move with the page", async () => {
        const { ctx, page, watch } = await open(browser, SIZES[0][1], scheme);
        await fresh(page, s.base, "paper-" + scheme);
        const bad: string[] = [];
        for (const colour of PAPER_COLOURS) {
          for (const style of PAPER_STYLES) {
            await openMenu(page);
            if (!(await page.locator("#paper").evaluate((d: HTMLDetailsElement) => d.open))) await page.click("#paper > summary");
            await page.click('[data-paper-colour="' + colour + '"]');
            await page.click('#paper [data-paper="' + style + '"]');
            await closeMenu(page);
            let seen = { marks: 0, max: 1, paper: "" };
            await eventually(colour + " " + style + " drawn", async () => {
              seen = await page.evaluate(rulingContrast);
              return seen.marks > 200;
            }, 3000).catch(() => undefined);
            const words = colour + " " + style + " on " + seen.paper + ": " + seen.marks + " marks, " + seen.max.toFixed(2) + ":1";
            if (seen.marks <= 200 || seen.max < 1.25 || seen.max > 2) bad.push(words);
            if (style === "grid" && (colour === "dark" || colour === "cream")) await page.screenshot({ path: join(shots, "ipad-" + scheme + "-paper-" + colour + "-" + style + ".png") });
          }
        }
        assert(bad.length === 0, "the ruling does not read calmly:\n" + bad.join("\n"));
        // It is drawn in page units: a pan by keys moves it, and it is drawn again where the page now is.
        await page.focus("#ink");
        const before = await page.evaluate(rulingContrast);
        await page.keyboard.press("ArrowDown");
        await page.keyboard.press("ArrowRight");
        await eventually("the ruling drawn again after a pan", async () => (await page.evaluate(rulingContrast)).marks > 200);
        assert(before.marks > 200, "no ruling before the pan");
        noErrors(watch, "paper " + scheme);
        await ctx.close();
      });
    }
  } finally {
    await s.stop();
  }
}

// ---- the menu's rhythm --------------------------------------------------------------------------------

/** The gaps a stack may have between two of its parts: none (rows ruled apart), a row's, an inner group's, a group's. */
export const ALLOWED_GAPS = [0, 4, 8, 16] as const;

/**
 * Runs in the page: every stack matched by `stacks` is read as a column of parts (its visible
 * children in the flow, side by side ones taken as one line); the gap between each two lines must be
 * one of `allowed`, every part's left edge the same; each part matched by `rows` is 44 to 48 px
 * tall. Returns what breaks the rhythm, in words.
 */
function rhythmOf(args: { stacks: string; rows: string; allowed: readonly number[] }): string[] {
  const out: string[] = [];
  const name = (e: Element): string => e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + (typeof e.className === "string" && e.className ? "." + e.className.trim().split(/\s+/).join(".") : "") + (e.textContent ? " '" + e.textContent.trim().replace(/\s+/g, " ").slice(0, 24) + "'" : "");
  const shown = (e: Element): boolean => {
    const cs = getComputedStyle(e);
    const r = e.getBoundingClientRect();
    return cs.display !== "none" && cs.visibility !== "hidden" && cs.position !== "absolute" && cs.position !== "fixed" && r.height > 0 && r.width > 0 && !e.classList.contains("sr");
  };
  for (const stack of document.querySelectorAll(args.stacks)) {
    const sr = stack.getBoundingClientRect();
    if (getComputedStyle(stack).display === "none" || sr.height === 0 || sr.width === 0) continue;
    const kids = [...stack.children].filter(shown).map((e) => ({ e, r: e.getBoundingClientRect() }));
    // Lines: parts whose heights overlap sit side by side.
    const lines: { top: number; bottom: number; first: Element }[] = [];
    for (const k of kids.sort((a, b) => a.r.top - b.r.top)) {
      const last = lines.at(-1);
      if (last && k.r.top < last.bottom - 1) last.bottom = Math.max(last.bottom, k.r.bottom);
      else lines.push({ top: k.r.top, bottom: k.r.bottom, first: k.e });
    }
    for (let i = 1; i < lines.length; i++) {
      const gap = Math.round(lines[i]!.top - lines[i - 1]!.bottom);
      if (!args.allowed.some((g) => Math.abs(g - gap) <= 1)) out.push(name(stack) + ": " + gap + " px between " + name(lines[i - 1]!.first) + " and " + name(lines[i]!.first));
    }
    const lefts = lines.map((l) => ({ l, left: l.first.getBoundingClientRect().left }));
    const left0 = lefts[0]?.left ?? 0;
    for (const { l, left } of lefts) if (Math.abs(left - left0) > 1) out.push(name(stack) + ": " + name(l.first) + " starts " + Math.round(left - left0) + " px off the others");
  }
  for (const row of args.rows === "" ? [] : document.querySelectorAll(args.rows)) {
    if (!shown(row)) continue;
    const h = row.getBoundingClientRect().height;
    if (h < 43.5 || h > 48.5) out.push("row " + name(row) + " is " + Math.round(h) + " px tall");
  }
  return out;
}

/** The notebook menu's stacks and rows, by surface. */
export const RHYTHM = {
  menu: {
    stacks: "#shell-menu, #shell-menu .menu-tools-box, #shell-menu .page-head, #shell-menu .nb-rows.first",
    rows: "#shell-menu .nb-rows.first > li > .btn, #shell-menu .nb-rows.first > li > .btns > .btn, #shell-menu .nb-rows.first > li > details > summary, #page-rename",
  },
  more: { stacks: "#nb-more > .body, #nb-more .nb-rows, #nb-more .nb-rows > li > details > .body", rows: "#nb-more > summary, #nb-more .nb-rows > li > details > summary, #nb-more .nb-rows > li > .set" },
  paper: { stacks: "#paper > .body", rows: "#paper > summary, #paper .btn, #paper .paper-colour" },
  pen: { stacks: "#nb-pen", rows: "#pen-more > summary" },
  // The Library (the note's project chip leads there): its side, a note's options menu, and Recently deleted.
  library: { stacks: "#lib-projects, .lib-go", rows: "#lib-side .lib-proj, #lib-side .lib-archived > summary, .lib-go a" },
  libmenu: { stacks: "#lib-menu", rows: "#lib-menu .lib-item" },
  deleted: { stacks: "#lib-bin, #lib-deleted-list", rows: "" },
  // The walk's tool cluster and its pen's panel (training).
  walk: { stacks: ".walk-tools, .walk-panel:not([hidden]), .walk-panel:not([hidden]) .pop-col", rows: ".walk-panel:not([hidden]) .tip" },
  agent: { stacks: "aside.note-tutor:not([hidden])", rows: "aside.note-tutor:not([hidden]) .nt-head .btn" },
} as const;

async function rhythm(page: Page, part: keyof typeof RHYTHM): Promise<string[]> {
  return page.evaluate(rhythmOf, { ...RHYTHM[part], allowed: [...ALLOWED_GAPS] });
}

async function openDetails(page: Page, id: string): Promise<void> {
  if (!(await page.locator("#" + id).evaluate((d: HTMLDetailsElement) => d.open))) await page.click("#" + id + " > summary");
}

export async function rhythmSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const s = await feelServer();
  try {
    for (const [name, viewport] of SIZES) {
      for (const scheme of SCHEMES) {
        await suite.step("rhythm " + name + " " + scheme + ": the menu, More, Paper, Pen, the Agent sheet, the Library, its menus, Recently deleted and the walk's tools keep one spacing", async () => {
          const { ctx, page, watch } = await open(browser, viewport, scheme);
          await fresh(page, s.base, "rhythm-" + name + "-" + scheme);
          const bad: string[] = [];
          const shot = (what: string) => page.screenshot({ path: join(shots, name + "-" + scheme + "-rhythm-" + what + ".png") });
          await openMenu(page);
          // The panel slides in; it is read once it rests.
          await page.waitForFunction(() => document.querySelector("#shell-menu")!.getAnimations().every((a) => a.playState !== "running"));
          bad.push(...(await rhythm(page, "menu")));
          await shot("menu");
          await openDetails(page, "paper");
          await page.locator("#paper > .body").scrollIntoViewIfNeeded();
          bad.push(...(await rhythm(page, "paper")));
          await shot("paper");
          await page.click("#paper > summary");
          await openDetails(page, "nb-more");
          await page.locator("#nb-more > .body").scrollIntoViewIfNeeded();
          bad.push(...(await rhythm(page, "more")));
          await shot("more");
          // With the tools on the page, More › Pen is reached from the pill's Pen panel (All pen settings).
          if (await page.locator("#pen-more").isVisible()) await openDetails(page, "pen-more");
          else {
            await closeMenu(page);
            await openPenRow(page);
          }
          await page.locator("#nb-pen").scrollIntoViewIfNeeded();
          bad.push(...(await rhythm(page, "pen")));
          await shot("pen");
          await page.click("#pen-more > summary");
          await page.click("#nb-more > summary");
          await page.locator("#shell-menu").evaluate((m) => m.scrollTo(0, 0));
          await page.click("#agent-open");
          // With nothing selected the Agent opens to explain (the tutor's sheet); with a selection, to do.
          await page.locator("aside.note-tutor:not([hidden])").first().waitFor();
          bad.push(...(await rhythm(page, "agent")));
          await shot("agent");
          // The Library: its side, a note's options, and Recently deleted (one page made and deleted, so it has a row).
          const made = await page.request.post(s.base + "/api/pages", { data: { title: "Gone " + name + " " + scheme }, headers: { Origin: s.base } });
          const goneId = ((await made.json()) as { page: { id: string } }).page.id;
          assert((await page.request.post(s.base + "/api/pages/" + encodeURIComponent(goneId) + "/remove", { data: {}, headers: { Origin: s.base } })).ok(), "the page was not deleted");
          // And one kept note, so the Library has a tile to measure (a fresh Library shows none).
          assert((await page.request.post(s.base + "/api/pages", { data: { title: "Kept " + name + " " + scheme }, headers: { Origin: s.base } })).ok(), "the note was not made");
          await page.goto(s.base + "/");
          await page.locator("#lib-projects .lib-proj").first().waitFor({ state: "attached" });
          await page.locator("#lib-notes .lib-tile").first().waitFor({ state: "attached" });
          if (await page.locator("#lib-side").isVisible()) {
            bad.push(...(await rhythm(page, "library")));
            await shot("library");
          }
          await page.locator("#lib-deleted").waitFor();
          {
            await page.click("#lib-deleted");
            await page.locator("#lib-bin").waitFor();
            bad.push(...(await rhythm(page, "deleted")));
            await shot("deleted");
            if (await page.locator("#lib-back").isVisible()) await page.click("#lib-back");
          }
          // To the notes (on a phone the Library opens on its projects).
          if (!(await page.locator("#lib-notes .lib-tile").first().isVisible())) await page.locator("#lib-projects .lib-proj").first().click();
          await page.locator("#lib-notes .lib-tile").first().waitFor();
          await page.locator('#lib-notes .lib-tile [data-act="note-options"]').first().click();
          await page.locator("#lib-menu:not([hidden])").waitFor();
          bad.push(...(await rhythm(page, "libmenu")));
          await shot("library-menu");
          await page.keyboard.press("Escape");
          await page.locator("#lib-menu").waitFor({ state: "hidden" });
          // The walk's tools and its pen's panel.
          await page.goto(s.base + "/hand.html#walk");
          await page.locator("#walk:not([hidden]) .walk-tools").waitFor();
          await page.click(".walk-pen");
          await page.locator("#walk-pen-panel:not([hidden])").waitFor();
          bad.push(...(await rhythm(page, "walk")));
          await shot("walk-tools");
          assert(bad.length === 0, "the spacing is off:\n" + bad.join("\n"));
          noErrors(watch, "rhythm " + name + " " + scheme);
          await ctx.close();
        });
      }
    }
  } finally {
    await s.stop();
  }
}

// ---- pointers on the stage -------------------------------------------------------------------------

interface Touch {
  readonly id: number;
  readonly type: "pen" | "touch";
  readonly points: readonly { readonly x: number; readonly y: number; readonly p?: number }[];
}

/** Runs in the page: pointers on what lies under their first point (from #main's top left); `lift: false` keeps them down. */
async function onStage(args: { readonly touches: readonly Touch[]; readonly lift?: boolean }): Promise<void> {
  const stage = document.querySelector("#main")!.getBoundingClientRect();
  const targets = new Map(args.touches.map((t) => [t, document.elementFromPoint(stage.left + t.points[0]!.x, stage.top + t.points[0]!.y) ?? document.querySelector("#ink")!]));
  const fire = (type: string, t: Touch, i: number, buttons: number) => {
    const q = t.points[Math.min(i, t.points.length - 1)]!;
    targets.get(t)!.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: t.id, pointerType: t.type, isPrimary: true, button: type === "pointermove" ? -1 : 0, buttons, pressure: buttons === 0 ? 0 : (q.p ?? 0.5), width: 1, height: 1, clientX: stage.left + q.x, clientY: stage.top + q.y }));
  };
  for (const t of args.touches) fire("pointerdown", t, 0, 1);
  const n = Math.max(...args.touches.map((t) => t.points.length));
  for (let i = 1; i < n; i++) for (const t of args.touches) fire("pointermove", t, i, 1);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(undefined))));
  if (args.lift !== false) for (const t of args.touches) fire("pointerup", t, n - 1, 0);
}

/** Runs in the page: the pen of a stroke left down lifts. */
function liftAt(args: { id: number; x: number; y: number }): void {
  const stage = document.querySelector("#main")!.getBoundingClientRect();
  document.querySelector("#ink")!.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, composed: true, pointerId: args.id, pointerType: "pen", isPrimary: true, button: 0, buttons: 0, pressure: 0, clientX: stage.left + args.x, clientY: stage.top + args.y }));
}

let nextId = 7000;
const along = (from: readonly [number, number], to: readonly [number, number], n = 16) => Array.from({ length: n + 1 }, (_, i) => ({ x: from[0] + ((to[0] - from[0]) * i) / n, y: from[1] + ((to[1] - from[1]) * i) / n, p: 0.5 }));
const pen = (page: Page, from: readonly [number, number], to: readonly [number, number], lift = true) => page.evaluate(onStage, { touches: [{ id: nextId++, type: "pen" as const, points: along(from, to) }], lift });
/** A loop around a box, as a lasso is drawn. */
const loop = (page: Page, x: number, y: number, w: number, h: number) =>
  page.evaluate(onStage, { touches: [{ id: nextId++, type: "pen" as const, points: [...along([x, y], [x + w, y], 8), ...along([x + w, y], [x + w, y + h], 8), ...along([x + w, y + h], [x, y + h], 8), ...along([x, y + h], [x, y], 8)] }] });

/** Runs in the page: a drag on an element, from one of its points to another (client coordinates from its top left). */
async function dragOn(args: { sel: string; from: readonly number[]; to: readonly number[]; steps: number; hold?: boolean }): Promise<void> {
  const e = document.querySelector<HTMLElement>(args.sel)!;
  const r = e.getBoundingClientRect();
  const fire = (type: string, x: number, y: number, buttons: number) => e.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: 41, pointerType: "touch", isPrimary: true, button: type === "pointermove" ? -1 : 0, buttons, clientX: r.left + x, clientY: r.top + y }));
  const [x0, y0] = [args.from[0]!, args.from[1]!];
  const [x1, y1] = [args.to[0]!, args.to[1]!];
  fire("pointerdown", x0, y0, 1);
  for (let i = 1; i <= args.steps; i++) fire("pointermove", x0 + ((x1 - x0) * i) / args.steps, y0 + ((y1 - y0) * i) / args.steps, 1);
  if (!args.hold) fire("pointerup", x1, y1, 0);
}
async function dragEnd(sel: string): Promise<void> {
  const e = document.querySelector<HTMLElement>(sel)!;
  e.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 41, pointerType: "touch", isPrimary: true, button: 0, buttons: 0 }));
}

interface StoredStroke {
  readonly id: string;
  readonly xy: readonly number[];
}
async function stored(page: Page, base: string, pageId: string): Promise<StoredStroke[]> {
  return ((await (await page.request.get(base + "/api/strokes?page=" + pageId)).json()) as { strokes: StoredStroke[] }).strokes;
}
async function writing(page: Page, base: string): Promise<{ pen?: { width?: number; tip?: string }; toolSizes?: { eraser: number; pen: number }; eraserMode?: string } | undefined> {
  return ((await (await page.request.get(base + "/api/settings")).json()) as { writing?: { pen?: { width?: number }; toolSizes?: { eraser: number; pen: number }; eraserMode?: string } }).writing;
}
const pressed = async (page: Page, sel: string): Promise<boolean> => (await page.getAttribute(sel, "aria-pressed")) === "true";

/** Every visible button in a part is at least 44 by 44. */
async function targets44(page: Page, selector: string, what: string): Promise<void> {
  const small = await page.evaluate((sel) => [...document.querySelectorAll<HTMLElement>(sel)].filter((b) => b.offsetParent !== null).map((b) => ({ name: b.getAttribute("aria-label") ?? b.textContent ?? b.className, r: b.getBoundingClientRect() })).filter((b) => b.r.width < 43.5 || b.r.height < 43.5).map((b) => b.name + " " + Math.round(b.r.width) + "x" + Math.round(b.r.height)), selector);
  assert(small.length === 0, what + ": targets under 44 px: " + small.join(", "));
}

// ---- the last page --------------------------------------------------------------------------------

export async function deleteSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const s = await feelServer();
  try {
    await suite.step("delete (iPad): the last page can be deleted at once, with Undo; one fresh empty page takes its place", async () => {
      const { ctx, page, watch } = await open(browser, SIZES[0][1], "light");
      await fresh(page, s.base, "only-page");
      await pen(page, [300, 300], [500, 320]);
      await eventually("the stroke stored", async () => (await stored(page, s.base, "only-page")).length === 1, 8000);
      const pagesNow = async () => ((await (await page.request.get(s.base + "/api/pages")).json()) as { pages: { id: string }[] }).pages.map((p) => p.id);
      /** ≡ › More › This page › Delete this page: written at once (page.remove); the page that opens next carries the Undo. */
      const delHere = async (): Promise<void> => {
        const was = new URL(page.url()).searchParams.get("page");
        await openMenu(page);
        await openDetails(page, "nb-more");
        await openDetails(page, "page-more");
        await page.locator("#page-delete-here").scrollIntoViewIfNeeded();
        await Promise.all([page.waitForURL((u) => u.searchParams.get("page") !== null && u.searchParams.get("page") !== was), page.click("#page-delete-here")]);
        await page.locator("#ink").waitFor();
      };
      // The server's first page goes first: it is written at once, and only-page opens (the last one in its project).
      await page.goto(s.base + "/?page=p1");
      await page.locator("#ink").waitFor();
      await delHere();
      await eventually("p1 deleted", async () => !(await pagesNow()).includes("p1"));
      if (!page.url().includes("only-page")) await fresh(page, s.base, "only-page");
      // The last page: deleted at once; a fresh empty page opens in its place, with Undo.
      await delHere();
      const freshId = new URL(page.url()).searchParams.get("page")!;
      const left = await pagesNow();
      assert(!left.includes("only-page"), "the last page was not deleted: " + left.join(", "));
      assert(left.length === 1 && left[0] === freshId, "not one fresh page: " + left.join(", ") + ", opened " + freshId);
      assert((await stored(page, s.base, freshId)).length === 0, "the fresh page is not empty");
      await page.locator('[data-act="undo-delete"]').waitFor();
      await page.screenshot({ path: join(shots, "ipad-light-delete-last.png") });
      // Undo: page.restore brings the page back, with its ink, and opens it.
      await Promise.all([page.waitForURL((u) => u.searchParams.get("page") === "only-page"), page.click('[data-act="undo-delete"]')]);
      await page.locator("#ink").waitFor();
      await eventually("the page is back", async () => (await pagesNow()).includes("only-page"));
      assert((await stored(page, s.base, "only-page")).length === 1, "Undo did not bring back the page's ink");
      noErrors(watch, "delete the last page");
      await ctx.close();
    });
  } finally {
    await s.stop();
  }
}

// ---- the pill, its panels, the eraser and the selection's bar --------------------------------------

/** Runs in the page: how many painted pixels the marks layer has in a ring of radius r (CSS px) around a stage point. */
function ringPixels(args: { x: number; y: number; r: number }): number {
  const c = document.querySelector<HTMLCanvasElement>("#ink-marks")!;
  const k = c.width / c.getBoundingClientRect().width;
  const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let a = 0; a < 64; a++) {
    const t = (a / 64) * Math.PI * 2;
    const px = Math.round((args.x + Math.cos(t) * args.r) * k);
    const py = Math.round((args.y + Math.sin(t) * args.r) * k);
    let hit = false;
    for (let dy = -2; dy <= 2 && !hit; dy++) for (let dx = -2; dx <= 2 && !hit; dx++) if (d[((py + dy) * c.width + (px + dx)) * 4 + 3]! > 0) hit = true;
    if (hit) n++;
  }
  return n;
}

export async function pillSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  for (const [name, viewport] of SIZES) {
    for (const scheme of SCHEMES) {
      // Each on a server of its own: the tools on the page are a setting every device shares.
      const s = await feelServer();
      try {
        await suite.step("pill " + name + " " + scheme + ": Pen, Eraser, Select, Undo, Redo; Pen and Eraser again open their panels; sizes dragged in points; the selection's bar", async () => {
          const { ctx, page, watch } = await open(browser, viewport, scheme);
          const pg = "pill-" + name + "-" + scheme;
          const shot = (what: string) => page.screenshot({ path: join(shots, name + "-" + scheme + "-" + what + ".png") });
          await fresh(page, s.base, pg);
          // On a tablet the tools start on the page; on a phone the switch puts them there.
          if (name === "ipad") assert(await page.locator("#toolpill").isVisible(), "a tablet does not start with the tools on the page");
          else {
            assert(!(await page.locator("#toolpill").isVisible()), "a phone starts with the tools on the page");
            await openMenu(page);
            if (!(await page.locator("#nb-more").evaluate((d: HTMLDetailsElement) => d.open))) await page.click("#nb-more > summary");
            await page.click("#tools-switch");
            await closeMenu(page);
          }
          await page.locator("#toolpill").waitFor();
          const names = await page.locator("#toolpill button").evaluateAll((bs) => bs.map((b) => b.getAttribute("aria-label")));
          // Each says what is in hand: the Pen its tip, the Eraser its way; Text opens a typed box where the pen was.
          assert(JSON.stringify(names) === JSON.stringify(["Move the tools", "Pen: pen", "Eraser: precise", "Select", "Text", "Undo", "Redo"]), "the pill holds " + names.join(", "));
          await targets44(page, "#toolpill button", "the pill");
          // The pill never covers the ≡ button.
          const pb = (await page.locator("#toolpill").boundingBox())!;
          const mb = (await page.locator(".menu-btn").boundingBox())!;
          assert(!(pb.x < mb.x + mb.width && mb.x < pb.x + pb.width && pb.y < mb.y + mb.height && mb.y < pb.y + pb.height), "the tools on the page cover the ≡ button");
          await shot("pill");

          // The Pen again: its panel. Three tips, each its own icon, name and sample; chosen not by colour alone.
          // The Pen is in hand from the start: one more tap opens its panel.
          assert(await pressed(page, '#toolpill [data-tool="pen"]'), "the Pen is not in hand at the start");
          await page.click('#toolpill [data-tool="pen"]');
          await page.locator("#pen-pop").waitFor();
          assert((await page.getAttribute('#toolpill [data-tool="pen"]', "aria-expanded")) === "true", "the Pen does not say its panel is open");
          const tips = await page.locator("#pen-pop .tip").evaluateAll((bs) => bs.map((b) => ({ name: b.querySelector(".tip-name")!.textContent, icon: b.querySelector("svg.i")!.innerHTML, sample: b.querySelector(".tip-sample path")?.getAttribute("d")?.length ?? 0 })));
          assert(tips.map((x) => x.name).join(",") === "Pen,Pencil,Fineliner", "the tips are " + tips.map((x) => x.name).join(","));
          assert(new Set(tips.map((x) => x.icon)).size === 3, "two tips share an icon");
          assert(tips.every((x) => x.sample > 20), "a tip has no sample line");
          await page.click('#pen-pop [data-tip="pencil"]');
          assert(await pressed(page, '#pen-pop [data-tip="pencil"]'), "Pencil not chosen");
          // The pill's Pen shows the tip in hand, by its icon and its name, as the walk's does.
          await eventually("the Pen named by its tip", async () => (await page.getAttribute('#toolpill [data-tool="pen"]', "aria-label")) === "Pen: pencil");
          assert((await page.getAttribute('#toolpill [data-tool="pen"] svg.tip-icon', "data-tip")) === "pencil", "the pill's Pen does not show the pencil's icon");
          const check = await page.$eval('#pen-pop [data-tip="pencil"] > svg.sm', (e) => getComputedStyle(e).visibility);
          assert(check === "visible", "the chosen tip shows no check");
          await targets44(page, "#pen-pop button, #pen-pop [role=slider]", "the pen's panel");
          // Width: by keys, then by a drag that shows the size for real at the middle while it moves.
          const w0 = Number(await page.getAttribute("#pen-size", "aria-valuenow"));
          await page.focus("#pen-size");
          await page.keyboard.press("ArrowUp");
          await eventually("wider by a key", async () => Number(await page.getAttribute("#pen-size", "aria-valuenow")) > w0);
          await page.evaluate(dragOn, { sel: "#pen-size", from: [22, 150], to: [22, 30], steps: 8, hold: true });
          assert(await page.locator(".size-preview").isVisible(), "no size shown while the width is dragged");
          await shot("pen-panel");
          await page.evaluate(dragEnd, "#pen-size");
          await page.locator(".size-preview").waitFor({ state: "hidden" });
          const w1 = Number(await page.getAttribute("#pen-size", "aria-valuenow"));
          assert(w1 > w0, "the drag did not widen the pen: " + w0 + " to " + w1);
          // Points on the glass (1/72 inch); the pen profile keeps CSS pixels: 132 to the inch on an iPad.
          await eventually("the width kept for every device", async () => {
            const w = await writing(page, s.base);
            return w?.toolSizes?.pen === w1 && Math.abs((w?.pen?.width ?? 0) - (w1 * 132) / 72) < 0.1;
          });
          assert((await writing(page, s.base))?.pen?.tip === "pencil", "the tip was not kept");
          await page.keyboard.press("Escape");
          await page.locator("#pen-pop").waitFor({ state: "hidden" });
          assert(await page.evaluate(() => document.activeElement?.getAttribute("data-tool") === "pen"), "Escape did not give the focus back to the Pen");

          // The Eraser again: its size, dragged from 2 to 72 points (an inch), shown for real; kept for every device.
          await page.click('#toolpill [data-tool="eraser"]');
          await page.click('#toolpill [data-tool="eraser"]');
          await page.locator("#eraser-pop").waitFor();
          assert(await pressed(page, '#eraser-pop [data-eraser-mode="precise"]'), "the eraser does not start precise");
          await page.focus("#eraser-size");
          await page.keyboard.press("End");
          await eventually("the largest", async () => (await page.getAttribute("#eraser-size", "aria-valuenow")) === "72");
          await page.keyboard.press("Home");
          await eventually("the smallest", async () => (await page.getAttribute("#eraser-size", "aria-valuenow")) === "2");
          const box = (await page.locator("#eraser-size").boundingBox())!;
          await page.evaluate(dragOn, { sel: "#eraser-size", from: [22, box.height - 14], to: [22, box.height * 0.45], steps: 10, hold: true });
          const live = Number(await page.getAttribute("#eraser-size", "aria-valuenow"));
          const shown = (await page.locator(".size-preview").boundingBox())!;
          const livePx = (live * 132) / 72;
          assert(live > 10 && Math.abs(shown.width - livePx) < 1.5, "the size shown is not the eraser's: " + shown.width + " px for " + live + " pt");
          await shot("eraser-panel");
          await page.evaluate(dragEnd, "#eraser-size");
          await eventually("the eraser's size kept for every device", async () => (await writing(page, s.base))?.toolSizes?.eraser === live);
          await page.keyboard.press("Escape");
          await page.locator("#eraser-pop").waitFor({ state: "hidden" });

          // Precise: a line crossed by the eraser is cut in two; Undo gives the line back; Whole strokes takes it whole.
          const y = Math.round(viewport.height * 0.35);
          await page.click('#toolpill [data-tool="pen"]');
          await pen(page, [140, y], [340, y]);
          await eventually("one line stored", async () => (await stored(page, s.base, pg)).length === 1, 8000);
          const line = (await stored(page, s.base, pg))[0]!.id;
          await page.click('#toolpill [data-tool="eraser"]');
          await pen(page, [240, y - 60], [240, y + 20], false);
          assert((await page.evaluate(ringPixels, { x: 240, y: y + 20, r: livePx / 2 })) > 40, "no ring of the eraser's size where it erases");
          await page.evaluate(liftAt, { id: nextId - 1, x: 240, y: y + 20 });
          await eventually("the line cut in two", async () => {
            const now = await stored(page, s.base, pg);
            return now.length === 2 && !now.some((x) => x.id === line);
          }, 8000);
          await page.click('#toolpill [aria-label="Undo"]');
          await eventually("Undo gives the line back", async () => {
            const now = await stored(page, s.base, pg);
            return now.length === 1 && now[0]!.id === line;
          }, 8000);
          await page.click('#toolpill [data-tool="eraser"]');
          await page.locator("#eraser-pop").waitFor();
          await page.click('#eraser-pop [data-eraser-mode="stroke"]');
          await eventually("whole strokes kept", async () => (await writing(page, s.base))?.eraserMode === "stroke");
          assert((await page.getAttribute('#toolpill [data-tool="eraser"]', "aria-label")) === "Eraser: whole strokes", "the Eraser's name does not say its way");
          await page.keyboard.press("Escape");
          await pen(page, [240, y - 40], [240, y + 40]);
          await eventually("the line taken whole", async () => (await stored(page, s.base, pg)).length === 0, 8000);
          await page.click('#toolpill [aria-label="Undo"]');
          await eventually("back again", async () => (await stored(page, s.base, pg)).length === 1, 8000);
          await page.click('#toolpill [data-tool="eraser"]');
          await page.locator("#eraser-pop").waitFor();
          await page.click('#eraser-pop [data-eraser-mode="precise"]');
          await page.keyboard.press("Escape");

          // Select: a box over ink offers Convert…, Type here, Guides, Agent, Delete and ✕, by the selection
          // (one stroke alone also offers Smooth, as before; two are selected here).
          await page.click('#toolpill [data-tool="pen"]');
          await pen(page, [150, y + 20], [330, y + 22]);
          await eventually("two lines stored", async () => (await stored(page, s.base, pg)).length === 2, 8000);
          await page.click('#toolpill [data-tool="select"]');
          await loop(page, 120, y - 40, 240, 80);
          await page.locator("#select-bar").waitFor();
          const shownButtons = async () => page.locator("#select-bar button").evaluateAll((bs) => bs.filter((b) => (b as HTMLElement).offsetParent !== null).map((b) => b.getAttribute("aria-label") ?? b.textContent!.trim()));
          const full = await shownButtons();
          assert(JSON.stringify(full) === JSON.stringify(["Convert…", "Type here", "Guides", "Agent", "Delete", "Done: clear the selection"]), "the selection offers " + full.join(", "));
          const bar = (await page.locator("#select-bar").boundingBox())!;
          const main = (await page.locator("#main").boundingBox())!;
          const near = bar.y + main.y >= y - 40 - 80 && bar.y <= main.y + y + 120;
          assert(near, "the bar is not by the selection: at " + Math.round(bar.y) + ", the selection at " + y);
          const pillBox = (await page.locator("#toolpill").boundingBox())!;
          const overlap = bar.x < pillBox.x + pillBox.width && pillBox.x < bar.x + bar.width && bar.y < pillBox.y + pillBox.height && pillBox.y < bar.y + bar.height;
          assert(!overlap, "the selection's bar covers the tools on the page");
          assert(bar.x >= 0 && bar.x + bar.width <= viewport.width + 0.5, "the selection's bar runs off the screen: " + Math.round(bar.x) + " to " + Math.round(bar.x + bar.width));
          await targets44(page, "#select-bar button", "the selection's bar");
          await shot("select-bar");
          // By keyboard: the bar is reached from the page with Tab.
          await page.focus("#ink");
          let reached = false;
          for (let i = 0; i < 30 && !reached; i++) {
            await page.keyboard.press("Tab");
            reached = await page.evaluate(() => document.activeElement?.closest("#select-bar") !== null);
          }
          assert(reached, "Tab does not reach the selection's bar");
          await page.click("#select-agent");
          await page.locator("#agent-sheet").waitFor();
          await page.keyboard.press("Escape");
          await page.click("#select-done");
          await page.locator("#select-bar").waitFor({ state: "hidden" });
          // A box over nothing offers Type here and Guides only.
          const ey = Math.round(viewport.height * 0.6);
          await page.click('#toolpill [data-tool="select"]');
          await loop(page, 120, ey, 220, 120);
          await page.locator("#select-bar").waitFor();
          const empty = await shownButtons();
          assert(JSON.stringify(empty) === JSON.stringify(["Type here", "Guides", "Done: clear the selection"]), "an empty box offers " + empty.join(", "));
          await shot("select-empty");
          await page.click("#select-guides");
          await page.locator(".guide-box").waitFor();
          await page.locator(".guide-bar").getByRole("button", { name: "Done" }).click();
          await page.locator(".guide-box").waitFor({ state: "hidden" });
          await loop(page, 120, ey, 220, 120);
          await page.locator("#select-bar").waitFor();
          await page.click("#select-type");
          await page.locator("#new-text").waitFor();
          await page.keyboard.press("Escape");

          // The grip moves the pill, by keys too; where it is put is kept here.
          const p0 = (await page.locator("#toolpill").boundingBox())!;
          await page.focus("#toolpill .pill-grip");
          await page.keyboard.press(name === "ipad" ? "ArrowRight" : "ArrowUp");
          const p1 = (await page.locator("#toolpill").boundingBox())!;
          assert(Math.abs(p1.x - p0.x) + Math.abs(p1.y - p0.y) >= 20, "the grip did not move the pill");
          await page.reload();
          await page.locator("#toolpill").waitFor();
          const p2 = (await page.locator("#toolpill").boundingBox())!;
          assert(Math.abs(p2.x - p1.x) < 2 && Math.abs(p2.y - p1.y) < 2, "the pill's place was not kept");
          noErrors(watch, "pill " + name + " " + scheme);
          await ctx.close();
        });
      } finally {
        await s.stop();
      }
    }
  }
}

/** Every step of this file, each on its own server. */
export async function toolSteps(suite: Suite, browser: Browser, shots: string, only: string | null = null): Promise<void> {
  const want = (k: string): boolean => only === null || only.split(",").includes(k);
  if (want("paper")) await paperSteps(suite, browser, shots);
  if (want("rhythm")) await rhythmSteps(suite, browser, shots);
  if (want("delete")) await deleteSteps(suite, browser, shots);
  if (want("pill")) await pillSteps(suite, browser, shots);
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const i = argv.indexOf("--shots");
  const shots = i >= 0 ? argv[i + 1]! : await mkdtemp(join(testTmpBase(), "lara-tools-shots-"));
  await mkdir(shots, { recursive: true });
  const only = argv.indexOf("--only") >= 0 ? argv[argv.indexOf("--only") + 1] : null;
  const browser = await webkit.launch({ headless: true });
  const suite = new Suite();
  try {
    await toolSteps(suite, browser, shots, only ?? null);
  } finally {
    await browser.close();
  }
  console.log("screenshots: " + shots);
  console.log(suite.outcomes.length - suite.failed.length + " passed, " + suite.failed.length + " failed");
  process.exit(suite.failed.length === 0 ? 0 : 1);
}
