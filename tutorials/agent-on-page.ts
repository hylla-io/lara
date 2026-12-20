import { tutorial } from "./format.ts";
import type { Kit } from "./kit.ts";
import { madePage, regionsOn, seedStroke, seedTextSection } from "./seed.ts";
import { handwritten, line, loop, roughTriangle } from "./handwriting.ts";

/** The page this tutorial shows (made in setup). */
let PAGE = "";
const SECTION = { x: 140, y: 460, w: 220, h: 100 };
const AREA = "A = \\frac{bh}{2}";
/** Where the section stood before the agent put it back. */
let moved = NaN;

const neat = (kit: Kit): Promise<number> => kit.page.locator("#neat-layer svg path").count();
const sectionX = async (kit: Kit): Promise<number> => (await regionsOn(kit, PAGE)).find((r) => r.id === "sec-agent")?.rect.x ?? NaN;

async function summon(kit: Kit): Promise<void> {
  await kit.menu();
  await kit.tap("#agent-open");
  await kit.page.locator("#agent-sheet:visible, #note-tutor:visible").first().waitFor();
  if (await kit.page.locator("#note-tutor").isVisible()) await kit.tap("#tutor-mode-do");
  await kit.page.locator("#agent-sheet").waitFor({ state: "visible" });
}

export default tutorial({
  id: "agent-on-page",
  title: "The agent on the page",
  summary: "Ask the agent to tidy a drawing or move things back; every change is in the history.",
  device: "ipad",
  tryIt: { href: "/", label: "Open the Library" },
  poster: 3,
  async setup(page, kit) {
    PAGE = await madePage(kit, "Triangles");
    await seedStroke(kit, PAGE, "tri", roughTriangle(160, 140, 170).map((p) => [p.x, p.y] as const));
    await seedTextSection(kit, PAGE, "sec-agent", SECTION, { latex: AREA }, handwritten(AREA, { x: SECTION.x + 30, y: SECTION.y + 6 }, 40).strokes);
    await kit.go("/?page=" + PAGE);
    await page.locator("#ink").waitFor();
  },
  steps: [
    {
      beats: [
        { say: "This triangle was drawn by hand, a bit rough." },
        {
          say: "Tap Select, and draw a loop round it.",
          do: async (page, kit) => {
            await kit.tap('#toolpill [data-tool="select"]');
            await kit.write([loop(120, 110, 250, 210)]);
            await kit.until("the triangle selected", async () => ((await page.textContent("#select-count")) ?? "").startsWith("1"));
            await kit.see("#select-bar");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Tap Agent in the bar.",
          do: async (page, kit) => {
            await kit.tap("#select-agent");
            await page.locator("#agent-sheet").waitFor({ state: "visible" });
          },
        },
        {
          say: "It opens on Do, to act on what you chose.",
          do: async (page, kit) => {
            kit.check((await page.getAttribute("#agent-mode-do", "aria-pressed")) === "true", "the sheet did not open on Do");
            await kit.see("#agent-mode-do");
          },
        },
        {
          say: "The sheet says who answers, and what is sent.",
          hold: 300,
          do: async (_page, kit) => {
            await kit.see("#agent-sends");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Tap Tidy this.",
          do: async (_page, kit) => {
            await kit.tap("#agent-sheet [data-quick='tidy']");
          },
        },
        {
          say: "A neat drawing is laid over your ink.",
          do: async (_page, kit) => {
            await kit.until("the neat triangle", async () => (await neat(kit)) === 1);
          },
        },
        { say: "Your ink stays under it." },
        {
          say: "The turn's cost is said after.",
          hold: 500,
          do: async (_page, kit) => {
            await kit.see("#agent-thread .agent-cost");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Close the sheet, then the bar, to see the page.",
          do: async (page, kit) => {
            await kit.tap("#agent-sheet [data-act='close-agent']");
            await page.locator("#agent-sheet").waitFor({ state: "hidden" });
            if (await page.locator("#select-done").isVisible()) await kit.tap("#select-done");
          },
        },
        {
          say: "Two fingers take the tidy back.",
          do: async (_page, kit) => {
            await kit.fingers([[700, 620], [780, 630]], { label: "Two-finger tap" });
            await kit.until("the tidy taken back", async () => (await neat(kit)) === 0);
          },
        },
        {
          say: "Three fingers do it again.",
          hold: 400,
          do: async (_page, kit) => {
            await kit.fingers([[680, 620], [760, 632], [840, 624]], { label: "Three-finger tap" });
            await kit.until("the tidy again", async () => (await neat(kit)) === 1);
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Now move a section by hand.",
          do: async (_page, kit) => {
            await kit.see('#overlay [data-plate="sec-agent"]');
          },
        },
        {
          say: "With Select, drag the section to the right.",
          hold: 300,
          do: async (page, kit) => {
            const x0 = await sectionX(kit);
            if ((await page.getAttribute('#toolpill [data-tool="select"]', "aria-pressed")) !== "true") await kit.tap('#toolpill [data-tool="select"]');
            await kit.write([line([SECTION.x + SECTION.w / 2, SECTION.y + 10], [SECTION.x + SECTION.w / 2 + 160, SECTION.y + 10], 16)]);
            await kit.until("the section moved", async () => Math.abs((await sectionX(kit)) - (x0 + 160)) < 0.5);
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Open the agent from the menu.",
          do: async (_page, kit) => {
            moved = await sectionX(kit);
            await summon(kit);
          },
        },
        {
          say: "Ask it: put it back.",
          do: async (_page, kit) => {
            await kit.type("#agent-q", "put it back");
            await kit.tap("#agent-send");
          },
        },
        {
          say: "It reads the page's history, and moves the section back.",
          hold: 500,
          do: async (_page, kit) => {
            await kit.until("put back", async () => Math.abs((await sectionX(kit)) - (moved - 160)) < 0.5);
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Tap History, at the top of the sheet.",
          do: async (page, kit) => {
            await kit.tap("#agent-history-open");
            await page.locator("#agent-history").waitFor({ state: "visible" });
          },
        },
        {
          say: "It lists every change, and who made it.",
          do: async (page, kit) => {
            await kit.see(page.locator("#agent-history li", { hasText: "You moved section 1 to the right" }));
          },
        },
        {
          say: "Go back to here takes back every later turn.",
          hold: 600,
          do: async (page, kit) => {
            await kit.see(page.locator("#agent-history li button", { hasText: "Go back to here" }).first());
          },
        },
      ],
    },
  ],
});
