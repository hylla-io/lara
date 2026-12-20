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
 * (a fake host): the Library from the host's log, a new note, and its preview kept in the host's blobs.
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
    const when = (await tile(page, id).locator(".lib-when").textContent()) ?? "";
    assert(when.includes("Photosynthesis") && when.includes("Notes"), "the row says " + when);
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
