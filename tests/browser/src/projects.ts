/**
 * Projects, kept in the Library and named in the notebook, on the suite's server, at iPad (1180x820) and phone
 * (390x844), light and dark: the chip under the page's name in ≡ leads to the note's project in the Library; New
 * project there; the note moved into it with Undo, and the chip and the tutor's tag then name it; a project's
 * options rename it and give it a colour and an icon; New page in a note lands in that note's project; archive and
 * back; delete keeps the notes, with Undo, and the project waits under Recently deleted with Restore. Then the
 * Explainers list narrowed to a project under View, and an explainer made from a page shows its project as a quiet
 * tag. Every check reads the server's answer, not only the screen. No console error, nothing scrolls sideways, every
 * control reached by the keyboard with a name.
 */

import { shotsDir } from "./test-tmp.ts";
import { join } from "node:path";
import { type Browser, type Page, webkit } from "playwright";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { checkKeyboard } from "./keyboard.ts";
import { closeMenu, openMenu, PANEL } from "./notebook.ts";
import { FAKE_EXPLAINER } from "./explainers.ts";
import { startServer } from "./server.ts";
import { Suite as Runner } from "./harness.ts";
import { archiveProject, bringBack, entryBody, makeProject, movePage, parseEntryReply, parseProjects, type ProjectsState } from "../../../apps/lara-sida/src/projects-data.ts";

const SIZES = [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const;

interface ProjectsAnswer {
  projects: { id: string; name: string; colour?: string; icon?: string; archived?: true }[];
  removed: { id: string; name: string }[];
  items: Record<string, string>;
}

const projects = async (page: Page, base: string): Promise<ProjectsAnswer> => (await (await page.request.get(base + "/api/projects")).json()) as ProjectsAnswer;
const idOf = async (page: Page, base: string, name: string): Promise<string | undefined> => (await projects(page, base)).projects.find((p) => p.name === name)?.id;
const noSideways = async (page: Page, where: string): Promise<void> => {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert(over === 0, where + ": the page scrolls sideways by " + over + " px");
};

/** A page the server knows (made by POST /api/pages, as New page makes one), opened; its id. */
async function madePage(page: Page, base: string, title: string): Promise<string> {
  const made = await page.request.post(base + "/api/pages", { headers: { Origin: base, "Content-Type": "application/json" }, data: JSON.stringify({ title }) });
  assert(made.status() === 200, "the page was not made: " + made.status());
  return ((await made.json()) as { page: { id: string } }).page.id;
}

/** Posts one pärm entry, as the menu does; the new view. */
async function post(page: Page, base: string, w: Parameters<typeof entryBody>[0]): Promise<{ id: string; state: ProjectsState }> {
  const res = await page.request.post(base + "/api/projects/entry", { headers: { Origin: base, "Content-Type": "application/json" }, data: entryBody(w) });
  const got = res.status() === 200 ? parseEntryReply(await res.json()) : null;
  assert(got !== null, "the projects entry was not taken: " + res.status());
  return got;
}

/**
 * The project named so, in the list (made, brought back from Recently deleted, or out of the archive, as
 * needed), holding the page when one is given; its id. A step that needs it does not lean on what the step
 * before it left behind.
 */
export async function ensureProject(page: Page, base: string, name: string, holding?: string): Promise<string> {
  const read = async (): Promise<ProjectsState> => {
    const s = parseProjects(await (await page.request.get(base + "/api/projects")).json());
    assert(s !== null, "GET /api/projects did not answer a view");
    return s;
  };
  let s = await read();
  let p = s.view.projects.find((x) => x.name === name);
  const gone = s.view.removed.find((x) => x.name === name);
  if (p === undefined && gone !== undefined) s = (await post(page, base, bringBack(s, gone.id))).state;
  else if (p === undefined) s = (await post(page, base, makeProject(s, name)!)).state;
  p = s.view.projects.find((x) => x.name === name);
  assert(p !== undefined, "the project " + name + " could not be made ready");
  if (p.archived === true) s = (await post(page, base, archiveProject(s, p.id, false))).state;
  if (holding !== undefined && (await projects(page, base)).items["page:" + holding] !== p.id) await post(page, base, movePage(s, holding, p.id));
  return p.id;
}

async function fresh(page: Page, base: string, pageId: string): Promise<void> {
  await page.goto(base + "/?page=" + pageId);
  await page.waitForLoadState("networkidle");
  await page.locator("#ink").waitFor();
}

/** Waits until nothing on the page is moving, so a screenshot shows the state, not a frame of a transition. */
async function still(page: Page): Promise<void> {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
}

const READY = "html[data-library-ready]";

/** The Library at an address, ready; a Library still drawing previews is left only once it is quiet. */
async function openLibrary(page: Page, url: string): Promise<void> {
  await libraryQuiet(page);
  await page.goto(url);
  await page.locator(READY).waitFor({ state: "attached" });
}

/** A Library is left only once quiet: no preview being drawn or kept, none being fetched (their requests would be cancelled). */
async function libraryQuiet(page: Page): Promise<void> {
  await page.locator("html[data-library-drawing]").waitFor({ state: "detached" });
}

/** A project's options in the Library's side column, as a right click (or a long press) opens them; then one of them. */
async function projectOption(page: Page, id: string, act: string): Promise<void> {
  await page.locator('#lib-side [data-place="' + id + '"]').click({ button: "right" });
  await page.locator("#lib-menu:not([hidden])").waitFor();
  await page.click('#lib-menu [data-act="' + act + '"]');
}

export async function projectSteps(suite: Suite, browser: Browser, base: string, shots: string): Promise<void> {
  for (const [name, viewport] of SIZES) {
    const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2, colorScheme: "light" });
    const page = await ctx.newPage();
    const watch = watchPage(page);
    let pg = "";
    const math = "Math " + name;

    await suite.step("projects (" + name + "): the chip leads to the note's project in the Library; a new project; the note moved with Undo", async () => {
      pg = await madePage(page, base, "Projects " + name);
      await fresh(page, base, pg);
      await openMenu(page);
      await page.locator("#project-chip").waitFor({ state: "visible" });
      assert(((await page.textContent("#project-chip")) ?? "").includes("Notes"), "the chip does not say Notes before any project");
      assert((await page.getAttribute("#project-chip", "href")) === "/?project=notes&from=" + pg, "the chip leads to " + (await page.getAttribute("#project-chip", "href")));
      await page.click("#project-chip");
      await page.locator(READY).waitFor({ state: "attached" });
      assert((await page.textContent("#lib-title")) === "Notes", "the chip opened " + (await page.textContent("#lib-title")));
      await page.locator('.lib-tile[data-note="' + pg + '"]').waitFor();
      await eventually("the focus on the note come from", async () => page.evaluate((id) => document.activeElement?.closest("[data-note]")?.getAttribute("data-note") === id, pg));
      await page.locator("html[data-library-drawing]").waitFor({ state: "detached" });
      await still(page);
      await page.screenshot({ path: join(shots, name + "-projects-first.png") });
      // New project, from the side column (the phone's first screen).
      await openLibrary(page, base + "/");
      await page.click("#lib-project-new");
      await page.fill("#lib-project-name", "  " + math + "  ");
      await page.press("#lib-project-name", "Enter");
      await eventually("the new project in view", async () => (await page.textContent("#lib-title")) === math);
      const id = await idOf(page, base, math);
      assert(id !== undefined, "the new project is not on the server");
      // The note moved into it from its options, then Undo, then again.
      await openLibrary(page, base + "/?project=notes");
      const tile = page.locator('.lib-tile[data-note="' + pg + '"]');
      await tile.locator(".lib-more").click();
      await page.click('#lib-menu [data-act="move"]');
      await page.locator('#lib-menu [data-act="move-to"][data-to="' + id + '"]').waitFor();
      assert((await page.locator('#lib-menu [data-act="move-to"][data-to="notes"]').count()) === 0, "the note's own project is offered as a move");
      await still(page);
      await page.screenshot({ path: join(shots, name + "-projects-move.png") });
      await page.click('#lib-menu [data-act="move-to"][data-to="' + id + '"]');
      await eventually("the note is in the project", async () => (await projects(page, base)).items["page:" + pg] === id);
      await page.click('#lib-toast [data-act="undo-move"]');
      await eventually("Undo puts it back in Notes", async () => (await projects(page, base)).items["page:" + pg] === "notes");
      await tile.waitFor();
      await tile.locator(".lib-more").click();
      await page.click('#lib-menu [data-act="move"]');
      await page.click('#lib-menu [data-act="move-to"][data-to="' + id + '"]');
      await eventually("moved again", async () => (await projects(page, base)).items["page:" + pg] === id);
      await tile.waitFor({ state: "detached" });
      // In the note, the chip names its project, and a tutor talk about it shows it as a quiet tag.
      await libraryQuiet(page);
      await fresh(page, base, pg);
      await openMenu(page);
      await eventually("the chip names the note's project", async () => ((await page.textContent("#project-chip")) ?? "").includes(math));
      await page.click("#agent-open");
      await page.locator("#note-tutor .nt-head .proj-tag").waitFor({ state: "visible" });
      assert(((await page.textContent("#note-tutor .nt-head .proj-tag")) ?? "").includes(math), "the tutor sheet does not name the page's project");
      await page.click('#note-tutor [data-act="close-tutor"]');
      await page.locator("#note-tutor").waitFor({ state: "hidden" });
      noErrors(watch, "projects first " + name);
    });

    await suite.step("projects (" + name + "): rename, colour and icon in the Library; New page in a note lands in its project", async () => {
      const id = (await idOf(page, base, math))!;
      await openLibrary(page, base + "/");
      await projectOption(page, id, "project-colour");
      await page.click('#lib-menu [data-colour-pick="blue"]');
      await eventually("blue on the server", async () => (await projects(page, base)).projects.find((p) => p.id === id)?.colour === "blue");
      await page.locator('#lib-menu [data-act="project-icon"]').waitFor();
      await still(page);
      await page.screenshot({ path: join(shots, name + "-projects-colour.png") });
      await page.click('#lib-menu [data-act="project-icon"]');
      await page.click('#lib-menu [data-icon-pick="calculator"]');
      await eventually("the calculator icon on the server", async () => (await projects(page, base)).projects.find((p) => p.id === id)?.icon === "calculator");
      await page.click('#lib-menu [data-act="project-rename"]');
      await page.fill("#lib-project-rename", "Matematik " + name);
      await page.press("#lib-project-rename", "Enter");
      await eventually("renamed on the server", async () => (await idOf(page, base, "Matematik " + name)) === id);
      await page.locator('#lib-side [data-place="' + id + '"]', { hasText: "Matematik " + name }).waitFor();
      await still(page);
      await page.screenshot({ path: join(shots, name + "-projects-open.png") });
      await checkKeyboard(page, "library projects " + name);
      await noSideways(page, "library projects " + name);
      // New page, in a note of the project: it lands in the same project.
      await libraryQuiet(page);
      await fresh(page, base, pg);
      await openMenu(page);
      await Promise.all([page.waitForURL((u) => u.searchParams.get("page") !== null && u.searchParams.get("page") !== pg), page.click("#page-new")]);
      const made = new URL(page.url()).searchParams.get("page")!;
      await page.locator("#ink").waitFor();
      await page.waitForLoadState("networkidle");
      await eventually("the new page is in the project", async () => (await projects(page, base)).items["page:" + made] === id);
      await openMenu(page);
      await eventually("the chip names the project on the new page", async () => ((await page.textContent("#project-chip")) ?? "").includes("Matematik " + name));
      await still(page);
      await page.screenshot({ path: join(shots, name + "-projects-menu.png") });
      await closeMenu(page);
      noErrors(watch, "projects edit " + name);
    });

    await suite.step("projects (" + name + "): archive and back; delete keeps the notes, Undo, Recently deleted in the Library, Restore", async () => {
      const id = (await idOf(page, base, "Matematik " + name))!;
      await openLibrary(page, base + "/");
      await projectOption(page, id, "project-archive");
      await eventually("archived on the server", async () => (await projects(page, base)).projects.find((p) => p.id === id)?.archived === true);
      await page.locator("#lib-archived").waitFor({ state: "visible" });
      if (!(await page.locator("#lib-archived").evaluate((d: HTMLDetailsElement) => d.open))) await page.click("#lib-archived > summary");
      await projectOption(page, id, "project-archive");
      await eventually("back from the archive", async () => (await projects(page, base)).projects.find((p) => p.id === id)?.archived === undefined);
      // Delete: the notes stay, in Notes; Undo brings the project back with them.
      await projectOption(page, id, "project-delete");
      await eventually("deleted, its note in Notes", async () => {
        const v = await projects(page, base);
        return v.removed.some((p) => p.id === id) && v.items["page:" + pg] === "notes";
      });
      await page.locator('#lib-toast [data-act="undo-project-delete"]').waitFor({ state: "visible" });
      // The toast says the act and offers Undo; where the notes went is said once, in Recently deleted.
      assert(((await page.textContent("#lib-toast .t")) ?? "") === "Deleted Matematik " + name + ".", "the toast says: " + (await page.textContent("#lib-toast .t")));
      await still(page);
      await page.screenshot({ path: join(shots, name + "-projects-deleted-undo.png") });
      await page.click('#lib-toast [data-act="undo-project-delete"]');
      await eventually("Undo restores it with its note", async () => (await projects(page, base)).items["page:" + pg] === id);
      await page.locator('#lib-side [data-place="' + id + '"]').waitFor();
      await projectOption(page, id, "project-delete");
      await eventually("deleted again", async () => (await projects(page, base)).removed.some((p) => p.id === id));
      // Recently deleted, quiet at the foot of the projects: the project with Restore.
      await page.locator("#lib-deleted").waitFor({ state: "visible" });
      await page.click("#lib-deleted");
      const restore = page.locator('#lib-deleted-list [data-act="project-restore"][aria-label="Restore Matematik ' + name + '"]');
      await restore.waitFor({ state: "visible" });
      // Each fact once: the days kept and where the project's notes wait, in the line over the list; the row adds nothing.
      const said = await page.locator("#lib-main").innerText();
      assert(said.split("30").length - 1 === 1, "Recently deleted says 30 days more than once: " + said);
      assert(said.split("in Notes").length - 1 === 1, "Recently deleted says where the notes are more than once: " + said);
      await checkKeyboard(page, "recently deleted " + name);
      await still(page);
      await page.screenshot({ path: join(shots, name + "-projects-recently-deleted.png") });
      await restore.click();
      await eventually("restored from Recently deleted", async () => (await projects(page, base)).items["page:" + pg] === id);
      await restore.waitFor({ state: "detached" });
      noErrors(watch, "projects delete " + name);
    });

    if (name === "ipad") {
      await suite.step("projects (ipad): Explainers narrowed to a project under View; one made from a page shows its project", async () => {
        const id = await ensureProject(page, base, "Matematik ipad", pg);
        const keep = (x: string, place: unknown) =>
          page.evaluate(async ([body]) => (await fetch("/api/explainers", { method: "POST", headers: { "Content-Type": "application/json" }, body })).status, [
            JSON.stringify({ id: x, madeAt: Date.now(), model: "fake-tutor", question: place === null ? "What is a limit?" : null, place, doc: FAKE_EXPLAINER }),
          ] as const);
        assert((await keep("device-proj-a", { note: { page: pg, text: "x = 3" } })) === 200, "the explainer from the page was not kept");
        assert((await keep("device-proj-b", null)) === 200, "the explainer from a question was not kept");
        await eventually("the server counts them", async () => {
          const v = await projects(page, base);
          return v.items["explainer:device-proj-a"] === id && v.items["explainer:device-proj-b"] === "notes";
        });
        await page.goto(base + "/paj.html");
        await page.locator('#my-explainers [data-explainer="device-proj-a"]').waitFor();
        await openMenu(page);
        const pick = PANEL + ' [role="group"] button';
        await eventually("View offers All and the two projects", async () => (await page.locator(pick).allTextContents()).join("|") === "All|Notes|Matematik ipad" || (await page.locator(pick).allTextContents()).join("|") === "All|Matematik ipad|Notes");
        await page.click(pick + ':has-text("Matematik ipad")');
        await eventually("only the project's explainer shows", async () => (await page.locator('#my-explainers [data-explainer="device-proj-a"]').isVisible()) && !(await page.locator('#my-explainers [data-explainer="device-proj-b"]').isVisible()));
        await still(page);
      await page.screenshot({ path: join(shots, "ipad-explainers-by-project.png") });
        await openMenu(page);
        await page.click(pick + ':has-text("All")');
        await eventually("All shows both", async () => page.locator('#my-explainers [data-explainer="device-proj-b"]').isVisible());
        await closeMenu(page);
        await page.goto(base + "/paj.html#x/device-proj-a?view=read");
        await page.locator(".xr-proj .proj-tag").waitFor();
        assert(((await page.textContent(".xr-proj")) ?? "").includes("Matematik ipad"), "the tag does not name the project");
        await page.goto(base + "/paj.html#x/device-proj-b?view=read");
        await page.locator("#read-h").waitFor();
        await page.waitForLoadState("networkidle");
        assert((await page.locator(".xr-proj").count()) === 0, "an explainer from a question shows a project tag");
        for (const x of ["device-proj-a", "device-proj-b"]) await page.evaluate(async (id) => fetch("/api/explainers/" + id, { method: "DELETE" }), x);
        noErrors(watch, "explainers by project");
      });
    }
    await ctx.close();
  }

  // Dark, both sizes: a coloured project and its options in the Library.
  for (const [name, viewport] of SIZES) {
    const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2, colorScheme: "dark" });
    const page = await ctx.newPage();
    const watch = watchPage(page);
    await suite.step("projects (" + name + ", dark): a project's colour and icon in the Library", async () => {
      const id = await ensureProject(page, base, "Matematik " + name);
      await openLibrary(page, base + "/");
      await projectOption(page, id, "project-colour");
      // Blue, as the light step left it; set here, so this step stands alone.
      await page.click('#lib-menu [data-colour-pick="blue"]');
      await eventually("blue on the server", async () => (await projects(page, base)).projects.find((p) => p.id === id)?.colour === "blue");
      await page.click('#lib-menu [data-act="project-icon"]');
      await page.locator('#lib-menu [data-icon-pick="calculator"]').waitFor();
      await noSideways(page, "dark " + name);
      await still(page);
      await page.screenshot({ path: join(shots, name + "-dark-projects-icon.png") });
      await page.keyboard.press("Escape");
      noErrors(watch, "projects dark " + name);
    });
    await ctx.close();
  }
}

/** Run alone: bun tests/browser/src/projects.ts [--shots <folder>] */
if (import.meta.main) {
  const i = process.argv.indexOf("--shots");
  const shots = i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : await shotsDir("lara-projects-shots-");
  const server = await startServer();
  const browser = await webkit.launch({ headless: true });
  const suite = new Runner();
  try {
    await projectSteps(suite, browser, server.base, shots);
  } finally {
    await browser.close();
    await server.stop();
  }
  console.log("screenshots: " + shots);
  console.log(suite.outcomes.length - suite.failed.length + " passed, " + suite.failed.length + " failed");
  process.exit(suite.failed.length === 0 ? 0 : 1);
}
