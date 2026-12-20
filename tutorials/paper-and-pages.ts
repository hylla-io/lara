import { tutorial } from "./format.ts";
import { handwritten } from "./handwriting.ts";
import { madePage, strokesShown } from "./seed.ts";

export default tutorial({
  id: "paper-and-pages",
  title: "Paper and pages",
  summary: "Choose the paper, make a new page, name it, and find your pages.",
  device: "ipad",
  poster: 2,
  async setup(page, kit) {
    const id = await madePage(kit, "Limits");
    await kit.go("/?page=" + id);
    await page.locator("#ink").waitFor();
    await kit.write(handwritten("2x + 3 = 9", { x: 140, y: 170 }, 44).strokes);
    await kit.until("the ink on the page", async () => (await strokesShown(kit)) > 0);
  },
  steps: [
    {
      say: "Each page has its own paper. Open the menu and tap Paper.",
      do: async (page, kit) => {
        await kit.menu();
        await kit.tap("#paper > summary");
        await page.locator('[data-paper-colour="cream"]').waitFor({ state: "visible" });
      },
    },
    {
      say: "Pick a colour and a ruling. Here, cream paper with a grid.",
      hold: 500,
      do: async (page, kit) => {
        await kit.tap('[data-paper-colour="cream"]');
        await kit.tap('[data-paper="grid"]');
        kit.check((await page.getAttribute('[data-paper-colour="cream"]', "aria-pressed")) === "true", "cream is not marked");
      },
    },
    {
      say: "Black paper suits a dark room. Your ink is shown light on it.",
      hold: 500,
      do: async (page, kit) => {
        await kit.tap('[data-paper-colour="black"]');
        await kit.key("Escape");
        await kit.until("the paper is black", async () => (await page.locator("#main").evaluate((e) => getComputedStyle(e).backgroundColor)) === "rgb(0, 0, 0)");
      },
    },
    {
      say: "Tap Use for new pages, and every new page starts on this paper, on all your devices.",
      do: async (_page, kit) => {
        await kit.menu();
        await kit.tap("#paper-for-new");
        await kit.see("#paper-said", "New pages start on this paper");
      },
    },
    {
      say: "A new page is one tap away. Tap New page.",
      do: async (page, kit) => {
        const was = page.url();
        await kit.tap("#page-new");
        await page.waitForURL((u) => u.toString() !== was);
        await page.waitForLoadState("networkidle");
        await page.locator("#ink").waitFor();
      },
    },
    {
      say: "Give it a name. Tap its name at the top of the menu, type, and press Return.",
      do: async (page, kit) => {
        await kit.menu();
        await kit.tap("#page-rename");
        await kit.type("#rename-input", "Derivatives");
        await kit.key("Enter", "Return");
        await kit.until("the new name", async () => (await page.title()) === "Lära: Derivatives");
      },
    },
    {
      say: "Pages lists them all, the newest first. Tap one to go back to it.",
      do: async (page, kit) => {
        await kit.menu();
        await kit.tap("#pages > summary");
        const row = page.locator("#page-list .page-row", { hasText: "Limits" });
        await kit.see(row);
        const was = page.url();
        await kit.tap(row.locator("a").first());
        await page.waitForURL((u) => u.toString() !== was);
        await page.locator("#ink").waitFor();
      },
    },
  ],
});
