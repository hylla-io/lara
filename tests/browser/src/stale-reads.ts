/**
 * An older answer never takes away what a person did since it was asked for. Each step holds one GET at its answer (the
 * server has read what it holds then; the page does not know it yet), does something and sees the server take it, and
 * then lets the old answer through:
 * - the notebook's sections (one just made, one just removed), its ink (a stroke just undone), its page's name, and the
 *   settings changed while the page was opening;
 * - the Library's notes (two deleted, one after the other) and Settings › Storage and Speech (two choices);
 * - a note deleted for good: its ink and sections on the notebook opened on it, and its row in Recently deleted;
 * - the agent's history on the page, the tutor's answer in the note's sheet, and the tutor's page moved to another place.
 *
 * And what a person did is neither lost nor hidden on its way to the Mac: a section another device deleted goes from the
 * page once a change of it is refused or its convert fails, and the sync mark says that it was not saved; while the pen
 * writes the canvas is read again at most once; two settings go in order, and ones changed with the Mac away go when it
 * is back; a Library row that waits says so, and is sent as the page is left.
 * Every wait is for a state. On one lara-server of its own; no model is called (the tutor's answers are given here).
 */
import type { Browser, Page } from "playwright";
import { assert, countRequests, eventually, noErrors, settle, type Suite, watchPage } from "./harness.ts";
import { chooseTool, closeMenu, draw, openCard, openMenu, openPenRow, pressDot } from "./notebook.ts";
import { startServer } from "./server.ts";
import { penLine } from "./strokes.ts";

const IPAD = { width: 1180, height: 820 };

interface Held {
  /** Holds the next GET of this address at its answer. */
  next(): void;
  /** The server has answered the held one. */
  arrived(): boolean;
  /** Lets it through, and resolves once the page has taken it in, and whatever it asked for after. */
  letGo(): Promise<void>;
  /** Lets it through and holds the next one. */
  passOn(): Promise<void>;
}

/**
 * Holds GETs of one address, one at a time, after the server has answered and before the page hears it. With `given`
 * the answers are given here, and no server is asked.
 */
async function holdGets(page: Page, at: RegExp, given?: (url: URL) => { status: number; contentType: string; body: string }): Promise<Held> {
  let armed = false;
  let arrived = false;
  let open: () => void = () => undefined;
  let gate = Promise.resolve();
  let through: Promise<void> = Promise.resolve();
  await page.route(at, async (route) => {
    const asked = route.request();
    if (asked.method() !== "GET") return route.fallback();
    const answer = given?.(new URL(asked.url()));
    if (!armed) return answer === undefined ? route.fallback() : route.fulfill(answer);
    armed = false;
    // Heard by the page, body and all: fulfil alone only hands it to the browser.
    through = page.waitForEvent("requestfinished", { predicate: (r) => r === asked, timeout: 60_000 }).then(() => undefined);
    const response = answer ?? { response: await route.fetch() };
    arrived = true;
    await gate;
    await route.fulfill(response);
  });
  const hold: Held = {
    next() {
      armed = true;
      arrived = false;
      gate = new Promise((r) => (open = r));
    },
    arrived: () => arrived,
    async letGo() {
      open();
      await through;
      await drawn(page);
    },
    async passOn() {
      const [go, heard] = [open, through];
      hold.next();
      go();
      await heard;
    },
  };
  return hold;
}

/** Holds the next write of this address before the server has it, until let go; every other goes straight through. */
async function holdWrite(page: Page, at: RegExp, method: "PUT" | "POST"): Promise<{ next(): void; held(): boolean; sent(): number; letGo(): void }> {
  let armed = false;
  let held = false;
  let sent = 0;
  let open: () => void = () => undefined;
  let gate = Promise.resolve();
  await page.route(at, async (route) => {
    if (route.request().method() !== method) return route.fallback();
    sent += 1;
    if (armed) {
      armed = false;
      held = true;
      await gate;
    }
    // The page may be gone, and its request with it.
    await route.fallback().catch(() => undefined);
  });
  return {
    next() {
      armed = true;
      held = false;
      gate = new Promise((r) => (open = r));
    },
    held: () => held,
    sent: () => sent,
    letGo: () => open(),
  };
}

type Watch = ReturnType<typeof watchPage>;
/** What the watch saw, but for what the step means to happen. */
function onlyExpected(watch: Watch, expected: RegExp): void {
  const other = watch.take().filter((x) => !expected.test(x));
  assert(other.length === 0, other.join("\n"));
}

/** Runs in every document: counts the requests not answered yet and the answers' bodies not read yet. */
function countReads(): void {
  const w = window as unknown as { readsOut: number };
  w.readsOut = 0;
  const counted = <A extends unknown[], T>(real: (this: unknown, ...a: A) => Promise<T>) =>
    function (this: unknown, ...a: A): Promise<T> {
      w.readsOut += 1;
      return real.apply(this, a).finally(() => void (w.readsOut -= 1));
    };
  window.fetch = counted(window.fetch) as typeof fetch;
  Response.prototype.json = counted(Response.prototype.json);
  Response.prototype.text = counted(Response.prototype.text);
}

/** The page's requests are answered (harness.ts settle), their bodies read, and two frames drawn with nothing asked since. */
async function drawn(page: Page): Promise<void> {
  assert(await settle(page), "the page is still busy");
  await page.waitForFunction(async () => {
    const w = window as unknown as { readsOut: number };
    if (w.readsOut > 0) return false;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return w.readsOut === 0;
  });
}

const getJson = async <T>(page: Page, url: string): Promise<T> => (await (await page.request.get(url)).json()) as T;
const saved = (page: Page): Promise<boolean> => page.evaluate(() => document.getElementById("app")?.dataset.sync === "saved");

/** A text section of the given words, made on the server. */
async function textSection(page: Page, base: string, pg: string, id: string, rect: { x: number; y: number; w: number; h: number }, text: string): Promise<void> {
  const put = await page.request.put(base + "/api/canvas/region", { data: { page: pg, region: { id, rect, strokeIds: [] } } });
  const set = await page.request.post(base + "/api/canvas/region/" + id + "/result", { data: { page: pg, result: { kind: "text", text } } });
  assert(put.ok() && set.ok(), "the section was not made: " + put.status() + ", " + set.status());
}

/** What the sync mark says, on the ≡ button's name. */
const syncSays = async (page: Page): Promise<string> => (await page.getAttribute(".menu-btn", "aria-label")) ?? "";

/** A stroke written on the page, and a section round it that is still ink, made on the server; the page is opened again with it. */
async function inkSection(page: Page, base: string, pg: string, id: string): Promise<void> {
  await draw(page, penLine([320, 420], [520, 440], 12));
  const strokes = async (): Promise<{ id: string }[]> => (await getJson<{ strokes: { id: string }[] }>(page, base + "/api/strokes?page=" + pg)).strokes;
  await eventually("the ink kept", async () => (await strokes()).length === 1 && (await saved(page)));
  const put = await page.request.put(base + "/api/canvas/region", { data: { page: pg, region: { id, rect: { x: 280, y: 380, w: 420, h: 240 }, strokeIds: [(await strokes())[0]!.id] } } });
  assert(put.ok(), "the section was not made: " + put.status());
  await page.reload();
  await page.locator("#ink").waitFor();
  await drawn(page);
  await page.locator(HANDLES).first().waitFor({ state: "attached" });
}

const CANVAS = /\/api\/canvas\?/;
const HANDLES = "#overlay .handle:not(.neat-handle)";

/** Drags the section drawn over (x, y) down a little by hand, which makes the page read its canvas again after. */
async function dragFrom(page: Page, x: number, y: number, dy = 60): Promise<void> {
  await chooseTool(page, "select");
  await draw(page, penLine([x, y], [x, y + dy], 12));
}

export async function staleReadSteps(suite: Suite, browser: Browser): Promise<void> {
  const server = await startServer();
  const base = server.base;
  const run = async (name: string, work: (page: Page, watch: Watch) => Promise<void>): Promise<void> =>
    suite.step("stale answers: " + name, async () => {
      const ctx = await browser.newContext({ viewport: IPAD, hasTouch: true });
      try {
        await ctx.addInitScript(countReads);
        const page = await ctx.newPage();
        const watch = watchPage(page);
        await work(page, watch);
        noErrors(watch, name);
      } finally {
        await ctx.close();
      }
    });
  const notebook = async (page: Page, pg: string): Promise<void> => {
    await page.goto(base + "/?page=" + pg);
    await page.locator("#ink").waitFor();
    await drawn(page);
  };
  const regions = async (page: Page, pg: string): Promise<{ id: string }[]> => (await getJson<{ regions: { id: string }[] }>(page, base + "/api/canvas?page=" + pg)).regions;
  try {
    await run("a section just made stays when a canvas read asked before it arrives", async (page) => {
      const pg = "stale-made";
      await textSection(page, base, pg, "first", { x: 120, y: 160, w: 260, h: 80 }, "The first section");
      await notebook(page, pg);
      await page.locator(HANDLES).waitFor({ state: "attached" });
      await draw(page, penLine([620, 300], [760, 330], 12));
      await eventually("the ink kept", async () => (await getJson<{ strokes: unknown[] }>(page, base + "/api/strokes?page=" + pg)).strokes.length === 1);
      const canvas = await holdGets(page, CANVAS);
      canvas.next();
      await dragFrom(page, 240, 200);
      await eventually("the canvas read held", async () => canvas.arrived());
      await chooseTool(page, "section");
      await draw(page, penLine([600, 270], [790, 370], 16));
      await eventually("the new section stored, and the page told", async () => (await regions(page, pg)).length === 2 && (await saved(page)));
      assert((await page.locator(HANDLES).count()) === 2, "the new section does not show before the old answer");
      await canvas.letGo();
      assert((await page.locator(HANDLES).count()) === 2, "the older answer took the new section off the screen: " + (await page.locator(HANDLES).count()) + " left, the server has " + (await regions(page, pg)).length);
    });

    await run("a section just removed stays removed", async (page) => {
      const pg = "stale-removed";
      await textSection(page, base, pg, "keep", { x: 120, y: 160, w: 260, h: 80 }, "Kept");
      await textSection(page, base, pg, "gone", { x: 600, y: 160, w: 260, h: 80 }, "Removed");
      await notebook(page, pg);
      await eventually("two sections", async () => (await page.locator(HANDLES).count()) === 2);
      const canvas = await holdGets(page, CANVAS);
      canvas.next();
      await dragFrom(page, 240, 200);
      await eventually("the canvas read held", async () => canvas.arrived());
      await openCard(page, "gone");
      await page.click('#card-gone [data-act="remove"]');
      await eventually("the removal stored, and the page told", async () => (await regions(page, pg)).length === 1 && (await saved(page)));
      assert((await page.locator(HANDLES).count()) === 1, "the removed section still shows");
      await canvas.letGo();
      assert((await page.locator(HANDLES).count()) === 1, "the older answer brought the removed section back");
    });

    await run("a stroke just undone stays undone when an ink read asked before it arrives", async (page) => {
      const pg = "stale-ink";
      await notebook(page, pg);
      const strokes = async (): Promise<number> => (await getJson<{ strokes: unknown[] }>(page, base + "/api/strokes?page=" + pg)).strokes.length;
      await draw(page, penLine([300, 300], [500, 330], 12));
      await eventually("the ink kept", async () => (await strokes()) === 1 && (await saved(page)));
      const ink = await holdGets(page, /\/api\/strokes\?/);
      ink.next();
      await page.evaluate(() => void dispatchEvent(new Event("online")));
      await eventually("the ink read held", async () => ink.arrived());
      await page.focus("#ink");
      await page.keyboard.press("Control+z");
      await eventually("the undo stored, and the page told", async () => (await strokes()) === 0 && (await saved(page)));
      await eventually("the page shows none", async () => ((await page.getAttribute("#ink", "aria-label")) ?? "").startsWith("Canvas, 0 strokes"));
      await ink.letGo();
      const label = (await page.getAttribute("#ink", "aria-label")) ?? "";
      assert(label.startsWith("Canvas, 0 strokes"), "the older answer brought the undone stroke back: " + label);
    });

    await run("a page renamed while its list was being read keeps its new name", async (page) => {
      const pg = (await (await page.request.post(base + "/api/pages", { data: { title: "Before" } })).json()) as { page: { id: string } };
      const pages = await holdGets(page, /\/api\/pages$/);
      pages.next();
      await page.goto(base + "/?page=" + pg.page.id);
      await page.locator("#ink").waitFor();
      await eventually("the list held", async () => pages.arrived());
      await openMenu(page);
      await page.click("#page-rename");
      await page.fill("#rename-input", "After");
      await page.keyboard.press("Enter");
      await eventually("the new name shown", async () => (await page.title()) === "Lära: After");
      await pages.letGo();
      assert((await page.title()) === "Lära: After", "the older list brought the old name back: " + (await page.title()));
    });

    await run("a setting changed while the notebook was opening is kept, and reaches the Mac", async (page) => {
      const settings = await holdGets(page, /\/api\/settings$/);
      settings.next();
      await page.goto(base + "/?page=stale-settings");
      await page.locator("#ink").waitFor();
      await eventually("the settings held", async () => settings.arrived());
      await openPenRow(page);
      await page.selectOption("#ink-level", "full");
      await settings.letGo();
      assert((await page.inputValue("#ink-level")) === "full", "the older settings put the level back to " + (await page.inputValue("#ink-level")));
      await eventually("the Mac has the level", async () => (await getJson<{ ink: { level: string } }>(page, base + "/api/settings")).ink.level === "full");
      await closeMenu(page);
    });

    await run("Library: two notes deleted one after the other both stay gone", async (page) => {
      const make = async (title: string): Promise<string> => ((await (await page.request.post(base + "/api/pages", { data: { title } })).json()) as { page: { id: string } }).page.id;
      const [a, b] = [await make("Delete me first"), await make("Delete me next")];
      await page.goto(base + "/");
      await page.locator('html[data-library-ready="true"]').waitFor({ state: "attached" });
      const tile = (id: string) => page.locator('[data-note="' + id + '"]');
      const pages = await holdGets(page, /\/api\/pages$/);
      pages.next();
      await page.focus('[data-open="' + a + '"]');
      await page.keyboard.press("Delete");
      await eventually("the list after the first delete held", async () => pages.arrived());
      await page.focus('[data-open="' + b + '"]');
      await page.keyboard.press("Delete");
      await tile(b).waitFor({ state: "detached" });
      await pages.letGo();
      assert((await tile(a).count()) === 0 && (await tile(b).count()) === 0, "the older list brought a deleted note back: " + (await tile(a).count()) + ", " + (await tile(b).count()));
    });

    await run("a note deleted for good while the notebook opens on it: its ink and sections, read before that, show nothing and leave nothing here", async (page) => {
      const pg = "stale-purged";
      // Written elsewhere: this browser holds none of it.
      const other = await browser.newContext({ viewport: IPAD, hasTouch: true });
      const writer = await other.newPage();
      await writer.goto(base + "/?page=" + pg);
      await writer.locator("#ink").waitFor();
      await draw(writer, penLine([300, 420], [500, 440], 12));
      await textSection(writer, base, pg, "words", { x: 120, y: 160, w: 260, h: 80 }, "Written before");
      const strokes = async (): Promise<number> => (await getJson<{ strokes: unknown[] }>(writer, base + "/api/strokes?page=" + pg)).strokes.length;
      await eventually("the ink kept", async () => (await strokes()) === 1 && (await saved(writer)));
      await writer.goto("about:blank");
      const [ink, canvas] = [await holdGets(page, /\/api\/strokes\?/), await holdGets(page, CANVAS)];
      ink.next();
      canvas.next();
      // The list of pages is asked for only once the note is gone.
      let list: () => void = () => undefined;
      const gone = new Promise<void>((r) => (list = r));
      await page.route(/\/api\/pages$/, async (route) => {
        await gone;
        await route.fallback();
      });
      await page.goto(base + "/?page=" + pg);
      await page.locator("#ink").waitFor();
      await eventually("its ink and its sections read, and held", async () => ink.arrived() && canvas.arrived());
      for (const act of ["remove", "purge"]) assert((await page.request.post(base + "/api/pages/" + pg + "/" + act, { data: {}, headers: { Origin: base } })).ok(), act + " was refused");
      list();
      await page.locator("#page-gone", { hasText: "This page was deleted for good." }).waitFor({ state: "visible" });
      await eventually("cleared here", () => page.evaluate((id) => (localStorage.getItem("lara.purged") ?? "").includes(id), pg));
      await ink.passOn();
      await canvas.letGo();
      const label = (await page.getAttribute("#ink", "aria-label")) ?? "";
      assert(label.startsWith("Canvas, 0 strokes"), "the older ink shows under the banner: " + label);
      assert((await page.locator(HANDLES).count()) === 0, "the older sections show under the banner");
      const kept = await page.evaluate(
        (id) =>
          new Promise<string[]>((resolve, reject) => {
            const open = indexedDB.open("lara-canvas", 1);
            open.onerror = () => reject(new Error("the store does not open"));
            open.onsuccess = () => {
              const tx = open.result.transaction(["ink", "meta"], "readonly");
              const pages = tx.objectStore("ink").getAll();
              const meta = tx.objectStore("meta").getAllKeys();
              tx.oncomplete = () => {
                open.result.close();
                resolve([...pages.result.map((x: { page: string }) => "ink:" + x.page), ...meta.result.map(String), ...Object.keys(localStorage)].filter((k) => k.includes(id)));
              };
            };
          }),
        pg,
      );
      assert(kept.length === 0, "kept of a note deleted for good: " + kept.join(", "));
      await other.close();
    });

    await run("Library: a note deleted for good stays gone when Recently deleted read before it arrives", async (page) => {
      const make = async (title: string): Promise<string> => {
        const id = ((await (await page.request.post(base + "/api/pages", { data: { title } })).json()) as { page: { id: string } }).page.id;
        assert((await page.request.post(base + "/api/pages/" + id + "/remove", { data: {}, headers: { Origin: base } })).ok(), "not deleted");
        return id;
      };
      await make("Bring me back");
      const gone = await make("Gone for good");
      await page.goto(base + "/?deleted=1");
      await page.locator('html[data-library-ready="true"]').waitFor({ state: "attached" });
      await drawn(page);
      const row = (what: string) => page.locator('#lib-deleted-list [aria-label="' + what + '"]');
      const pages = await holdGets(page, /\/api\/pages$/);
      pages.next();
      await row("Restore Bring me back").click();
      await eventually("the list after the restore held", async () => pages.arrived());
      await row("Options for Gone for good").click();
      await page.click('#lib-menu [data-act="purge"]');
      await page.locator('#lib-menu[data-settled="true"]').waitFor();
      await page.click('#lib-menu [data-act="purge-yes"]');
      await row("Restore Gone for good").waitFor({ state: "detached" });
      await pages.letGo();
      assert((await row("Restore Gone for good").count()) === 0, "the older list brought the row back");
      assert(await page.evaluate((id) => (localStorage.getItem("lara.purged") ?? "").includes(id), gone), "what this browser kept of the note was not cleared");
    });

    await run("Storage: the second of two choices stands", async (page) => {
      await page.goto(base + "/settings.html");
      await eventually("the choice read", async () => (await page.locator("#storage-kept").isVisible()) && (await page.inputValue("#ink-original")) === "30d");
      await drawn(page);
      const options = await page.locator("#ink-original option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
      const longer = options.slice(options.indexOf("30d") + 1);
      assert(longer.length >= 2, "too few longer choices: " + options.join(", "));
      const settings = await holdGets(page, /\/api\/settings$/);
      settings.next();
      const mac = async (): Promise<string | undefined> => (await getJson<{ ink: { original?: string } }>(page, base + "/api/settings")).ink.original;
      await page.selectOption("#ink-original", longer[0]!);
      await eventually("the read after the first choice held", async () => settings.arrived());
      assert((await mac()) === longer[0], "the first choice was not kept");
      await page.selectOption("#ink-original", longer[1]!);
      await eventually("the second choice stored", async () => (await mac()) === longer[1]);
      await settings.letGo();
      assert((await page.inputValue("#ink-original")) === longer[1], "the older settings put the choice back to " + (await page.inputValue("#ink-original")));
    });

    await run("Speech: the second of two choices stands, and the first is not lost", async (page) => {
      await page.goto(base + "/settings.html");
      await page.locator("#speech-more > summary").click();
      await drawn(page);
      const speech = await holdGets(page, /\/api\/speech$/);
      speech.next();
      const mac = async (): Promise<{ language?: string; maxSeconds: number }> => (await getJson<{ settings: { language?: string; maxSeconds: number } }>(page, base + "/api/speech")).settings;
      const length = (await mac()).maxSeconds === 60 ? "120" : "60";
      await page.selectOption("#speech-lang", "en");
      await eventually("the read after the first choice held", async () => speech.arrived());
      await page.selectOption("#speech-len", length);
      await eventually("the second choice stored", async () => String((await mac()).maxSeconds) === length);
      await speech.letGo();
      const now = await mac();
      assert((await page.inputValue("#speech-len")) === length, "the older answer put the length back to " + (await page.inputValue("#speech-len")));
      assert(now.language === "en" && (await page.inputValue("#speech-lang")) === "en", "the first choice was lost: the Mac has " + JSON.stringify(now.language) + ", the page shows " + (await page.inputValue("#speech-lang")));
    });

    await run("the agent's history keeps the newest change", async (page) => {
      const pg = "stale-agent";
      await textSection(page, base, pg, "one", { x: 120, y: 160, w: 220, h: 70 }, "One");
      await textSection(page, base, pg, "two", { x: 120, y: 420, w: 220, h: 70 }, "Two");
      await notebook(page, pg);
      const agent = await holdGets(page, /\/api\/agent\?/);
      const rows = (): Promise<number> => page.locator("#agent-history li").count();
      agent.next();
      await dragFrom(page, 220, 195);
      await eventually("the agent's state held", async () => agent.arrived());
      // The second change's own read passes the held one.
      const second = page.waitForResponse((r) => r.url().includes("/api/agent?"));
      await dragFrom(page, 220, 455);
      await (await second).finished();
      await agent.letGo();
      // Opened with its own read held, the sheet shows what the page holds now.
      agent.next();
      await openMenu(page);
      await page.click("#agent-open");
      await page.locator("#agent-sheet:visible, #note-tutor:visible").first().waitFor();
      if (await page.locator("#note-tutor").isVisible()) await page.click("#tutor-mode-do");
      await page.locator("#agent-sheet").waitFor({ state: "visible" });
      await eventually("the sheet's read held", async () => agent.arrived());
      const shown = await rows();
      await agent.letGo();
      assert(shown === (await rows()) && shown >= 2, "the page held an older history: " + shown + " rows, not " + (await rows()));
    });

    const state = (turns: unknown[]) => ({ status: 200, contentType: "application/json", body: JSON.stringify({ v: 1, on: true, reason: null, turns }) });
    const turn = (question: string, text: string) => ({ question, blocks: [{ kind: "text", text }], hintLevel: 0, gaveAnswer: false });
    const TUTOR = /\/api\/tutor(\?.*)?$/;

    await run("the tutor's answer in a note's sheet stays when the talk read before it arrives", async (page) => {
      const pg = "stale-note";
      await textSection(page, base, pg, "ask", { x: 120, y: 160, w: 260, h: 80 }, "The mean of the sample");
      const talk = await holdGets(page, TUTOR, () => state([]));
      await page.route("**/api/tutor/ask", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ on: true, hintLevel: 0, gaveAnswer: false, blocks: [{ kind: "text", text: "Add them and divide." }] }) }));
      await notebook(page, pg);
      const open = async (): Promise<void> => {
        await openCard(page, "ask");
        await page.click('#card-ask [data-act="ask"]');
        await page.locator("#note-tutor form textarea").waitFor({ state: "visible" });
      };
      await open();
      await drawn(page);
      await page.locator("#note-tutor .nt-head button").last().click();
      await page.locator("#note-tutor").waitFor({ state: "hidden" });
      talk.next();
      await open();
      await eventually("the talk's read held", async () => talk.arrived());
      await page.fill("#note-tutor form textarea", "How is it found?");
      await page.keyboard.press("Enter");
      const answer = page.locator("#note-tutor .msg.tutor", { hasText: "Add them and divide." });
      await answer.waitFor();
      await talk.letGo();
      assert((await answer.count()) === 1, "the older talk took the answer off the screen");
    });

    await run("the tutor's page shows the talk of the place it is at", async (page) => {
      const talk = await holdGets(page, TUTOR, (url) => state(url.searchParams.get("concept") === "c/one" ? [turn("One?", "The talk of one.")] : [turn("Two?", "The talk of two.")]));
      await page.goto(base + "/tutor.html#concept=c%2Fzero");
      await page.locator(".msg.tutor").waitFor();
      await drawn(page);
      talk.next();
      await page.evaluate(() => void (location.hash = "#concept=c%2Fone"));
      await eventually("the first place's talk held", async () => talk.arrived());
      const second = page.waitForResponse((r) => r.url().includes("concept=c%2Ftwo"));
      await page.evaluate(() => void (location.hash = "#concept=c%2Ftwo"));
      await (await second).finished();
      // Drawn too, once the page has its names (the first talk's names came before): only then does the older answer go.
      await page.waitForFunction(() => (window as unknown as { readsOut: number }).readsOut === 1);
      await page.locator(".msg.tutor", { hasText: "The talk of two." }).waitFor();
      await talk.letGo();
      assert((await page.locator(".msg.tutor", { hasText: "The talk of two." }).count()) === 1 && (await page.locator(".msg.tutor", { hasText: "The talk of one." }).count()) === 0, "the talk of the place left is shown under the new one");
    });

    await run("a section another device deleted goes once a change of it here is refused, and the mark says what was not saved", async (page, watch) => {
      const pg = "stale-refused";
      await notebook(page, pg);
      await inkSection(page, base, pg, "gone");
      // Another device deletes it; the pen writes on in it here.
      assert((await page.request.delete(base + "/api/canvas/region/gone?page=" + pg)).ok(), "the section was not deleted");
      await chooseTool(page, "pen");
      await draw(page, penLine([330, 500], [500, 520], 12));
      await page.locator("#refused-actions").waitFor({ state: "visible" });
      await eventually("the deleted section gone from the page", async () => (await page.locator(HANDLES).count()) === 0);
      await eventually("the mark says what was not saved", async () => (await syncSays(page)).includes("1 change was not saved"));
      assert(!(await syncSays(page)).includes("All saved"), "the mark says all saved: " + (await syncSays(page)));
      await page.click("#refused-dismiss");
      await eventually("all saved once dismissed", async () => (await syncSays(page)).includes("All saved"));
      onlyExpected(watch, /409/);
    });

    await run("a section another device deleted goes once its convert has failed", async (page, watch) => {
      const pg = "stale-convert";
      await notebook(page, pg);
      await inkSection(page, base, pg, "gone");
      await pressDot(page, HANDLES);
      await page.click('#region-menu [data-want="image"]');
      assert((await page.request.delete(base + "/api/canvas/region/gone?page=" + pg)).ok(), "the section was not deleted");
      await page.click('#region-menu [data-act="convert"]');
      await eventually("the deleted section gone from the page", async () => (await page.locator(HANDLES).count()) === 0);
      onlyExpected(watch, /40[49]/);
    });

    await run("while the pen writes in a section the canvas is read again once; the rest waits until it has stopped", async (page) => {
      const pg = "stale-writing";
      await textSection(page, base, pg, "mover", { x: 120, y: 160, w: 260, h: 80 }, "Moved");
      await notebook(page, pg);
      await inkSection(page, base, pg, "ink");
      const joined = async (): Promise<number> => (await getJson<{ regions: { id: string; strokeIds: string[] }[] }>(page, base + "/api/canvas?page=" + pg)).regions.find((r) => r.id === "ink")!.strokeIds.length;
      const write = async (n: number): Promise<void> => {
        await draw(page, penLine([330, 440 + n * 30], [500, 450 + n * 30], 12));
        await eventually("stroke " + n + " in the section on the Mac, and the page told", async () => (await joined()) === n + 1 && (await saved(page)));
      };
      const canvas = await holdGets(page, CANVAS);
      const reads = countRequests(page, (r) => r.method() === "GET" && CANVAS.test(r.url()));
      canvas.next();
      await dragFrom(page, 240, 200);
      await eventually("the canvas read held", async () => canvas.arrived());
      await chooseTool(page, "pen");
      await write(1);
      await canvas.passOn();
      await eventually("read again at once, and held", async () => canvas.arrived());
      await write(2);
      // Another device's section, which neither answer has; and the pen is down as the second one arrives.
      await textSection(page, base, pg, "theirs", { x: 720, y: 160, w: 260, h: 80 }, "Theirs");
      const pen = (type: string, x: number, buttons: number): Promise<void> =>
        page.evaluate(
          (e) => {
            const ink = document.querySelector("#ink")!;
            const o = ink.getBoundingClientRect();
            ink.dispatchEvent(new PointerEvent(e.type, { bubbles: true, cancelable: true, composed: true, pointerId: 901, pointerType: "pen", isPrimary: true, button: e.type === "pointermove" ? -1 : 0, buttons: e.buttons, pressure: e.buttons ? 0.5 : 0, clientX: o.left + e.x, clientY: o.top + 540 }));
          },
          { type, x, buttons },
        );
      await pen("pointerdown", 340, 1);
      await pen("pointermove", 400, 1);
      await canvas.letGo();
      assert(reads.started() === 2, "the canvas was read " + reads.started() + " times while the pen was down");
      await pen("pointermove", 460, 1);
      await pen("pointerup", 460, 0);
      await eventually("read once the pen has rested", async () => reads.started() === 3, 15_000);
      await eventually("the page shows all three sections", async () => (await page.locator(HANDLES).count()) === 3);
      await drawn(page);
      assert(reads.started() === 3 && (await joined()) === 4, "read " + reads.started() + " times; the section holds " + (await joined()));
      reads.stop();
    });

    const macLevel = async (page: Page): Promise<string> => (await getJson<{ ink: { level: string } }>(page, base + "/api/settings")).ink.level;

    await run("two quick changes of one setting reach the Mac in order", async (page) => {
      const puts = await holdWrite(page, /\/api\/settings$/, "PUT");
      await notebook(page, "stale-order");
      await openPenRow(page);
      puts.next();
      await page.selectOption("#ink-level", "default");
      await eventually("the first change on its way", async () => puts.held());
      await page.selectOption("#ink-level", "least");
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const early = puts.sent();
      puts.letGo();
      await eventually("both sent", async () => puts.sent() === 2);
      await drawn(page);
      assert(early === 1, "the second change was sent before the first was answered");
      assert((await macLevel(page)) === "least" && (await page.inputValue("#ink-level")) === "least", "the Mac has " + (await macLevel(page)));
    });

    await run("a setting changed with the Mac away is sent once when it is back", async (page, watch) => {
      let away = true;
      await page.route(/\/api\/settings$/, (route) => (away ? route.abort() : route.fallback()));
      const puts = countRequests(page, (r) => r.method() === "PUT" && r.url().endsWith("/api/settings"));
      await notebook(page, "stale-away");
      await openPenRow(page);
      await page.selectOption("#ink-level", "full");
      assert(puts.started() === 0 && (await macLevel(page)) !== "full", "it was sent with the Mac away");
      onlyExpected(watch, /\/api\/settings|Load failed|Failed to load resource/);
      away = false;
      const online = (): Promise<void> => page.evaluate(() => void dispatchEvent(new Event("online")));
      await online();
      await eventually("the Mac has it", async () => (await macLevel(page)) === "full");
      await online();
      await drawn(page);
      assert(puts.started() === 1 && (await page.inputValue("#ink-level")) === "full", "sent " + puts.started() + " times; the page shows " + (await page.inputValue("#ink-level")));
    });

    const note = async (page: Page, title: string): Promise<string> => ((await (await page.request.post(base + "/api/pages", { data: { title } })).json()) as { page: { id: string } }).page.id;
    const tile = (page: Page, id: string) => page.locator('[data-note="' + id + '"]');
    const act = async (page: Page, id: string, what: string): Promise<void> => {
      await tile(page, id).locator(".lib-more").click();
      await page.click('#lib-menu [data-act="' + what + '"]');
    };
    const library = async (page: Page): Promise<void> => {
      await page.goto(base + "/");
      await page.locator('html[data-library-ready="true"]').waitFor({ state: "attached" });
      await drawn(page);
    };
    const pins = async (page: Page): Promise<string[]> => (await getJson<{ pins: string[] }>(page, base + "/api/library")).pins;

    await run("Library: a pin behind one the Mac does not answer says that it waits, and is sent as the page is left", async (page, watch) => {
      const [hung, behind] = [await note(page, "Hangs"), await note(page, "Behind it")];
      // The first pin gets no answer, in the page itself: a last send of a page that goes must meet no route of the test's.
      await page.addInitScript(() => {
        const real = window.fetch;
        let hung = false;
        window.fetch = ((...a: Parameters<typeof fetch>) => {
          if (hung || !String(a[0]).endsWith("/api/library/pin")) return real(...a);
          hung = true;
          return new Promise(() => undefined);
        }) as typeof fetch;
      });
      await library(page);
      await act(page, hung, "pin");
      await act(page, behind, "pin");
      await tile(page, behind).locator(".lib-when", { hasText: "Waiting for your Mac" }).waitFor();
      assert((await tile(page, behind).locator("a").getAttribute("aria-description")) === "Waiting for your Mac", "the row does not say so to a screen reader");
      assert(!(await pins(page)).includes(behind), "the second pin did not wait");
      await tile(page, behind).locator("a").click();
      await page.locator("#ink").waitFor();
      await eventually("the pin that waited kept", async () => (await pins(page)).includes(behind));
      await drawn(page);
      onlyExpected(watch, /POST .*\/api\/library\/pin cancelled/);
    });

    await run("Library: rows that waited say what they said once their turn is over", async (page) => {
      const [first, second] = [await note(page, "Pinned first"), await note(page, "Pinned second")];
      const posts = await holdWrite(page, /\/api\/library\/pin$/, "POST");
      await library(page);
      posts.next();
      await act(page, first, "pin");
      await eventually("the first pin on its way", async () => posts.held());
      await act(page, second, "pin");
      await tile(page, second).locator(".lib-when", { hasText: "Waiting for your Mac" }).waitFor();
      posts.letGo();
      await eventually("both pinned", async () => (await page.locator(".lib-tile.pinned").count()) >= 2 && (await pins(page)).includes(second));
      await drawn(page);
      assert((await page.locator(".lib-when", { hasText: "Waiting" }).count()) === 0 && (await page.locator("[data-waits]").count()) === 0, "a row still says that it waits");
    });

    await run("Library: a whole load answered after a list of the notes still brings what another device pinned", async (page) => {
      const [copied, deleted, pinned] = [await note(page, "Copied"), await note(page, "Deleted"), await note(page, "Pinned elsewhere")];
      await library(page);
      const shelf = await holdGets(page, /\/api\/library$/);
      assert((await page.request.post(base + "/api/library/pin", { data: { of: pinned, pinned: true } })).ok(), "not pinned");
      shelf.next();
      await act(page, copied, "duplicate");
      await eventually("the whole load held", async () => shelf.arrived());
      await page.focus('[data-open="' + deleted + '"]');
      await page.keyboard.press("Delete");
      await tile(page, deleted).waitFor({ state: "detached" });
      await shelf.letGo();
      assert((await page.locator('.lib-tile.pinned[data-note="' + pinned + '"]').count()) === 1, "the whole load was thrown away: the other device's pin does not show");
      assert((await tile(page, deleted).count()) === 0, "the deleted note is back");
    });

    await run("Speech: two quick choices, the second made before the Mac has the first, are both kept", async (page) => {
      const puts = await holdWrite(page, /\/api\/speech\/settings$/, "PUT");
      await page.goto(base + "/settings.html");
      await page.locator("#speech-more > summary").click();
      await drawn(page);
      const mac = async (): Promise<{ language?: string; maxSeconds: number }> => (await getJson<{ settings: { language?: string; maxSeconds: number } }>(page, base + "/api/speech")).settings;
      const length = (await mac()).maxSeconds === 300 ? "120" : "300";
      puts.next();
      await page.selectOption("#speech-lang", "sv");
      await eventually("the first choice on its way", async () => puts.held());
      await page.selectOption("#speech-len", length);
      puts.letGo();
      await eventually("both sent", async () => puts.sent() === 2);
      await drawn(page);
      const now = await mac();
      assert(now.language === "sv" && String(now.maxSeconds) === length, "the Mac has " + JSON.stringify(now));
      assert((await page.inputValue("#speech-lang")) === "sv" && (await page.inputValue("#speech-len")) === length, "the page shows " + (await page.inputValue("#speech-lang")) + ", " + (await page.inputValue("#speech-len")));
    });

    for (const answered of [true, false]) {
      await run("the tutor's page, moved to another place while a question is out: " + (answered ? "its answer empties the box" : "its failure is said, and the question kept"), async (page, watch) => {
        await holdGets(page, TUTOR, (url) => state([turn("Asked before?", url.searchParams.get("concept") === "c/there" ? "The talk there." : "The talk here.")]));
        let arrived = false;
        let open: () => void = () => undefined;
        const gate = new Promise<void>((r) => (open = r));
        await page.route("**/api/tutor/ask", async (route) => {
          arrived = true;
          await gate;
          await route.fulfill(answered ? { status: 200, contentType: "application/json", body: JSON.stringify({ on: true, hintLevel: 0, gaveAnswer: false, blocks: [{ kind: "text", text: "Late." }] }) } : { status: 500, contentType: "application/json", body: "{}" });
        });
        await page.goto(base + "/tutor.html#concept=c%2Fhere");
        await page.locator(".msg.tutor", { hasText: "The talk here." }).waitFor();
        await drawn(page);
        await page.fill("#q", "Why is it so?");
        await page.keyboard.press("Enter");
        await eventually("the question out", async () => arrived);
        await page.evaluate(() => void (location.hash = "#concept=c%2Fthere"));
        await page.locator(".msg.tutor", { hasText: "The talk there." }).waitFor();
        open();
        await drawn(page);
        await page.locator('#ask[aria-disabled="false"]').waitFor();
        await drawn(page);
        const box = await page.inputValue("#q");
        if (answered) assert(box === "" && (await page.locator("#off").isHidden()), "the answered question stays in the box: " + box);
        else {
          assert(await page.locator('#off[role="alert"]').isVisible(), "nothing says that the question was not answered");
          assert(box === "Why is it so?", "the question is lost: " + box);
          onlyExpected(watch, /500/);
        }
        assert((await page.locator(".msg.tutor", { hasText: "The talk there." }).count()) === 1 && (await page.locator(".msg.tutor", { hasText: "Late." }).count()) === 0, "the page does not show the talk of the place it is at");
      });
    }
  } finally {
    await server.stop();
  }
}
