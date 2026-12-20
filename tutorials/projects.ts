import { tutorial } from "./format.ts";
import { handwritten } from "./handwriting.ts";
import type { Kit } from "./kit.ts";
import { madePage, strokesShown } from "./seed.ts";

const NAME = "Calculus";

async function projectId(kit: Kit): Promise<string> {
  const r = (await (await kit.page.request.get(kit.base + "/api/projects")).json()) as { projects: { id: string; name: string }[] };
  const p = r.projects.find((x) => x.name === NAME);
  if (p === undefined) throw new Error("no project named " + NAME);
  return p.id;
}

async function openProjects(kit: Kit): Promise<void> {
  await kit.menu();
  if ((await kit.page.getAttribute("#project-chip", "aria-expanded")) !== "true") await kit.tap("#project-chip");
  await kit.page.locator("#projects").waitFor({ state: "visible" });
}

async function projectOptions(kit: Kit, id: string, act: string): Promise<void> {
  const opts = '[data-act="project-options"][data-for="' + id + '"]';
  if ((await kit.page.getAttribute(opts, "aria-expanded")) !== "true") await kit.tap(opts);
  await kit.tap("#project-acts-" + id + ' [data-act="' + act + '"]');
}

let pageId = "";

export default tutorial({
  id: "projects",
  title: "Projects",
  summary: "Keep pages together in projects, with a colour and an icon.",
  device: "ipad",
  poster: 5,
  async setup(page, kit) {
    pageId = await madePage(kit, "Derivatives");
    await kit.go("/?page=" + pageId);
    await page.locator("#ink").waitFor();
    await kit.write(handwritten("\\frac{d}{dx} x^2 = 2x", { x: 140, y: 170 }, 44).strokes);
    await kit.until("the ink on the page", async () => (await strokesShown(kit)) > 0);
  },
  steps: [
    {
      say: "Projects keep pages together, like folders. Open the menu. The chip at the top names this page's project.",
      do: async (_page, kit) => {
        await kit.menu();
        await kit.see("#project-chip", "Notes");
      },
    },
    {
      say: "Tap it to see your projects. Tap New project, and give it a name.",
      do: async (page, kit) => {
        await openProjects(kit);
        await kit.tap("#project-new");
        await kit.type("#project-new-name", NAME);
        await kit.key("Enter", "Return");
        await page.locator("#projects").waitFor({ state: "hidden" });
        await projectId(kit);
      },
    },
    {
      say: "Now move this page into it. Tap Move this page, then pick the project.",
      do: async (page, kit) => {
        const id = await projectId(kit);
        await openProjects(kit);
        await kit.tap("#project-move");
        await kit.tap('#project-list [data-project="' + id + '"]');
        await kit.until("the page is in the project", async () => ((await (await page.request.get(kit.base + "/api/projects")).json()) as { items: Record<string, string> }).items["page:" + pageId] === id);
      },
    },
    {
      say: "A note offers Undo, in case you change your mind.",
      do: async (_page, kit) => {
        await kit.see('[data-act="undo-project-move"]');
      },
    },
    {
      say: "Give a project a colour and an icon, so you know it at a glance.",
      hold: 500,
      do: async (page, kit) => {
        const id = await projectId(kit);
        await openProjects(kit);
        await projectOptions(kit, id, "project-colour");
        await kit.tap("#project-acts-" + id + ' [data-colour-pick="blue"]');
        await kit.tap("#project-acts-" + id + ' [data-act="project-done"]');
        await projectOptions(kit, id, "project-icon");
        await kit.tap("#project-acts-" + id + ' [data-icon-pick="calculator"]');
        await kit.tap("#project-acts-" + id + ' [data-act="project-done"]');
        await kit.until("the colour and icon kept", async () => {
          const p = ((await (await page.request.get(kit.base + "/api/projects")).json()) as { projects: { id: string; colour?: string; icon?: string }[] }).projects.find((x) => x.id === id);
          return p?.colour === "blue" && p.icon === "calculator";
        });
      },
    },
    {
      say: "Tap a project to open it. Pages then lists only its pages, and a new page lands in it.",
      do: async (page, kit) => {
        const id = await projectId(kit);
        await kit.tap('#project-list [data-project="' + id + '"]');
        await kit.until("Pages open in the project", async () => (await page.locator("#pages").evaluate((d) => (d as HTMLDetailsElement).open)) && (await page.locator('#page-list a[href="?page=' + pageId + '"]').count()) === 1);
        await kit.see("#pages > summary", NAME);
      },
    },
  ],
});
