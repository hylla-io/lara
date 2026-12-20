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
  poster: 5,
  async setup(page, kit) {
    await kit.go("/");
    await page.locator("html[data-library-ready]").waitFor({ state: "attached" });
    await page.locator("html[data-library-drawing]").waitFor({ state: "detached" });
  },
  steps: [
    {
      beats: [
        {
          say: "Lära opens on your Library.",
          hold: 300,
          do: async (_page, kit) => {
            await kit.see("#lib-title");
          },
        },
        {
          say: "Tap New note to start a page.",
          do: async (page, kit) => {
            await kit.tap("#lib-new-note");
            await page.waitForURL((u) => u.searchParams.get("page") !== null);
            await page.locator("#ink").waitFor();
            note = new URL(page.url()).searchParams.get("page")!;
            await kit.see("#toolpill");
          },
        },
      ],
    },
    {
      beats: [
        { say: "Write with your Pencil, as on paper." },
        {
          say: "Here we write x squared plus one equals five.",
          do: async (page, kit) => {
            const { strokes } = handwritten("x^2 + 1 = 5", { x: 160, y: 190 }, 52);
            await kit.write(strokes);
            await kit.until("the ink on the page", async () => /Canvas, [1-9]\d* stroke/.test((await page.getAttribute("#ink", "aria-label")) ?? ""));
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "To turn writing into typed math, tap Select on the tools.",
          do: async (_page, kit) => {
            await kit.tap('#toolpill [data-tool="select"]');
          },
        },
        {
          say: "Then draw a loop round your writing.",
          do: async (_page, kit) => {
            await kit.write([loop(130, 150, 420, 150)]);
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "A bar comes up beside it.",
          do: async (_page, kit) => {
            await kit.see("#select-bar");
          },
        },
        {
          say: "Tap Convert.",
          do: async (_page, kit) => {
            await kit.tap("#select-section");
            await kit.page.locator("#region-menu").waitFor({ state: "visible" });
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Lära asks what it should become.",
          do: async (_page, kit) => {
            await kit.see("#region-menu");
          },
        },
        {
          say: "LaTeX is chosen, for math.",
          hold: 300,
          do: async (_page, kit) => {
            await kit.see('#region-menu [data-want="latex"][aria-checked="true"]');
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Tap Convert to LaTeX, and a model reads a picture of your writing.",
          do: async (_page, kit) => {
            await kit.tap('#region-menu [data-act="convert"]');
          },
        },
        {
          say: "The typed math now stands where your ink was.",
          do: async (_page, kit) => {
            await kit.until("the section converted", async () => (await regionsOn(kit, note))[0]?.state === "converted");
            await kit.see("#overlay [data-plate] svg.math");
          },
        },
        { say: "Your ink is kept under it.", hold: 800 },
      ],
    },
  ],
});
