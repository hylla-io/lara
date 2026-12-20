import { tutorial } from "./format.ts";
import type { Kit } from "./kit.ts";
import { regionsOn, seedStroke } from "./seed.ts";
import { line, loop, roughTriangle } from "./handwriting.ts";

const PAGE = "agent-on-page";
const SECTION = { x: 140, y: 460, w: 220, h: 90 };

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
    await seedStroke(kit, PAGE, "tri", roughTriangle(160, 140, 170).map((p) => [p.x, p.y] as const));
    await seedStroke(kit, PAGE, "ink-sec-agent", [[SECTION.x + 20, SECTION.y + 40], [SECTION.x + 70, SECTION.y + 60], [SECTION.x + 120, SECTION.y + 35], [SECTION.x + 180, SECTION.y + 55]]);
    const put = await page.request.put(kit.base + "/api/canvas/region", { data: { page: PAGE, region: { id: "sec-agent", rect: SECTION, strokeIds: ["ink-sec-agent"] } } });
    kit.check(put.ok(), "the section was not made");
    await kit.go("/?page=" + PAGE);
    await page.locator("#ink").waitFor();
  },
  steps: [
    {
      say: "This triangle was drawn by hand, a bit rough. Tap Select, and draw a loop round it.",
      do: async (page, kit) => {
        await kit.tap('#toolpill [data-tool="select"]');
        await kit.write([loop(120, 110, 250, 210)]);
        await kit.see("#select-bar");
        await kit.until("the triangle selected", async () => ((await page.textContent("#select-count")) ?? "").startsWith("1"));
      },
    },
    {
      say: "Tap Agent in the bar. It opens on Do, to act on what you chose. The sheet says who answers, and what is sent.",
      do: async (page, kit) => {
        await kit.tap("#select-agent");
        await page.locator("#agent-sheet").waitFor({ state: "visible" });
        await kit.see("#agent-sends");
      },
    },
    {
      say: "Tap Tidy this. A neat drawing is laid over your ink. Your ink stays under it. The turn's cost is said after.",
      hold: 700,
      do: async (_page, kit) => {
        await kit.tap("#agent-sheet [data-quick='tidy']");
        await kit.until("the neat triangle", async () => (await neat(kit)) === 1);
        await kit.see("#agent-thread .agent-cost");
      },
    },
    {
      say: "Two fingers take the tidy back. Three fingers do it again.",
      hold: 400,
      do: async (_page, kit) => {
        await kit.tap("#agent-sheet [data-act='close-agent']");
        if (await kit.page.locator("#select-done").isVisible()) await kit.tap("#select-done");
        await kit.fingers([[700, 620], [780, 630]], { label: "Two-finger tap" });
        await kit.until("the tidy taken back", async () => (await neat(kit)) === 0);
        await kit.fingers([[680, 620], [760, 632], [840, 624]], { label: "Three-finger tap" });
        await kit.until("the tidy again", async () => (await neat(kit)) === 1);
      },
    },
    {
      say: "Now move a section by hand. With Select, drag the section to the right.",
      do: async (page, kit) => {
        const x0 = await sectionX(kit);
        if ((await page.getAttribute('#toolpill [data-tool="select"]', "aria-pressed")) !== "true") await kit.tap('#toolpill [data-tool="select"]');
        await kit.write([line([SECTION.x + SECTION.w / 2, SECTION.y + 10], [SECTION.x + SECTION.w / 2 + 160, SECTION.y + 10], 16)]);
        await kit.until("the section moved", async () => Math.abs((await sectionX(kit)) - (x0 + 160)) < 0.5);
      },
    },
    {
      say: "Ask the agent: put it back. It reads the page's history, and moves the section back.",
      hold: 500,
      do: async (_page, kit) => {
        const moved = await sectionX(kit);
        await summon(kit);
        await kit.type("#agent-q", "put it back");
        await kit.tap("#agent-send");
        await kit.until("put back", async () => Math.abs((await sectionX(kit)) - (moved - 160)) < 0.5);
      },
    },
    {
      say: "Tap History, at the top of the sheet. It lists every change, and who made it. Go back to here takes back every later turn.",
      hold: 600,
      do: async (page, kit) => {
        await kit.tap("#agent-history-open");
        await page.locator("#agent-history").waitFor({ state: "visible" });
        await kit.see(page.locator("#agent-history li", { hasText: "You moved section 1 right 160" }));
        await kit.see(page.locator("#agent-history li button", { hasText: "Go back to here" }).first());
      },
    },
  ],
});
