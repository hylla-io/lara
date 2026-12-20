/**
 * The Library, the home Lära opens on, on the suite's server, at iPad (1180x820) and phone (390x844), light
 * and dark: the root opens the Library and an old "/?page=" link still opens the note; New project, then New
 * note lands in it and opens the canvas; the ≡ menu's first row goes back to the Library at that project, where
 * the note's tile shows a preview drawn from its ink (read as pixels, not blank); Continue leads the next visit;
 * Rename, Pin (a pin, not a word, so the line is whole), Duplicate, Move (with Undo), Delete (written at once as
 * page.remove; Undo restores it; Recently deleted keeps it with Restore; the last note of a project leaves it
 * empty; search finds live notes only); the ≡ menu inside a note leads to the Library and lists no pages; the
 * preview shows what the page shows (the converted result, not its ink; the paper's colour and ruling); Select moves
 * several; a tile dragged onto a project moves it; search finds a note by its converted text and names its
 * project; the view (tiles or list) is kept; the keyboard alone opens, renames and moves through the grid; a
 * project's colour, archive and delete with Undo; the phone's two screens; and inside ro with the Mac off
 * (a fake host): the Library from the host's log, a new note, and its preview kept in the host's blobs. Then the look,
 * at both sizes, light and dark: real handwriting reads on its tile (ink counted on the screen) and a blank note
 * shows a calm empty page; the heading counts nothing the side column counts; the phone's back button names the
 * Library; Recently deleted says its days once and its row has an icon; one header style; every Delete red words
 * with Undo; every control 44 px, with a ring and a name; muted text at 4.5:1 or more.
 * Every check reads the server's (or the host's) answer as well as the screen. No console error.
 */
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, type Page, webkit } from "playwright";
import { HostState, hostPage } from "./applet-log.ts";
import { assert, eventually, noErrors, Suite as Runner, type Suite, watchPage } from "./harness.ts";
import { checkKeyboard } from "./keyboard.ts";
import { draw, openMenu } from "./notebook.ts";
import { ensureProject } from "./projects.ts";
import { startServer } from "./server.ts";
import { penLine } from "./strokes.ts";
import { paperBg } from "../../../apps/lara-sida/src/paper.ts";

const IPAD = { width: 1180, height: 820 };
const PHONE = { width: 390, height: 844 };
const READY = "html[data-library-ready]";

interface Pages {
  pages: { id: string; title: string }[];
}
interface Projects {
  projects: { id: string; name: string; colour?: string; archived?: true }[];
  items: Record<string, string>;
}
interface Library {
  thumbs: Record<string, { blob: string; strokes: number }>;
  pins: string[];
}

const json = async <T>(page: Page, url: string): Promise<T> => (await (await page.request.get(url)).json()) as T;
const pagesOf = (page: Page, base: string) => json<Pages>(page, base + "/api/pages");
const projectsOf = (page: Page, base: string) => json<Projects>(page, base + "/api/projects");
const libraryOf = (page: Page, base: string) => json<Library>(page, base + "/api/library");
const removedOf = async (page: Page, base: string) => (await json<{ removed?: { id: string }[] }>(page, base + "/api/pages")).removed ?? [];
const tile = (page: Page, id: string) => page.locator('.lib-tile[data-note="' + id + '"]');
const noSideways = async (page: Page, where: string): Promise<void> => {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert(over === 0, where + ": the page scrolls sideways by " + over + " px");
};

/** A note the server knows, made as New note makes one; its id. */
async function made(page: Page, base: string, title: string): Promise<string> {
  const r = await page.request.post(base + "/api/pages", { headers: { "Content-Type": "application/json" }, data: JSON.stringify({ title }) });
  assert(r.status() === 200, "the note was not made: " + r.status());
  return ((await r.json()) as { page: { id: string } }).page.id;
}

/** The Library opened at an address, ready. */
async function openLibrary(page: Page, url: string): Promise<void> {
  // Leaving a Library that is still drawing previews, or fetching kept ones, would cancel their requests: wait for the quiet.
  await page.locator("html[data-library-drawing]").waitFor({ state: "detached" });
  await page.goto(url);
  await page.locator(READY).waitFor({ state: "attached" });
}

/** A PNG's pixels as RGBA rows (8-bit RGB or RGBA, as a canvas writes them), decoded here rather than in the page. */
function pngPixels(png: Uint8Array): { width: number; height: number; rgba: Uint8Array } {
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let o = 8;
  let width = 0;
  let height = 0;
  let type = 0;
  const parts: Uint8Array[] = [];
  while (o < png.length) {
    const len = dv.getUint32(o);
    const name = String.fromCharCode(...png.subarray(o + 4, o + 8));
    const data = png.subarray(o + 8, o + 8 + len);
    if (name === "IHDR") {
      width = dv.getUint32(o + 8);
      height = dv.getUint32(o + 12);
      assert(data[8] === 8 && (data[9] === 6 || data[9] === 2), "not an 8-bit RGB(A) PNG");
      type = data[9]!;
    }
    if (name === "IDAT") parts.push(data);
    o += 12 + len;
  }
  const z = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    z.set(p, at);
    at += p.length;
  }
  const raw = Bun.inflateSync(z.subarray(2, z.length - 4));
  const bpp = type === 6 ? 4 : 3;
  const stride = width * bpp;
  const out = new Uint8Array(width * height * bpp);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[y * stride + x - bpp]! : 0;
      const b = y > 0 ? out[(y - 1) * stride + x]! : 0;
      const c = x >= bpp && y > 0 ? out[(y - 1) * stride + x - bpp]! : 0;
      const pa = Math.abs(b - c);
      const pb = Math.abs(a - c);
      const pc = Math.abs(a + b - 2 * c);
      const pred = filter === 0 ? 0 : filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      out[y * stride + x] = (row[x]! + pred) & 255;
    }
  }
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    rgba[i * 4] = out[i * bpp]!;
    rgba[i * 4 + 1] = out[i * bpp + 1]!;
    rgba[i * 4 + 2] = out[i * bpp + 2]!;
    rgba[i * 4 + 3] = bpp === 4 ? out[i * bpp + 3]! : 255;
  }
  return { width, height, rgba };
}

/**
 * How many pixels of a tile's preview differ from its paper: a preview with ink is far from blank.
 * The image is fetched and decoded here: WebKit can paint a freshly decoded image into a canvas as
 * nothing, which would make the check itself flaky.
 */
async function inkPixels(page: Page, id: string): Promise<number> {
  const px = await thumbPixels(page, id);
  assert(px[3] === 255, "the preview's paper is not opaque");
  const [r0, g0, b0] = [px[0]!, px[1]!, px[2]!];
  let n = 0;
  for (let i = 0; i < px.length; i += 4) if (Math.abs(px[i]! - r0) + Math.abs(px[i + 1]! - g0) + Math.abs(px[i + 2]! - b0) > 90) n++;
  return n;
}

/** A tile's preview as RGBA, fetched and decoded here. */
async function thumbPixels(page: Page, id: string): Promise<Uint8Array> {
  const src = await page.locator('.lib-tile[data-note="' + id + '"] .lib-thumb img').evaluate((i: HTMLImageElement) => i.src);
  const bytes = src.startsWith("data:") ? new Uint8Array(Buffer.from(src.slice(src.indexOf(",") + 1), "base64")) : new Uint8Array(await (await page.request.get(src)).body());
  return pngPixels(bytes).rgba;
}

/** What a preview shows, counted: red ink, dark words, and faint ruling (a pixel a little off the paper). */
function previewCounts(px: Uint8Array): { paper: string; red: number; dark: number; faint: number } {
  const hex = (i: number) => "#" + [px[i]!, px[i + 1]!, px[i + 2]!].map((n) => n.toString(16).padStart(2, "0")).join("");
  const [r0, g0, b0] = [px[0]!, px[1]!, px[2]!];
  let red = 0;
  let dark = 0;
  let faint = 0;
  for (let i = 0; i < px.length; i += 4) {
    const [r, g, b] = [px[i]!, px[i + 1]!, px[i + 2]!];
    if (r > 150 && g < 90 && b < 90) red++;
    else if (r + g + b < 200) dark++;
    else {
      const d = Math.abs(r - r0) + Math.abs(g - g0) + Math.abs(b - b0);
      if (d >= 4 && d < 60) faint++;
    }
  }
  return { paper: hex(0), red, dark, faint };
}

/** A note with one red stroke under a section converted to words, on cream paper with lines (kept on this device). */
async function convertedNote(page: Page, base: string, title: string): Promise<string> {
  const id = await made(page, base, title);
  const xy: number[] = [];
  for (let k = 0; k <= 20; k++) xy.push(80 + k * 16, 130 + (k % 2) * 6);
  const stroke = await page.request.post(base + "/api/strokes?page=" + id, { data: { v: 1, id: "red-" + id, tool: "pen", color: "#d02020", baseWidth: 4, seed: 7, device: "pencil", xy, t: xy.filter((_, i) => i % 2 === 0).map((_, i) => i * 8), p: xy.filter((_, i) => i % 2 === 0).map(() => 0.6) } });
  assert(stroke.ok(), "the stroke was not stored: " + stroke.status());
  const put = await page.request.put(base + "/api/canvas/region", { data: { page: id, region: { id: "sec-" + id, rect: { x: 60, y: 100, w: 380, h: 70 }, strokeIds: ["red-" + id] } } });
  assert(put.ok(), "the section was not made: " + put.status());
  const res = await page.request.post(base + "/api/canvas/region/sec-" + id + "/result", { data: { page: id, result: { kind: "text", text: "Converted words" } } });
  assert(res.ok(), "the result was not set: " + res.status());
  await page.evaluate((key) => localStorage.setItem(key, JSON.stringify({ colour: "cream", style: "lines" })), "lara-paper:" + id);
  return id;
}

/** A screenshot once every shown preview has faded fully in (a picture taken mid-fade shows grey ink). */
async function settledShot(page: Page, path: string): Promise<void> {
  await page.waitForFunction(() => [...document.querySelectorAll(".lib-thumb.shown img")].every((i) => getComputedStyle(i).opacity === "1"));
  await page.screenshot({ path });
}

/**
 * A note in real handwriting: words of zigzag letters about 28 units high, nine words a line, lines 60 apart, written
 * from x 60 up to `right` on a 1180-wide iPad page, in the default dark ink at a pen's width.
 */
async function handwritingNote(page: Page, base: string, title: string, lines: number, right: number): Promise<string> {
  const id = await made(page, base, title);
  let k = 0;
  for (let l = 0; l < lines; l++) {
    for (let x = 60; x + 96 <= right; x += 116) {
      const xy: number[] = [];
      for (let i = 0; i <= 12; i++) xy.push(x + i * 8, 140 + l * 60 - (i % 2 === 0 ? 0 : 28) + (i % 4 === 1 ? 6 : 0));
      const n = xy.length / 2;
      const r = await page.request.post(base + "/api/strokes?page=" + id, {
        data: { v: 1, id: "hw-" + id + "-" + k++, tool: "pen", color: "#222222", baseWidth: 2.4, seed: 7, device: "pencil", xy, t: Array.from({ length: n }, (_, i) => i * 9), p: Array.from({ length: n }, () => 0.55) },
      });
      assert(r.ok(), "a stroke was not stored: " + r.status());
    }
  }
  return id;
}

/**
 * How much of a tile's preview, as the screen shows it, is ink: the share of its pixels far from its paper (the
 * tile's own background), read from a screenshot of the tile, so the dark look (the picture turned over) counts too.
 */
async function inkShare(page: Page, id: string): Promise<number> {
  const box = tile(page, id).locator(".lib-thumb");
  const paper = await box.evaluate((e) => getComputedStyle(e).backgroundColor);
  const m = paper.match(/[\d.]+/g)!.map(Number);
  const rgb = paper.startsWith("color(") ? m.slice(0, 3).map((v) => v * 255) : m.slice(0, 3);
  const shot = pngPixels(new Uint8Array(await box.screenshot()));
  let n = 0;
  // The rounded corners and the border are not the paper: only the inner part is read.
  const inset = 8;
  let all = 0;
  for (let y = inset; y < shot.height - inset; y++) {
    for (let x = inset; x < shot.width - inset; x++) {
      const i = (y * shot.width + x) * 4;
      all++;
      if (Math.abs(shot.rgba[i]! - rgb[0]!) + Math.abs(shot.rgba[i + 1]! - rgb[1]!) + Math.abs(shot.rgba[i + 2]! - rgb[2]!) > 150) n++;
    }
  }
  return n / all;
}

/** Runs in the page: the text contrast of each element named, against what is painted behind it. */
function contrastOf(selectors: string[]): { what: string; ratio: number; text: string }[] {
  const parse = (c: string): [number, number, number, number] => {
    const v = (c.match(/[\d.]+/g) ?? []).map(Number);
    if (c.startsWith("color(")) return [v[0]! * 255, v[1]! * 255, v[2]! * 255, v[3] ?? 1];
    return [v[0] ?? 0, v[1] ?? 0, v[2] ?? 0, v[3] ?? 1];
  };
  const over = (top: number[], under: number[]): number[] => [0, 1, 2].map((k) => top[k]! * top[3]! + under[k]! * (1 - top[3]!)).concat(1);
  const behind = (e: Element): number[] => {
    const layers: number[][] = [];
    for (let at: Element | null = e; at !== null; at = at.parentElement) {
      const c = parse(getComputedStyle(at).backgroundColor);
      if (c[3] > 0) layers.push(c);
      if (c[3] >= 1) break;
    }
    let bg = layers.length > 0 && layers[layers.length - 1]![3]! >= 1 ? layers.pop()! : parse(getComputedStyle(document.body).backgroundColor);
    while (layers.length > 0) bg = over(layers.pop()!, bg);
    return bg;
  };
  const lum = (c: number[]): number => {
    const ch = c.slice(0, 3).map((x) => {
      const s = x / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
  };
  const out: { what: string; ratio: number; text: string }[] = [];
  for (const sel of selectors) {
    for (const e of document.querySelectorAll(sel)) {
      const r = e.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || e.closest("[hidden]")) continue;
      const bg = behind(e);
      const fg = over(parse(getComputedStyle(e).color), bg);
      const [a, b] = [lum(fg), lum(bg)];
      out.push({ what: sel, ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), text: (e.textContent ?? "").trim().slice(0, 30) });
    }
  }
  return out;
}

/** Runs in the page: every visible control in the Library smaller than 44 by 44 CSS px. */
function smallTargets(): string[] {
  const out: string[] = [];
  for (const e of document.querySelectorAll<HTMLElement>("#app button, #app a[href], #app input, #app summary, #app [role^=menuitem]")) {
    const r = e.getBoundingClientRect();
    if (r.width === 0 || r.height === 0 || e.closest("[hidden]") || e.classList.contains("sr")) continue;
    if (r.width < 43.5 || r.height < 43.5) out.push((e.id || e.className || e.tagName) + " " + Math.round(r.width) + "x" + Math.round(r.height) + " " + (e.textContent ?? "").trim().slice(0, 20));
  }
  return out;
}

/** Tabs through the page and names each control that shows no focus ring when the keyboard reaches it. */
async function ringless(page: Page, presses = 40): Promise<string[]> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const out: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < presses; i++) {
    await page.keyboard.press("Tab");
    const got = await page.evaluate(() => {
      const e = document.activeElement as HTMLElement | null;
      if (e === null || e === document.body) return null;
      // A field's input draws its ring on the whole field.
      const s = getComputedStyle(e.closest(".field") ?? e);
      const ring = (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 2) || s.boxShadow !== "none";
      return { key: (e.id || e.className || e.tagName) + ":" + (e.getAttribute("aria-label") ?? e.textContent ?? "").trim().slice(0, 24), ring, visible: e.matches(":focus-visible") };
    });
    if (got === null || seen.has(got.key)) continue;
    seen.add(got.key);
    if (!got.ring || !got.visible) out.push(got.key);
  }
  return out;
}

/** How many times a string stands in an element's shown text. */
const timesIn = async (page: Page, sel: string, what: string): Promise<number> => ((await page.locator(sel).innerText()).split(what).length - 1);

/** The style that makes a small section header, read in the page. */
const headStyle = (page: Page, sel: string): Promise<string> =>
  page.locator(sel).first().evaluate((e) => {
    const s = getComputedStyle(e);
    return [s.fontFamily, s.fontSize, s.fontWeight, s.letterSpacing, s.textTransform, s.fontVariantCaps, s.color].join(" | ");
  });

async function optionsOf(page: Page, id: string): Promise<void> {
  await tile(page, id).locator(".lib-more").click();
  await page.locator("#lib-menu:not([hidden])").waitFor();
}

export async function librarySteps(suite: Suite, browser: Browser, base: string, shots: string): Promise<void> {
  const ctx = await browser.newContext({ viewport: IPAD, colorScheme: "light", hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const watch = watchPage(page);
  const shot = (name: string) => settledShot(page, join(shots, name + ".png"));
  let note = "";
  let math = "";

  await suite.step("library: the root opens the Library, not a canvas; an old /?page= link still opens the note", async () => {
    await openLibrary(page, base + "/");
    assert((await page.locator("#ink").count()) === 0, "a canvas is on the Library");
    assert((await page.title()) === "Library · Lära", "the title is " + (await page.title()));
    assert(await page.locator("#lib-new-note").isVisible(), "New note is not shown");
    assert((await page.locator("#lib-new-note").getAttribute("class"))?.includes("primary") === true, "New note is not the primary action");
    // A fresh Library holds no note: the Mac's first page (p1, made at its first start) shows only once it is used.
    await eventually("the empty Library's one line", async () => (await page.locator("#lib-empty").isVisible()) && /^No notes /.test((await page.textContent("#lib-empty")) ?? ""));
    assert((await page.locator(".lib-tile").count()) === 0, "a fresh Library shows " + (await page.locator(".lib-tile").count()) + " notes");
    assert((await json<{ pages: { id: string }[] }>(page, base + "/api/pages")).pages.some((p) => p.id === "p1"), "the server no longer keeps p1");
    await shot("ipad-light-library-first");
    await checkKeyboard(page, "library");
    await page.goto(base + "/?page=p1");
    await page.locator("#ink").waitFor();
    await page.waitForLoadState("networkidle");
    noErrors(watch, "the root and an old link");
  });

  await suite.step("library: New project, New note in it opens the canvas; ≡'s first row goes back to the project, where the tile shows the ink", async () => {
    await openLibrary(page, base + "/");
    await page.click("#lib-project-new");
    await page.fill("#lib-project-name", "Calculus");
    await page.press("#lib-project-name", "Enter");
    await eventually("Calculus in view", async () => (await page.textContent("#lib-title")) === "Calculus");
    math = (await projectsOf(page, base)).projects.find((p) => p.name === "Calculus")!.id;
    assert(((await page.textContent("#lib-empty")) ?? "") === "No notes in Calculus yet. New note starts one here.", "the empty Math says: " + (await page.textContent("#lib-empty")));
    await shot("ipad-light-library-empty");
    await page.click("#lib-new-note");
    await page.waitForURL(/\?page=/);
    await page.locator("#ink").waitFor();
    note = new URL(page.url()).searchParams.get("page")!;
    assert((await projectsOf(page, base)).items["page:" + note] === math, "the new note is not in Math");
    for (const l of [penLine([80, 200], [520, 230]), penLine([80, 300], [520, 280]), penLine([120, 380], [300, 470])]) await draw(page, l);
    await eventually("three strokes kept", async () => ((await json<{ strokes: unknown[] }>(page, base + "/api/strokes?page=" + note)).strokes.length === 3));
    await openMenu(page);
    const first = await page.locator("#shell-menu > *:not([hidden])").first().getAttribute("id");
    assert(first === "shell-library", "the menu's first row is " + first);
    await page.click("#shell-library");
    await page.locator(READY).waitFor({ state: "attached" });
    assert((await page.textContent("#lib-title")) === "Calculus", "back to " + (await page.textContent("#lib-title")));
    assert(new URL(page.url()).searchParams.get("project") === math, "the address is " + page.url());
    await tile(page, note).locator(".lib-thumb.shown img").waitFor();
    const ink = await inkPixels(page, note);
    assert(ink > 200, "the preview looks blank: " + ink + " ink pixels");
    assert(await page.evaluate((id) => document.activeElement?.closest("[data-note]")?.getAttribute("data-note") === id, note), "the focus is not on the note come back from");
    await eventually("the preview kept for every device", async () => (await libraryOf(page, base)).thumbs[note]?.strokes === 3, 10_000);
    await shot("ipad-light-library-math");
    noErrors(watch, "new note and back");
  });

  await suite.step("library: the next visit opens on the Library with Continue on the last note", async () => {
    await made(page, base, "Older");
    await openLibrary(page, base + "/");
    const firstTile = page.locator(".lib-tile").first();
    assert((await firstTile.getAttribute("data-note")) === note, "the first tile is not the last note");
    assert(((await firstTile.locator(".lib-open").getAttribute("aria-label")) ?? "").startsWith("Continue: "), "it is not named Continue");
    assert((await page.locator(".lib-next").count()) === 1, "Continue shows more than once");
    noErrors(watch, "continue");
  });

  await suite.step("library: Rename, Pin, Duplicate from a note's options", async () => {
    await openLibrary(page, base + "/?project=" + math);
    await optionsOf(page, note);
    await page.click('#lib-menu [data-act="rename"]');
    await page.fill("#lib-rename", "Derivator");
    await page.press("#lib-rename", "Enter");
    await eventually("renamed on the server", async () => (await pagesOf(page, base)).pages.find((p) => p.id === note)?.title === "Derivator");
    await eventually("renamed on the tile", async () => ((await tile(page, note).locator(".lib-name").textContent()) ?? "").includes("Derivator"));
    const other = await made(page, base, "Limits");
    await page.request.post(base + "/api/projects/entry", { headers: { "Content-Type": "application/json" }, data: JSON.stringify({ v: 1, kind: "parm.item.move", payload: { v: 1, item: { kind: "page", id: other }, to: math, from: "notes", base: [] } }) });
    await openLibrary(page, base + "/?project=" + math);
    await optionsOf(page, other);
    await page.click('#lib-menu [data-act="pin"]');
    await eventually("pinned on the server", async () => (await libraryOf(page, base)).pins.includes(other));
    const order = await page.locator(".lib-tile").evaluateAll((ts) => ts.map((t) => t.getAttribute("data-note")));
    assert(order[0] === note && order[1] === other, "Continue then the pinned note do not lead: " + order.join(","));
    // Pinned is a pin before the line, not a word: "Changed just now" stays whole on a narrow tile; the name says it.
    await tile(page, other).locator(".lib-when .lib-pin").waitFor();
    const when = tile(page, other).locator(".lib-when");
    assert(!((await when.textContent()) ?? "").includes("Pinned"), "the line says Pinned: " + (await when.textContent()));
    assert(await when.evaluate((e) => e.scrollWidth <= e.clientWidth), "the pinned tile's line is cut: " + (await when.textContent()));
    assert(((await tile(page, other).locator(".lib-open").getAttribute("aria-label")) ?? "").includes("Pinned"), "the pinned tile's name does not say Pinned");
    await optionsOf(page, note);
    await page.click('#lib-menu [data-act="duplicate"]');
    await eventually("a copy on the server, in Math", async () => {
      const copy = (await pagesOf(page, base)).pages.find((p) => p.title === "Derivator copy");
      return copy !== undefined && (await projectsOf(page, base)).items["page:" + copy.id] === math;
    });
    await page.locator(".lib-tile", { hasText: "Derivator copy" }).waitFor();
    noErrors(watch, "rename, pin, duplicate");
  });

  await suite.step("library: Move to project with Undo; Delete written at once, Undo restores it", async () => {
    await openLibrary(page, base + "/?project=" + math);
    const copy = (await pagesOf(page, base)).pages.find((p) => p.title === "Derivator copy")!.id;
    await optionsOf(page, copy);
    await page.click('#lib-menu [data-act="move"]');
    await page.click('#lib-menu [data-act="move-to"][data-to="notes"]');
    await eventually("moved on the server", async () => (await projectsOf(page, base)).items["page:" + copy] === "notes");
    await tile(page, copy).waitFor({ state: "detached" });
    await page.click('#lib-toast [data-act="undo-move"]');
    await eventually("moved back", async () => (await projectsOf(page, base)).items["page:" + copy] === math);
    await tile(page, copy).waitFor();
    await optionsOf(page, copy);
    await page.click('#lib-menu [data-act="delete"]');
    await tile(page, copy).waitFor({ state: "detached" });
    await shot("ipad-light-library-undo");
    // Written at once: the server lists it as deleted while Undo still stands.
    await eventually("deleted on the server at once", async () => (await removedOf(page, base)).some((p) => p.id === copy));
    await page.click('#lib-toast [data-act="undo-delete"]');
    await tile(page, copy).waitFor();
    await eventually("Undo restored it on the server", async () => (await pagesOf(page, base)).pages.some((p) => p.id === copy));
    await tile(page, copy).locator(".lib-open").focus();
    await page.keyboard.press("Delete");
    await tile(page, copy).waitFor({ state: "detached" });
    await eventually("deleted on the server", async () => !(await pagesOf(page, base)).pages.some((p) => p.id === copy));
    noErrors(watch, "move and delete");
  });

  await suite.step("library: Recently deleted at the foot of the projects; Restore; the last note of a project may go; search finds live notes only", async () => {
    // A project with one note: deleting it leaves the project empty, with no note made in its place.
    const solo = await made(page, base, "Only note");
    const soloProject = await ensureProject(page, base, "Solo", solo);
    await openLibrary(page, base + "/?project=" + soloProject);
    await tile(page, solo).waitFor();
    const live = (await pagesOf(page, base)).pages.length;
    await optionsOf(page, solo);
    await page.click('#lib-menu [data-act="delete"]');
    await tile(page, solo).waitFor({ state: "detached" });
    await eventually("the empty project says so", async () => ((await page.textContent("#lib-empty")) ?? "") === "No notes in Solo yet. New note starts one here.");
    assert((await pagesOf(page, base)).pages.length === live - 1, "a note was made in the deleted one's place");
    assert(new URL(page.url()).searchParams.get("page") === null, "deleting the last note opened a canvas");
    // Search finds the live notes only: the deleted one is not found by its name.
    await page.fill("#lib-search", "only note");
    await eventually("searched", async () => ((await page.textContent("#lib-said")) ?? "").includes("No note"));
    assert((await tile(page, solo).count()) === 0, "search found a deleted note");
    await page.fill("#lib-search", "");
    await page.locator("#lib-search").press("Enter");
    // Recently deleted: quiet at the foot of the projects, with the note and Restore.
    assert(await page.locator("#lib-deleted").isVisible(), "Recently deleted is not offered");
    await page.click("#lib-deleted");
    await eventually("its title", async () => (await page.textContent("#lib-title")) === "Recently deleted");
    assert(new URL(page.url()).searchParams.has("deleted"), "the address does not keep Recently deleted: " + page.url());
    assert(!(await page.locator("#lib-new-note").isVisible()), "New note shows over Recently deleted");
    const restore = page.locator('#lib-deleted-list [data-act="note-restore"][aria-label="Restore Only note"]');
    await restore.waitFor();
    await checkKeyboard(page, "recently deleted");
    await shot("ipad-light-library-deleted");
    await page.emulateMedia({ colorScheme: "dark" });
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
    await page.screenshot({ path: join(shots, "ipad-dark-library-deleted.png") });
    await page.emulateMedia({ colorScheme: "light" });
    await restore.click();
    await eventually("restored on the server", async () => (await pagesOf(page, base)).pages.some((p) => p.id === solo));
    await restore.waitFor({ state: "detached" });
    await page.click('#lib-side [data-place="' + soloProject + '"]');
    await tile(page, solo).waitFor();
    noErrors(watch, "recently deleted");
  });

  await suite.step("library: a note restored from Recently deleted puts away the delete's Undo note", async () => {
    const gone = await made(page, base, "Brought back");
    await openLibrary(page, base + "/?project=notes");
    await tile(page, gone).waitFor();
    await optionsOf(page, gone);
    await page.click('#lib-menu [data-act="delete"]');
    await tile(page, gone).waitFor({ state: "detached" });
    await page.locator("#lib-toast").waitFor({ state: "visible" });
    await page.click("#lib-deleted");
    const restore = page.locator('#lib-deleted-list [data-act="note-restore"][aria-label="Restore Brought back"]');
    await restore.click();
    await eventually("restored on the server", async () => (await pagesOf(page, base)).pages.some((p) => p.id === gone));
    // Its Undo would delete nothing now: the note says the wrong thing, so it goes.
    await page.locator("#lib-toast").waitFor({ state: "hidden", timeout: 1000 });
    noErrors(watch, "restore puts the toast away");
  });

  await suite.step("library: Select chooses several and moves them; a tile dragged onto a project moves it", async () => {
    const a = await made(page, base, "Vectors");
    const b = await made(page, base, "Matrices");
    await openLibrary(page, base + "/?project=notes");
    await page.click("#lib-select");
    await tile(page, a).locator(".lib-open").click();
    await tile(page, b).locator(".lib-open").click();
    assert(((await page.textContent("#lib-chosen")) ?? "") === "2 notes chosen", "chosen says " + (await page.textContent("#lib-chosen")));
    await shot("ipad-light-library-select");
    await page.click("#lib-chosen-move");
    await page.click('#lib-menu [data-act="move-to"][data-to="' + math + '"]');
    await eventually("both in Math", async () => {
      const items = (await projectsOf(page, base)).items;
      return items["page:" + a] === math && items["page:" + b] === math;
    });
    const c = await made(page, base, "Drag me");
    await openLibrary(page, base + "/?project=notes");
    const from = await tile(page, c).locator(".lib-thumb").boundingBox();
    const to = await page.locator('.lib-proj-row[data-drop="' + math + '"]').boundingBox();
    assert(from !== null && to !== null, "no boxes to drag between");
    await page.mouse.move(from.x + 40, from.y + 40);
    await page.mouse.down();
    await page.mouse.move(from.x + 80, from.y + 60, { steps: 4 });
    await page.mouse.move(to.x + 40, to.y + to.height / 2, { steps: 8 });
    await page.mouse.up();
    await eventually("dragged into Math", async () => (await projectsOf(page, base)).items["page:" + c] === math);
    assert(new URL(page.url()).searchParams.get("page") === null, "the drag opened the note");
    // Move to… › Make and move: a new project is made and the note goes into it.
    const d = await made(page, base, "Make me a home");
    await openLibrary(page, base + "/?project=notes");
    await optionsOf(page, d);
    await page.click('#lib-menu [data-act="move"]');
    await page.fill("#lib-move-new", "Fresh project");
    await page.locator("#lib-menu").getByRole("button", { name: "Make and move" }).click();
    await eventually("made and moved", async () => {
      const to = (await projectsOf(page, base)).items["page:" + d];
      return to !== undefined && to !== "notes" && to !== math;
    });
    await tile(page, d).waitFor({ state: "detached" });
    // The chosen notes' Delete: both written as deleted at once.
    const g1 = await made(page, base, "Gone one");
    const g2 = await made(page, base, "Gone two");
    await openLibrary(page, base + "/?project=notes");
    await page.click("#lib-select");
    await tile(page, g1).locator(".lib-open").click();
    await tile(page, g2).locator(".lib-open").click();
    await page.click("#lib-chosen-delete");
    await tile(page, g1).waitFor({ state: "detached" });
    await tile(page, g2).waitFor({ state: "detached" });
    await eventually("both deleted on the server", async () => {
      const removed = await removedOf(page, base);
      return removed.some((p) => p.id === g1) && removed.some((p) => p.id === g2);
    });
    noErrors(watch, "select and drag");
  });

  await suite.step("library: search finds a note by its converted text and names its project", async () => {
    const id = await made(page, base, "Biology");
    const put = await page.request.put(base + "/api/canvas/region", { data: { page: id, region: { id: "r-bio", rect: { x: 60, y: 60, w: 300, h: 80 }, strokeIds: ["ink-bio"] } } });
    assert(put.ok(), "the region was not made: " + put.status());
    const res = await page.request.post(base + "/api/canvas/region/r-bio/result", { data: { page: id, result: { kind: "text", text: "Photosynthesis makes sugar from light" } } });
    assert(res.ok(), "the result was not set: " + res.status());
    await openLibrary(page, base + "/?project=" + math);
    await page.fill("#lib-search", "photosynth");
    await tile(page, id).waitFor();
    const when = (await tile(page, id).locator(".lib-cap").textContent()) ?? "";
    assert(when.includes("Photosynthesis") && when.includes("Notes"), "the row says " + when);
    // The project on a line of its own: neither line is cut.
    assert(((await tile(page, id).locator(".lib-where").textContent()) ?? "").trim() === "Notes", "the project's line says " + (await tile(page, id).locator(".lib-where").textContent()));
    await page.fill("#lib-search", "derivat");
    await tile(page, note).waitFor();
    assert((await page.locator(".lib-tile").count()) === 1, "a title search found more than Derivatives");
    await shot("ipad-light-library-search");
    await page.fill("#lib-search", "");
    await page.locator("#lib-search").press("Enter");
    await eventually("the project again", async () => (await page.textContent("#lib-title")) === "Calculus");
    noErrors(watch, "search");
  });

  await suite.step("library: a preview shows what the page shows: the converted words, not the ink under them, on its paper and ruling", async () => {
    const cream = paperBg("cream")!.toLowerCase();
    // Drawn by the Library, for a note that has no preview yet.
    const a = await convertedNote(page, base, "Converted A");
    await openLibrary(page, base + "/?project=notes");
    await tile(page, a).locator(".lib-thumb.shown img").waitFor();
    const byLibrary = previewCounts(await thumbPixels(page, a));
    assert(byLibrary.paper === cream, "the Library's preview is not on cream paper: " + byLibrary.paper);
    assert(byLibrary.red === 0, "the Library's preview shows the ink under the converted words: " + byLibrary.red + " red pixels");
    assert(byLibrary.dark > 30, "the Library's preview does not show the converted words: " + byLibrary.dark);
    assert(byLibrary.faint > 400, "the Library's preview has no ruling: " + byLibrary.faint);
    // Drawn by the notebook as the page is left.
    const b = await convertedNote(page, base, "Converted B");
    await page.locator("html[data-library-drawing]").waitFor({ state: "detached" });
    await page.goto(base + "/?page=" + b);
    await page.locator("#ink").waitFor();
    await page.locator('[data-plate="sec-' + b + '"]').waitFor();
    await page.waitForLoadState("networkidle");
    await openLibrary(page, base + "/?project=notes");
    await eventually("the notebook's preview kept", async () => (await libraryOf(page, base)).thumbs[b] !== undefined, 10_000);
    // The Library may be drawing another note's preview: leaving now would cancel its calls.
    await page.locator("html[data-library-drawing]").waitFor({ state: "detached" });
    await openLibrary(page, base + "/?project=notes");
    await tile(page, b).locator(".lib-thumb.shown img").waitFor();
    const byNotebook = previewCounts(await thumbPixels(page, b));
    assert(byNotebook.paper === cream, "the notebook's preview is not on cream paper: " + byNotebook.paper);
    assert(byNotebook.red === 0, "the notebook's preview shows the ink under the converted words: " + byNotebook.red + " red pixels");
    assert(byNotebook.dark > 30, "the notebook's preview does not show the converted words: " + byNotebook.dark);
    assert(byNotebook.faint > 400, "the notebook's preview has no ruling: " + byNotebook.faint);
    await shot("ipad-light-library-previews");
    noErrors(watch, "previews as the page shows");
  });

  await suite.step("library: the view (list or tiles) is kept on this device", async () => {
    await openLibrary(page, base + "/?project=" + math);
    await page.click("#lib-view");
    await page.click('#lib-menu [data-act="layout-list"]');
    assert((await page.getAttribute("#lib-notes", "data-layout")) === "list", "not a list");
    await shot("ipad-light-library-list");
    await page.reload();
    await page.locator(READY).waitFor({ state: "attached" });
    assert((await page.getAttribute("#lib-notes", "data-layout")) === "list", "the list was not kept");
    await page.click("#lib-view");
    await page.click('#lib-menu [data-act="layout-tiles"]');
    assert((await page.getAttribute("#lib-notes", "data-layout")) === "tiles", "not tiles again");
    noErrors(watch, "view");
  });

  await suite.step("library: the keyboard alone moves through the grid, renames with F2 and opens with Enter", async () => {
    await openLibrary(page, base + "/?project=" + math);
    await page.locator(".lib-tile .lib-open").first().focus();
    const at = () => page.evaluate(() => document.activeElement?.closest("[data-note]")?.getAttribute("data-note") ?? null);
    const first = await at();
    await page.keyboard.press("ArrowRight");
    const second = await at();
    assert(second !== null && second !== first, "ArrowRight did not move");
    await page.keyboard.press("ArrowLeft");
    assert((await at()) === first, "ArrowLeft did not come back");
    await page.keyboard.press("F2");
    await page.locator("#lib-rename").waitFor();
    assert(await page.evaluate(() => document.activeElement?.id === "lib-rename"), "F2 did not put the focus in the name");
    await page.keyboard.press("Escape");
    await eventually("the focus back on the tile", async () => (await at()) === first);
    await page.keyboard.press("Enter");
    await page.waitForURL(/\?page=/);
    await page.locator("#ink").waitFor();
    await page.waitForLoadState("networkidle");
    noErrors(watch, "keyboard");
  });

  await suite.step("library: a project's colour, archive and delete with Undo; its notes are never deleted", async () => {
    await openLibrary(page, base + "/?project=" + math);
    await page.click('.lib-proj-row.here [data-act="project-options"]');
    await page.click('#lib-menu [data-act="project-colour"]');
    await page.click('#lib-menu [data-colour-pick="blue"]');
    await eventually("blue", async () => (await projectsOf(page, base)).projects.find((p) => p.id === math)?.colour === "blue");
    await page.keyboard.press("Escape");
    await page.click('.lib-proj-row.here [data-act="project-options"]');
    await page.click('#lib-menu [data-act="project-archive"]');
    await eventually("archived", async () => (await projectsOf(page, base)).projects.find((p) => p.id === math)?.archived === true);
    assert(!(await page.locator("#lib-archived").isHidden()), "Archived is not shown");
    await page.click("#lib-archived summary");
    await page.click('#lib-archived [data-place="' + math + '"]');
    await page.click('.lib-proj-row.here [data-act="project-options"]');
    await page.click('#lib-menu [data-act="project-archive"]');
    await eventually("back from the archive", async () => (await projectsOf(page, base)).projects.find((p) => p.id === math)?.archived !== true);
    const before = (await pagesOf(page, base)).pages.length;
    await page.click('.lib-proj-row.here [data-act="project-options"]');
    await page.click('#lib-menu [data-act="project-delete"]');
    await eventually("deleted", async () => !(await projectsOf(page, base)).projects.some((p) => p.id === math));
    assert((await pagesOf(page, base)).pages.length === before, "deleting the project deleted notes");
    await page.click('#lib-toast [data-act="undo-project-delete"]');
    await eventually("restored with its notes", async () => (await projectsOf(page, base)).items["page:" + note] === math);
    noErrors(watch, "projects");
  });

  await suite.step("library: iPad dark, and reduced motion", async () => {
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await openLibrary(page, base + "/?project=" + math);
    await tile(page, note).locator(".lib-thumb.shown img").waitFor();
    await shot("ipad-dark-library");
    await noSideways(page, "iPad dark");
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
    noErrors(watch, "dark");
  });
  await ctx.close();

  for (const scheme of ["light", "dark"] as const) {
    await suite.step("library phone " + scheme + ": Projects first, then a project's notes two by two, and back", async () => {
      const pctx = await browser.newContext({ viewport: PHONE, colorScheme: scheme, hasTouch: true, deviceScaleFactor: 2 });
      const p = await pctx.newPage();
      const w = watchPage(p);
      await openLibrary(p, base + "/");
      assert(await p.locator("#lib-side").isVisible(), "the projects are not the first screen");
      assert(!(await p.locator("#lib-main").isVisible()), "the notes show on the first screen");
      await settledShot(p, join(shots, "phone-" + scheme + "-library-projects.png"));
      if (scheme === "light") await checkKeyboard(p, "library phone projects");
      await p.click('[data-place="' + math + '"]');
      await p.locator("#lib-main").waitFor();
      assert(!(await p.locator("#lib-side").isVisible()), "the projects stay beside the notes on a phone");
      await tile(p, note).locator(".lib-thumb.shown img").waitFor();
      const boxes = await p.locator(".lib-tile").evaluateAll((ts) => ts.slice(0, 2).map((t) => t.getBoundingClientRect().top));
      assert(boxes.length < 2 || boxes[0] === boxes[1], "the tiles are not two by two");
      await noSideways(p, "phone notes");
      await settledShot(p, join(shots, "phone-" + scheme + "-library-notes.png"));
      if (scheme === "light") await checkKeyboard(p, "library phone notes");
      await p.click("#lib-back");
      await p.locator("#lib-side").waitFor();
      noErrors(w, "phone " + scheme);
      await pctx.close();
    });
  }

// ---- the look, at both sizes, light and dark: real ink, a blank note, Recently deleted, a note's options ----------

  /** Made once, for the look steps below: a project of real handwriting, a short note, a blank one; a note and a project deleted. */
  const look = { project: "", full: "", short: "", blank: "" };
  await suite.step("library look: real handwriting reads on its tile; a blank note shows a calm empty page", async () => {
    const lctx = await browser.newContext({ viewport: IPAD, colorScheme: "light", hasTouch: true, deviceScaleFactor: 2 });
    const p = await lctx.newPage();
    const w = watchPage(p);
    look.full = await handwritingNote(p, base, "Lecture notes", 6, 1120);
    look.short = await handwritingNote(p, base, "Two lines", 2, 460);
    look.blank = await made(p, base, "Fresh page");
    look.project = await ensureProject(p, base, "Physics", look.full);
    await ensureProject(p, base, "Physics", look.short);
    await ensureProject(p, base, "Physics", look.blank);
    // A note and a project deleted, for Recently deleted.
    const gone = await made(p, base, "Old draft");
    assert((await p.request.post(base + "/api/pages/" + gone + "/remove", { headers: { "Content-Type": "application/json" }, data: "{}" })).ok(), "the note was not deleted");
    const spare = await ensureProject(p, base, "Spare");
    await openLibrary(p, base + "/?project=" + spare);
    await p.click('.lib-proj-row.here [data-act="project-options"]');
    await p.click('#lib-menu [data-act="project-delete"]');
    await eventually("Spare deleted", async () => !(await projectsOf(p, base)).projects.some((x) => x.id === spare));
    // The toast says the act and offers Undo; where the notes went is said once, in Recently deleted.
    assert(((await p.textContent("#lib-toast .t")) ?? "") === "Deleted Spare.", "the toast says: " + (await p.textContent("#lib-toast .t")));
    await p.locator('#lib-toast [data-act="undo-project-delete"]').waitFor();
    await openLibrary(p, base + "/?project=" + look.project);
    for (const id of [look.full, look.short]) await tile(p, id).locator(".lib-thumb.shown img").waitFor();
    await p.waitForFunction(() => [...document.querySelectorAll(".lib-thumb.shown img")].every((i) => getComputedStyle(i).opacity === "1"));
    const full = await inkShare(p, look.full);
    const short = await inkShare(p, look.short);
    // Ink that reads at card size: a page of handwriting covers a fair part of its tile, and two short lines are not lost in white.
    assert(full >= 0.03, "the page of handwriting is too faint on its tile: " + (full * 100).toFixed(2) + "% ink");
    assert(short >= 0.02, "two lines of handwriting are too faint on their tile: " + (short * 100).toFixed(2) + "% ink");
    // A blank note: its paper and a quiet pencil, no picture; its name says it is empty.
    await tile(p, look.blank).locator(".lib-thumb.blank svg").waitFor();
    assert((await tile(p, look.blank).locator(".lib-thumb img").count()) === 0, "the blank note shows a picture");
    assert(((await tile(p, look.blank).locator(".lib-open").textContent()) ?? "").includes("Nothing written yet."), "the blank note's name does not say it is empty");
    await p.emulateMedia({ colorScheme: "dark" });
    await p.waitForFunction(() => getComputedStyle(document.body).backgroundColor !== "rgb(250, 249, 246)");
    const fullDark = await inkShare(p, look.full);
    assert(fullDark >= 0.03, "the page of handwriting is too faint on its tile in dark: " + (fullDark * 100).toFixed(2) + "% ink");
    noErrors(w, "look setup");
    await lctx.close();
  });

  for (const [size, viewport] of [["ipad", IPAD], ["phone", PHONE]] as const) {
    for (const scheme of ["light", "dark"] as const) {
      await suite.step("library look (" + size + ", " + scheme + "): one name for each thing, nothing said twice, targets, rings and contrast", async () => {
        const lctx = await browser.newContext({ viewport, colorScheme: scheme, hasTouch: true, deviceScaleFactor: 2 });
        const p = await lctx.newPage();
        const w = watchPage(p);
        const name = (screen: string) => join(shots, "lib-" + screen + "-" + size + "-" + scheme + ".png");
        const muted = [".lib-when", ".lib-proj .n", ".lib-go-h", ".lib-go a", ".lib-proj", ".lib-bin-btn", ".lib-next", ".lib-name"];

        // The root. On a phone, the side column is the first screen.
        await openLibrary(p, base + "/");
        await settledShot(p, name("root"));
        // No tile's line is cut short (All notes names each note's project on a line of its own).
        const cut = await p.locator(".lib-when").evaluateAll((es) => es.filter((e) => e.getBoundingClientRect().width > 0 && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent));
        assert(cut.length === 0, "lines cut short: " + cut.join(" | "));
        // The Recently deleted row has an icon, so its words start in the projects' names' column.
        const col = async (sel: string) => (await p.locator(sel).first().boundingBox())!.x;
        assert((await p.locator("#lib-deleted svg").count()) === 1, "Recently deleted has no icon");
        assert(Math.abs((await col("#lib-deleted .t")) - (await col("#lib-projects .lib-proj .t"))) <= 1, "Recently deleted's words are not in the names' column");
        const sideContrast = (await p.evaluate(contrastOf, [".lib-proj .t", ".lib-proj .n", ".lib-go-h", ".lib-go a span", ".lib-bin-btn .t"])).filter((c) => c.ratio < 4.5);
        assert(sideContrast.length === 0, "text under 4.5:1 in the side column: " + JSON.stringify(sideContrast));

        // A project's notes: real ink on its tiles; the heading names the project once and counts nothing.
        await openLibrary(p, base + "/?project=" + look.project);
        await tile(p, look.full).locator(".lib-thumb.shown img").waitFor();
        await settledShot(p, name("notes"));
        assert((await p.locator("#lib-count").count()) === 0, "the heading still has a count beside it");
        const headWords = await p.locator(".lib-head").innerText();
        assert(!/\b\d+ notes?\b/.test(headWords), "the heading repeats the side column's count: " + headWords);
        const primaries = await p.locator("#app .btn.primary:visible").count();
        assert(primaries === 1, "the notes screen has " + primaries + " primary actions");
        if (size === "phone") {
          // One name for the root: the back button says where it goes.
          const back = ((await p.textContent("#lib-back")) ?? "").replace("\u2039", "").trim();
          assert(back === "Library" && back === (await p.textContent("#lib-h")), "the back button says " + back);
          // Nothing cut off or on top of another in the head at 390 px.
          const boxes = await p.locator(".lib-head :is(#lib-back, #lib-title, .lib-search, #lib-view, #lib-select)").evaluateAll((es) => es.filter((e) => e.getBoundingClientRect().width > 0).map((e) => ({ id: e.id || e.className, ...e.getBoundingClientRect().toJSON() })));
          for (const b of boxes) assert(b.left >= 0 && b.right <= viewport.width, b.id + " is cut off: " + b.left + ".." + b.right);
          for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
            const [a, b] = [boxes[i]!, boxes[j]!];
            assert(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, a.id + " and " + b.id + " overlap");
          }
          const fab = (await p.locator("#lib-new-note").boundingBox())!;
          assert(fab.x >= 0 && fab.x + fab.width <= viewport.width && fab.y + fab.height <= viewport.height, "New note is cut off");
        }
        const small = await p.evaluate(smallTargets);
        assert(small.length === 0, "controls under 44 px: " + small.join("; "));
        const notesContrast = (await p.evaluate(contrastOf, muted)).filter((c) => c.ratio < 4.5);
        assert(notesContrast.length === 0, "text under 4.5:1 on the notes: " + JSON.stringify(notesContrast));
        const noRing = await ringless(p);
        assert(noRing.length === 0, "controls with no focus ring: " + noRing.join("; "));
        // A heading the page focuses itself shows no ring.
        await p.locator("#lib-title").focus();
        assert(await p.locator("#lib-title").evaluate((e) => getComputedStyle(e).outlineStyle === "none" && getComputedStyle(e).boxShadow === "none"), "the focused heading shows a ring");

        // A note's options: Delete in the one destructive style, red words on no fill.
        await optionsOf(p, look.short);
        await p.locator('#lib-menu [data-act="delete"]').waitFor();
        await settledShot(p, name("menu"));
        const danger = async (sel: string) =>
          p.locator(sel).evaluate((e) => {
            const s = getComputedStyle(e);
            const bad = getComputedStyle(document.documentElement).getPropertyValue("--bad").trim();
            const probe = document.createElement("i");
            probe.style.color = bad;
            document.body.append(probe);
            const want = getComputedStyle(probe).color;
            probe.remove();
            const clear = s.backgroundColor === "rgba(0, 0, 0, 0)" || s.backgroundColor === "transparent" || / 0\)$/.test(s.backgroundColor);
            return { red: s.color === want, clear, colour: s.color, want, bg: s.backgroundColor };
          });
        const d1 = await danger('#lib-menu [data-act="delete"]');
        assert(d1.red && d1.clear, "the note menu's Delete is not red words on no fill: " + JSON.stringify(d1));
        const menuContrast = (await p.evaluate(contrastOf, [".lib-item", ".lib-menu-h"])).filter((c) => c.ratio < 4.5);
        assert(menuContrast.length === 0, "text under 4.5:1 in the menu: " + JSON.stringify(menuContrast));
        const menuSmall = await p.evaluate(smallTargets);
        assert(menuSmall.length === 0, "menu controls under 44 px: " + menuSmall.join("; "));
        await p.keyboard.press("Escape");
        // The View menu's section headers wear the side column's "Go to" style.
        await p.click("#lib-view");
        await p.locator("#lib-show-h").waitFor();
        if (size === "ipad") assert((await headStyle(p, "#lib-show-h")) === (await headStyle(p, "#lib-go-h")), "Show as and Go to differ: " + (await headStyle(p, "#lib-show-h")) + " / " + (await headStyle(p, "#lib-go-h")));
        await p.keyboard.press("Escape");
        // The project's options and the Select bar: the same style.
        // On a phone the project's options are on the first screen.
        if (size === "phone") await p.click("#lib-back");
        await p.click('.lib-proj-row.here [data-act="project-options"]');
        await p.locator('#lib-menu [data-act="project-delete"]').waitFor();
        const d2 = await danger('#lib-menu [data-act="project-delete"]');
        assert(d2.red && d2.clear, "the project menu's Delete is not red words on no fill: " + JSON.stringify(d2));
        await p.keyboard.press("Escape");
        await openLibrary(p, base + "/?project=" + look.project);
        await p.click("#lib-select");
        await tile(p, look.blank).locator(".lib-open").click();
        const d3 = await danger("#lib-chosen-delete");
        assert(d3.red && d3.clear, "the Select bar's Delete is not red words on no fill: " + JSON.stringify(d3));
        await p.click("#lib-select");

        // Recently deleted: the kept days said once, over the list; a row says only when it goes, once that is sooner.
        await openLibrary(p, base + "/?deleted=1");
        await p.locator('#lib-deleted-list [data-act="project-restore"]').first().waitFor();
        await settledShot(p, name("deleted"));
        const binText = await p.locator("#lib-main").innerText();
        assert((await timesIn(p, "#lib-main", "30")) === 1, "Recently deleted says 30 days more than once: " + binText);
        assert((await timesIn(p, "#lib-main", "in Notes")) === 1, "Recently deleted says where a project's notes are more than once: " + binText);
        assert(!binText.includes("Restore puts"), "the line over the list explains Restore, which its button says");
        if (size === "ipad") assert((await headStyle(p, ".lib-bin-h")) === (await headStyle(p, "#lib-go-h")), "Recently deleted's headers differ from Go to: " + (await headStyle(p, ".lib-bin-h")));
        const binContrast = (await p.evaluate(contrastOf, ["#lib-bin-intro", ".lib-bin-row b", ".lib-bin-row .small", ".lib-bin-h"])).filter((c) => c.ratio < 4.5);
        assert(binContrast.length === 0, "text under 4.5:1 in Recently deleted: " + JSON.stringify(binContrast));
        const binSmall = await p.evaluate(smallTargets);
        assert(binSmall.length === 0, "controls under 44 px in Recently deleted: " + binSmall.join("; "));
        const binPrimaries = await p.locator("#lib-main .btn.primary:visible").count();
        assert(binPrimaries <= 1, "Recently deleted has " + binPrimaries + " primary actions");
        // Words for this device only: the Library never says "this computer", nor "your Mac" when the Mac answers.
        const all = await p.locator("#app").innerText();
        assert(!/this computer|your Mac/.test(all), "device-blind words: " + all.match(/.{0,30}(this computer|your Mac).{0,30}/)?.[0]);
        await noSideways(p, size + " " + scheme);
        noErrors(w, "look " + size + " " + scheme);
        await lctx.close();
      });
    }
  }

  await suite.step("library inside ro with the Mac off: notes from the host's log, a new note, its preview in the host's blobs", async () => {
    const state = new HostState();
    state.reachable = false;
    state.entries.push({ order: 1, id: "11111111-1111-4111-8111-111111111111", device: "bWFjLXBhZ2UtZGV2aWNl", seq: 1, time: Date.now() - 60_000, kind: "page.create", payload: { v: 1, page: "away1", title: "On the train" }, mine: false, sent: true });
    const { page: ap, close } = await hostPage(browser, base, state, { viewport: IPAD });
    const w = watchPage(ap);
    await openLibrary(ap, base + "/");
    await tile(ap, "away1").waitFor();
    await ap.click("#lib-new-note");
    await ap.waitForURL(/\?page=/);
    await ap.locator("#ink").waitFor();
    const id = new URL(ap.url()).searchParams.get("page")!;
    assert(state.entries.some((e) => e.kind === "page.create" && (e.payload as { page?: string }).page === id), "the new note is not in the host's log");
    await draw(ap, penLine([80, 200], [520, 260]));
    await eventually("the stroke in the host's log", async () => state.entries.some((e) => e.kind === "stroke.add" && (e.payload as { page?: string }).page === id));
    await openMenu(ap);
    await ap.click("#shell-library");
    await ap.locator(READY).waitFor({ state: "attached" });
    await tile(ap, id).locator(".lib-thumb.shown img").waitFor();
    const roInk = await inkPixels(ap, id);
    assert(roInk > 100, "the preview inside ro looks blank: " + roInk + " ink pixels, " + (await tile(ap, id).locator(".lib-thumb img").evaluate((i: HTMLImageElement) => i.naturalWidth + "x" + i.naturalHeight + " " + i.src.slice(0, 60))));
    await eventually("the preview in the host's log and blobs", async () => {
      const e = state.entries.find((x) => x.kind === "library.thumb" && (x.payload as { of?: string }).of === id);
      return e !== undefined && state.blobs.has((e.payload as { blob: string }).blob);
    }, 10_000);
    await settledShot(ap, join(shots, "applet-library-mac-off.png"));
    // The page reached /api/ only through the host, which failed; nothing was asked of the Mac to show the Library.
    w.take();
    await close();
  });
}

if (import.meta.main) {
  const i = process.argv.indexOf("--shots");
  const shots = i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : await mkdtemp(join(tmpdir(), "lara-library-shots-"));
  const server = await startServer();
  const browser = await webkit.launch({ headless: true });
  const suite = new Runner();
  try {
    await librarySteps(suite, browser, server.base, shots);
  } finally {
    await browser.close();
    await server.stop();
  }
  console.log("screenshots: " + shots);
  console.log(suite.outcomes.length - suite.failed.length + " passed, " + suite.failed.length + " failed");
  process.exit(suite.failed.length === 0 ? 0 : 1);
}
