import { tutorial } from "./format.ts";
import type { Page } from "./pw.ts";
import { handwritten, line } from "./handwriting.ts";
import { pickTool } from "./seed.ts";

const PAGE = "first-page";

interface Region {
  readonly id: string;
  readonly state: string;
  readonly show?: string;
}
const regions = async (kit: { page: Page; base: string }): Promise<Region[]> =>
  ((await (await kit.page.request.get(kit.base + "/api/canvas?page=" + PAGE)).json()) as { regions: Region[] }).regions;

export default tutorial({
  id: "first-page",
  title: "Your first page",
  summary: "Write with the Pencil, mark it, and turn it into typed math.",
  device: "ipad",
  world: { readsAs: "x^2 + 1 = 5" },
  poster: 4,
  async setup(page, kit) {
    await kit.go("/?page=" + PAGE);
    await page.locator("#ink").waitFor();
  },
  steps: [
    {
      say: "This is your notebook. It is one big page. The small button in the corner is the menu.",
      do: async (_page, kit) => {
        await kit.see(".menu-btn");
      },
    },
    {
      say: "Write with your Pencil, as on paper. Here we write x squared plus one equals five.",
      do: async (page, kit) => {
        const { strokes } = handwritten("x^2 + 1 = 5", { x: 140, y: 190 }, 52);
        await kit.write(strokes);
        await kit.until("the ink on the page", async () => /Canvas, [1-9]\d* stroke/.test((await page.getAttribute("#ink", "aria-label")) ?? ""));
      },
    },
    {
      say: "To turn writing into text, pick Select.",
      do: async (_page, kit) => {
        await pickTool(kit, "select");
      },
    },
    {
      say: "Now draw a loop round your writing. Then tap Convert.",
      do: async (_page, kit) => {
        // A loop round the writing, corner to corner, as one stroke.
        const loop = [...line([100, 150], [530, 150], 12), ...line([530, 150], [530, 310], 6).slice(1), ...line([530, 310], [100, 310], 12).slice(1), ...line([100, 310], [100, 150], 6).slice(1)];
        await kit.write([loop]);
        await kit.see("#select-section");
        await kit.tap("#select-section");
        await kit.see("#region-menu");
      },
    },
    {
      say: "Lära asks what it should become. LaTeX is chosen, for math. Tap Convert to LaTeX.",
      do: async (_page, kit) => {
        await kit.see('#region-menu [data-want="latex"][aria-checked="true"]');
        await kit.tap('#region-menu [data-act="convert"]');
      },
    },
    {
      say: "A model reads a picture of the box. The typed math now stands where your ink was.",
      hold: 800,
      do: async (page, kit) => {
        await kit.until("the section converted", async () => (await regions(kit))[0]?.state === "converted");
        await kit.see("#overlay [data-plate] svg.math");
      },
    },
    {
      say: "Your ink is kept. Tap the section. A small handle appears. Tap it to open the card. Show my ink brings your writing back.",
      do: async (page, kit) => {
        const r = (await regions(kit))[0]!;
        await kit.openHandle('#overlay .handle[aria-controls="card-' + r.id + '"]');
        await kit.tap("#card-" + r.id + ' [data-act="show-ink"]');
        await page.locator('#overlay [data-plate="' + r.id + '"]').waitFor({ state: "detached" });
        await kit.until("the ink shown, kept on the Mac", async () => (await regions(kit))[0]?.show === "ink");
      },
    },
    {
      say: "Tap it once more, and the typed math is back. Nothing you write is ever lost.",
      hold: 600,
      do: async (page, kit) => {
        const r = (await regions(kit))[0]!;
        await kit.tap("#card-" + r.id + ' [data-act="show-ink"]');
        await kit.see('#overlay [data-plate="' + r.id + '"]');
        await kit.key("Escape");
      },
    },
  ],
});
