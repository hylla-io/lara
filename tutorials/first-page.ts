import { tutorial } from "./format.ts";
import { handwritten, loop } from "./handwriting.ts";
import { regionsOn } from "./seed.ts";

/** The note this tutorial makes: New note opens it. */
let note = "";

export default tutorial({
  id: "first-page",
  title: "Your first page",
  summary: "Start a note, write with the Pencil, and turn it into typed math.",
  device: "ipad",
  world: { readsAs: "x^2 + 1 = 5" },
  tryIt: { href: "/", label: "Open the Library" },
  poster: 6,
  async setup(page, kit) {
    await kit.go("/");
    await page.locator("html[data-library-ready]").waitFor({ state: "attached" });
    await page.locator("html[data-library-drawing]").waitFor({ state: "detached" });
  },
  steps: [
    {
      say: "Lära opens on your Library. Tap New note to start a page.",
      do: async (page, kit) => {
        await kit.tap("#lib-new-note");
        await page.waitForURL((u) => u.searchParams.get("page") !== null);
        await page.locator("#ink").waitFor();
        note = new URL(page.url()).searchParams.get("page")!;
        await kit.see("#toolpill");
      },
    },
    {
      say: "Write with your Pencil, as on paper. Here we write x squared plus one equals five.",
      do: async (page, kit) => {
        const { strokes } = handwritten("x^2 + 1 = 5", { x: 160, y: 190 }, 52);
        await kit.write(strokes);
        await kit.until("the ink on the page", async () => /Canvas, [1-9]\d* stroke/.test((await page.getAttribute("#ink", "aria-label")) ?? ""));
      },
    },
    {
      say: "To turn writing into typed math, tap Select on the tools. Then draw a loop round your writing.",
      do: async (_page, kit) => {
        await kit.tap('#toolpill [data-tool="select"]');
        await kit.write([loop(130, 150, 420, 150)]);
        await kit.see("#select-bar");
      },
    },
    {
      say: "A bar comes up beside it. Tap Convert.",
      do: async (_page, kit) => {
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
      say: "A model reads a picture of your writing. The typed math now stands where your ink was. Your ink is kept under it.",
      hold: 800,
      do: async (_page, kit) => {
        await kit.until("the section converted", async () => (await regionsOn(kit, note))[0]?.state === "converted");
        await kit.see("#overlay [data-plate] svg.math");
      },
    },
  ],
});
