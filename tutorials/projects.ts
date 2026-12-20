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

/** The Library drawn and its answers read. */
const libraryReady = (kit: Kit): Promise<void> => kit.page.locator("html[data-library-ready]").waitFor({ state: "attached" });

let pageId = "";

export default tutorial({
  id: "projects",
  title: "Projects",
  summary: "Keep notes together in projects, in the Library, with a colour and an icon.",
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
      say: "Projects keep notes together, like folders. Open the menu. The chip under the page's name is its project.",
      do: async (_page, kit) => {
        await kit.menu();
        await kit.see("#project-chip", "Notes");
      },
    },
    {
      say: "Tap it. The Library opens at that project, with this note in it.",
      do: async (page, kit) => {
        await kit.tap("#project-chip");
        await libraryReady(kit);
        await kit.see('.lib-tile[data-note="' + pageId + '"]');
        await page.locator("html[data-library-drawing]").waitFor({ state: "detached" });
      },
    },
    {
      say: "Tap New project, and give it a name.",
      do: async (page, kit) => {
        await kit.tap("#lib-project-new");
        await kit.type("#lib-project-name", NAME);
        await kit.key("Enter", "Return");
        await kit.until("the new project in view", async () => (await page.textContent("#lib-title")) === NAME);
        await projectId(kit);
      },
    },
    {
      say: "Now move the note into it. Go back to Notes, tap the note's more button, then Move to project.",
      do: async (page, kit) => {
        const id = await projectId(kit);
        await kit.tap('#lib-projects [data-place="notes"]');
        await kit.tap('.lib-tile[data-note="' + pageId + '"] .lib-more');
        await kit.tap('#lib-menu [data-act="move"]');
        await kit.tap('#lib-menu [data-act="move-to"][data-to="' + id + '"]');
        await kit.until("the note is in the project", async () => ((await (await page.request.get(kit.base + "/api/projects")).json()) as { items: Record<string, string> }).items["page:" + pageId] === id);
      },
    },
    {
      say: "A note offers Undo, in case you change your mind.",
      do: async (_page, kit) => {
        await kit.see('#lib-toast [data-act="undo-move"]');
      },
    },
    {
      say: "Give a project a colour and an icon, so you know it at a glance.",
      hold: 500,
      do: async (page, kit) => {
        const id = await projectId(kit);
        await kit.tap('#lib-projects [data-place="' + id + '"]');
        await kit.tap('.lib-proj-row.here [data-act="project-options"]');
        await kit.tap('#lib-menu [data-act="project-colour"]');
        await kit.tap('#lib-menu [data-colour-pick="blue"]');
        await kit.tap('#lib-menu [data-act="project-icon"]');
        await kit.tap('#lib-menu [data-icon-pick="calculator"]');
        await kit.until("the colour and icon kept", async () => {
          const p = ((await (await page.request.get(kit.base + "/api/projects")).json()) as { projects: { id: string; colour?: string; icon?: string }[] }).projects.find((x) => x.id === id);
          return p?.colour === "blue" && p.icon === "calculator";
        });
        await kit.key("Escape");
      },
    },
    {
      say: "A project shows its notes. New note starts one in it, and opens it.",
      do: async (page, kit) => {
        await kit.see('.lib-tile[data-note="' + pageId + '"]');
        const was = page.url();
        await kit.tap("#lib-new-note");
        await page.waitForURL((u) => u.toString() !== was && u.searchParams.get("page") !== null);
        await page.locator("#ink").waitFor();
        await kit.menu();
        await kit.see("#project-chip", NAME);
      },
    },
  ],
});
