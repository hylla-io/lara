/**
 * Projects in the notebook's ≡ menu, on the suite's server, at iPad (1180x820) and phone (390x844), light and
 * dark: the chip under the page's name opens Projects; New project makes one and the menu goes into it; Move
 * this page… moves the page, with Undo; a project's ⋯ renames it, gives it a colour and an icon, archives it
 * and deletes it (Undo, and More › Recently deleted with Restore), and its pages are never deleted; the find
 * field narrows the list; New page lands in the project the menu is in, and Pages lists that project's pages.
 * Then the Explainers list narrowed to a project under View, and an explainer made from a page shows its
 * project as a quiet tag. Every check reads the server's answer, not only the screen. No console error,
 * nothing scrolls sideways, every control reached by the keyboard with a name.
 */
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, type Page, webkit } from "playwright";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { checkKeyboard } from "./keyboard.ts";
import { closeMenu, openMenu, openMore, PANEL } from "./notebook.ts";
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

async function openProjects(page: Page): Promise<void> {
  await openMenu(page);
  await page.locator("#project-chip").waitFor({ state: "visible" });
  if ((await page.getAttribute("#project-chip", "aria-expanded")) !== "true") await page.click("#project-chip");
  await page.locator("#projects").waitFor({ state: "visible" });
}

async function options(page: Page, id: string, act: string): Promise<void> {
  const opts = '[data-act="project-options"][data-for="' + id + '"]';
  if ((await page.getAttribute(opts, "aria-expanded")) !== "true") await page.click(opts);
  await page.click("#project-acts-" + id + ' [data-act="' + act + '"]');
}

async function newProject(page: Page, name: string): Promise<void> {
  await openProjects(page);
  await page.click("#project-new");
  await page.fill("#project-new-name", name);
  await page.press("#project-new-name", "Enter");
  await page.locator("#projects").waitFor({ state: "hidden" });
}

export async function projectSteps(suite: Suite, browser: Browser, base: string, shots: string): Promise<void> {
  for (const [name, viewport] of SIZES) {
    const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2, colorScheme: "light" });
    const page = await ctx.newPage();
    const watch = watchPage(page);
    let pg = "";
    const math = "Math " + name;

    await suite.step("projects (" + name + "): the chip opens Projects; a new project; this page moved with Undo", async () => {
      pg = await madePage(page, base, "Projects " + name);
      await fresh(page, base, pg);
      await openMenu(page);
      assert(((await page.textContent("#project-chip")) ?? "").includes("Notes"), "the chip does not say Notes before any project");
      await openProjects(page);
      assert((await page.locator('#project-list [data-project="notes"]').count()) === 1, "Notes is not listed");
      if ((await projects(page, base)).projects.length === 1) assert(!(await page.locator("#project-move").isVisible()), "Move this page… is offered with nowhere to move to");
      await still(page);
      await page.screenshot({ path: join(shots, name + "-projects-first.png") });
      await page.click("#project-chip");
      await newProject(page, "  " + math + "  ");
      const id = await idOf(page, base, math);
      assert(id !== undefined, "the new project is not on the server");
      // The menu is now in the new project: Pages says it is empty; the chip still names this page's project.
      await eventually("Pages is in the new project, empty", async () => ((await page.textContent("#pages > summary")) ?? "").includes(math) && ((await page.textContent("#page-list")) ?? "").includes("No pages in " + math));
      assert(((await page.textContent("#project-chip")) ?? "").includes("Notes"), "the chip does not name this page's project");
      // Move this page into it, then Undo, then again.
      await openProjects(page);
      await page.click("#project-move");
      await page.locator('#project-list [data-project="' + id + '"]').waitFor();
      assert((await page.locator('#project-list [data-project="notes"]').count()) === 0, "the page's own project is offered as a move");
      await still(page);
      await page.screenshot({ path: join(shots, name + "-projects-move.png") });
      await page.click('#project-list [data-project="' + id + '"]');
      await eventually("the page is in the project", async () => (await projects(page, base)).items["page:" + pg] === id);
      await page.locator('[data-act="undo-project-move"]').waitFor({ state: "visible" });
      await page.click('[data-act="undo-project-move"]');
      await eventually("Undo puts it back in Notes", async () => (await projects(page, base)).items["page:" + pg] === "notes");
      await openProjects(page);
      await page.click("#project-move");
      await page.click('#project-list [data-project="' + id + '"]');
      // The page has drawn the answer (its Undo note is up) before the menu is opened again.
      await page.locator('[data-act="undo-project-move"]').waitFor({ state: "visible" });
      await eventually("moved again", async () => (await projects(page, base)).items["page:" + pg] === id);
      await openMenu(page);
      assert(((await page.textContent("#project-chip")) ?? "").includes(math), "the chip does not name the page's project");
      // A tutor talk about this page is in its project: the sheet shows it as a quiet tag.
      await page.click("#agent-open");
      await page.locator("#note-tutor .nt-head .proj-tag").waitFor({ state: "visible" });
      assert(((await page.textContent("#note-tutor .nt-head .proj-tag")) ?? "").includes(math), "the tutor sheet does not name the page's project");
      await page.click('#note-tutor [data-act="close-tutor"]');
      await page.locator("#note-tutor").waitFor({ state: "hidden" });
      noErrors(watch, "projects first " + name);
    });

    await suite.step("projects (" + name + "): rename, colour, icon, find; New page lands in the project; Pages lists its pages", async () => {
      const id = (await idOf(page, base, math))!;
      await openProjects(page);
      await options(page, id, "project-colour");
      await page.click('#project-acts-' + id + ' [data-colour-pick="blue"]');
      await eventually("blue on the server", async () => (await projects(page, base)).projects.find((p) => p.id === id)?.colour === "blue");
      await still(page);
      await page.screenshot({ path: join(shots, name + "-projects-colour.png") });
      await page.click('#project-acts-' + id + ' [data-act="project-done"]');
      await options(page, id, "project-icon");
      await page.click('#project-acts-' + id + ' [data-icon-pick="calculator"]');
      await eventually("the calculator icon on the server", async () => (await projects(page, base)).projects.find((p) => p.id === id)?.icon === "calculator");
      await page.click('#project-acts-' + id + ' [data-act="project-done"]');
      await options(page, id, "project-rename");
      await page.fill('#project-acts-' + id + ' [data-act="project-name"]', "Matematik " + name);
      await page.press('#project-acts-' + id + ' [data-act="project-name"]', "Enter");
      await eventually("renamed on the server", async () => (await idOf(page, base, "Matematik " + name)) === id);
      // The find field: accents and case do not matter.
      await page.fill("#project-find", "MATEMATIK " + name.toUpperCase());
      await eventually("found", async () => (await page.locator("#project-list [data-project]").count()) === 1 && (await page.locator('#project-list [data-project="' + id + '"]').count()) === 1);
      await page.fill("#project-find", "zzz");
      await eventually("nothing found, said", async () => (await page.locator("#project-none").isVisible()) && ((await page.textContent("#project-none")) ?? "").includes("No project"));
      await page.fill("#project-find", "");
      await page.locator("#project-chip").scrollIntoViewIfNeeded();
      await still(page);
      await page.screenshot({ path: join(shots, name + "-projects-open.png") });
      await checkKeyboard(page, "projects open " + name);
      await noSideways(page, "projects open " + name);
      // Into the project: Pages lists only its pages; New page lands in it.
      await page.click('#project-list [data-project="' + id + '"]');
      await eventually("Pages open with this page", async () => (await page.locator("#pages").evaluate((d: HTMLDetailsElement) => d.open)) && (await page.locator('#page-list a[href="?page=' + pg + '"]').count()) === 1);
      assert((await page.locator('#page-list a[href="?page=p1"]').count()) === 0, "Pages lists a page of Notes inside the project");
      await page.click("#page-new");
      await page.waitForURL((u) => u.searchParams.get("page") !== pg);
      const made = new URL(page.url()).searchParams.get("page")!;
      await page.waitForLoadState("networkidle");
      await eventually("the new page is in the project", async () => (await projects(page, base)).items["page:" + made] === id);
      await openMenu(page);
      await eventually("the chip names the project on the new page", async () => ((await page.textContent("#project-chip")) ?? "").includes("Matematik " + name));
      await still(page);
      await page.screenshot({ path: join(shots, name + "-projects-menu.png") });
      await closeMenu(page);
      noErrors(watch, "projects edit " + name);
    });

    await suite.step("projects (" + name + "): archive and back; delete keeps the pages, Undo, Recently deleted, Restore", async () => {
      await fresh(page, base, pg);
      const id = (await idOf(page, base, "Matematik " + name))!;
      await openProjects(page);
      await options(page, id, "project-archive");
      await eventually("archived on the server", async () => (await projects(page, base)).projects.find((p) => p.id === id)?.archived === true);
      // The server's answer reaches the page a moment after the server keeps it: the list drops the row then.
      await eventually("the list drops the archived project", async () => (await page.locator('#project-list [data-project="' + id + '"]').count()) === 0);
      await page.click("#project-archived");
      await options(page, id, "project-archive");
      await eventually("back from the archive", async () => (await projects(page, base)).projects.find((p) => p.id === id)?.archived === undefined);
      // The last archived one back: the list is the projects again, and Archived is gone.
      await eventually("the list again", async () => (await page.locator('#project-list [data-project="' + id + '"]').count()) === 1 && !(await page.locator("#project-archived").isVisible()));
      // Delete: the pages stay, in Notes; Undo brings the project back with them.
      await openProjects(page);
      await options(page, id, "project-delete");
      await eventually("deleted, its page in Notes", async () => {
        const v = await projects(page, base);
        return v.removed.some((p) => p.id === id) && v.items["page:" + pg] === "notes";
      });
      await page.locator('[data-act="undo-project-delete"]').waitFor({ state: "visible" });
      await still(page);
      await page.screenshot({ path: join(shots, name + "-projects-deleted-undo.png") });
      await page.click('[data-act="undo-project-delete"]');
      await eventually("Undo restores it with its page", async () => (await projects(page, base)).items["page:" + pg] === id);
      await openProjects(page);
      await options(page, id, "project-delete");
      await eventually("deleted again", async () => (await projects(page, base)).removed.some((p) => p.id === id));
      // The page has its answer when its Undo note is up; that note closes the menu. Opening the menu before it
      // would see the menu open, and then see it closed under it.
      await page.locator('[data-act="undo-project-delete"]').waitFor({ state: "visible" });
      await page.locator(PANEL).waitFor({ state: "hidden" });
      await openMore(page);
      await page.locator("#deleted-projects").waitFor({ state: "visible" });
      await page.click("#deleted-projects > summary");
      await page.locator('#deleted-projects [data-act="project-restore"]').first().waitFor({ state: "visible" });
      await checkKeyboard(page, "recently deleted " + name);
      await still(page);
      await page.screenshot({ path: join(shots, name + "-projects-recently-deleted.png") });
      await page.click('#deleted-projects [aria-label="Restore Matematik ' + name + '"]');
      await eventually("restored from More", async () => (await projects(page, base)).items["page:" + pg] === id);
      // The page has drawn the answer when the project has left Recently deleted; the next step leaves this page.
      await page.locator('#deleted-projects [aria-label="Restore Matematik ' + name + '"]').waitFor({ state: "detached" });
      await closeMenu(page);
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

  // Dark, both sizes: the chip, Projects open with a coloured project, and its options.
  for (const [name, viewport] of SIZES) {
    const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2, colorScheme: "dark" });
    const page = await ctx.newPage();
    const watch = watchPage(page);
    await suite.step("projects (" + name + ", dark): Projects open, a colour picked", async () => {
      await fresh(page, base, "p1");
      const id = await ensureProject(page, base, "Matematik " + name);
      await openProjects(page);
      await options(page, id, "project-colour");
      // Blue, as the light step left it; set here, so this step stands alone.
      await page.click('#project-acts-' + id + ' [data-colour-pick="blue"]');
      await page.locator('#project-acts-' + id + ' [data-colour-pick="blue"][aria-pressed="true"]').waitFor();
      await noSideways(page, "dark " + name);
      await still(page);
      await page.screenshot({ path: join(shots, name + "-dark-projects-open.png") });
      await page.click('#project-acts-' + id + ' [data-act="project-done"]');
      await options(page, id, "project-icon");
      await still(page);
      await page.screenshot({ path: join(shots, name + "-dark-projects-icon.png") });
      noErrors(watch, "projects dark " + name);
    });
    await ctx.close();
  }
}

/** Run alone: bun tests/browser/src/projects.ts [--shots <folder>] */
if (import.meta.main) {
  const i = process.argv.indexOf("--shots");
  const shots = i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : await mkdtemp(join(tmpdir(), "lara-projects-shots-"));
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
