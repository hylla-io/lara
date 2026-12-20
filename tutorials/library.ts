import { tutorial } from "./format.ts";
import { handwritten } from "./handwriting.ts";
import type { Kit } from "./kit.ts";
import { madePage, seedStroke } from "./seed.ts";

const PROJECT = "Calculus";
/** The notes the Library holds before the tutorial starts, each with a line of ink for its preview. */
const NOTES = [["Limits", "x + 1 = 3"], ["Vectors", "a + b = c"], ["Derivatives", "y = 2x"]] as const;
const ids: Record<string, string> = {};

interface Projects {
  projects: { id: string; name: string }[];
  items: Record<string, string>;
}
const projects = async (kit: Kit): Promise<Projects> => (await (await kit.page.request.get(kit.base + "/api/projects")).json()) as Projects;
const live = async (kit: Kit): Promise<string[]> => ((await (await kit.page.request.get(kit.base + "/api/pages")).json()) as { pages: { id: string }[] }).pages.map((p) => p.id);
const tile = (kit: Kit, name: string) => kit.page.locator('.lib-tile[data-note="' + ids[name] + '"]');
/** The Library has drawn its previews: leaving while it draws would cancel them. */
const quiet = (kit: Kit): Promise<void> => kit.page.locator("html[data-library-drawing]").waitFor({ state: "detached" });

export default tutorial({
  id: "library",
  title: "The Library",
  summary: "Projects and notes: move, pin, search, delete, and restore from Recently deleted.",
  device: "ipad",
  tryIt: { href: "/", label: "Open the Library" },
  poster: 1,
  async setup(page, kit) {
    await kit.go("/");
    for (const [name, latex] of NOTES) {
      ids[name] = await madePage(kit, name);
      for (const [i, s] of handwritten(latex, { x: 120, y: 200 }, 150).strokes.entries()) await seedStroke(kit, ids[name]!, name.toLowerCase() + "-" + i, s.map((p) => [p.x, p.y] as const));
    }
    await kit.go("/");
    await page.locator("html[data-library-ready]").waitFor({ state: "attached" });
    await quiet(kit);
  },
  steps: [
    {
      beats: [
        {
          say: "Each note in the Library shows a picture of its page.",
          do: async (page, kit) => {
            await kit.see(page.locator(".lib-tile").nth(1));
          },
        },
        {
          say: "Continue marks the one you used last.",
          hold: 400,
          do: async (_page, kit) => {
            await kit.see(".lib-tile.next");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Projects keep notes together, like folders.",
          do: async (_page, kit) => {
            await kit.see("#lib-project-new");
          },
        },
        {
          say: "Tap New project, and give it a name.",
          do: async (page, kit) => {
            await kit.tap("#lib-project-new");
            await kit.type("#lib-project-name", PROJECT);
            await kit.key("Enter", "Return");
            await kit.until("the new project in view", async () => (await page.textContent("#lib-title")) === PROJECT);
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Go back to Notes.",
          do: async (_page, kit) => {
            await kit.tap('#lib-projects [data-place="notes"]');
            await tile(kit, "Derivatives").waitFor();
            await quiet(kit);
          },
        },
        {
          say: "Press and hold a note, and its options open.",
          do: async (page, kit) => {
            const open = '.lib-tile[data-note="' + ids["Derivatives"] + '"] .lib-open';
            await kit.hold([[90, 70]], "the note lifted", async () => (await tile(kit, "Derivatives").getAttribute("class"))?.includes("lifted") === true, { on: open, label: "Press and hold" });
            await page.locator("#lib-menu:not([hidden])").waitFor();
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Tap Move to project, then Calculus.",
          do: async (_page, kit) => {
            const to = (await projects(kit)).projects.find((p) => p.name === PROJECT)!.id;
            await kit.tap('#lib-menu [data-act="move"]');
            await kit.tap('#lib-menu [data-act="move-to"][data-to="' + to + '"]');
            await kit.until("the note in the project", async () => (await projects(kit)).items["page:" + ids["Derivatives"]] === to);
            await tile(kit, "Derivatives").waitFor({ state: "detached" });
          },
        },
        {
          say: "Undo stands by, in case you change your mind.",
          hold: 300,
          do: async (_page, kit) => {
            await kit.see('#lib-toast [data-act="undo-move"]');
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "The small button on a note opens the same options.",
          do: async (_page, kit) => {
            await kit.tap(tile(kit, "Limits").locator(".lib-more"));
            await kit.page.locator("#lib-menu:not([hidden])").waitFor();
          },
        },
        {
          say: "Pin to the top keeps it first.",
          hold: 300,
          do: async (page, kit) => {
            await kit.tap('#lib-menu [data-act="pin"]');
            await kit.until("Limits pinned", async () => (await tile(kit, "Limits").getAttribute("class"))?.includes("pinned") === true);
            await kit.see(tile(kit, "Limits"));
            kit.check((await page.locator(".lib-tile").first().getAttribute("data-note")) === ids["Limits"], "the pinned note is not first");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Search finds a note by its name, or by its converted text.",
          hold: 400,
          do: async (page, kit) => {
            await kit.type("#lib-search", "vect");
            await kit.until("only Vectors found", async () => (await page.locator(".lib-tile").count()) === 1 && (await tile(kit, "Vectors").count()) === 1);
            await kit.see(tile(kit, "Vectors"));
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Delete takes a note away at once.",
          hold: 300,
          do: async (_page, kit) => {
            await kit.tap(tile(kit, "Vectors").locator(".lib-more"));
            await kit.tap('#lib-menu [data-act="delete"]');
            await kit.until("deleted on the Mac", async () => !(await live(kit)).includes(ids["Vectors"]!));
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Deleted notes wait 30 days in Recently deleted.",
          do: async (page, kit) => {
            await page.fill("#lib-search", "");
            await page.locator("#lib-search").press("Enter");
            await kit.tap("#lib-deleted");
            await kit.see('#lib-deleted-list [data-act="note-restore"][aria-label="Restore Vectors"]');
          },
        },
        {
          say: "Tap Restore.",
          do: async (page, kit) => {
            const restore = page.locator('#lib-deleted-list [data-act="note-restore"][aria-label="Restore Vectors"]');
            await kit.tap(restore);
            await kit.until("restored on the Mac", async () => (await live(kit)).includes(ids["Vectors"]!));
            await restore.waitFor({ state: "detached" });
            await page.locator("#lib-toast").waitFor({ state: "hidden" });
          },
        },
        {
          say: "The note is back in its project.",
          hold: 500,
          do: async (_page, kit) => {
            await kit.tap('#lib-projects [data-place="notes"]');
            await kit.see(tile(kit, "Vectors"));
          },
        },
      ],
    },
  ],
});
