import { tutorial } from "./format.ts";
import { line, loop } from "./handwriting.ts";
import type { Kit } from "./kit.ts";
import { madePage, moreOpen, strokesShown } from "./seed.ts";

/** The page this tutorial writes on (made in setup). */
let PAGE = "";

const valueOf = async (kit: Kit, sel: string): Promise<number> => Number(await kit.page.getAttribute(sel, "aria-valuenow"));
const stored = async (kit: Kit): Promise<number> => ((await (await kit.page.request.get(kit.base + "/api/strokes?page=" + PAGE)).json()) as { strokes: unknown[] }).strokes.length;

export default tutorial({
  id: "tool-panel",
  title: "The tools on the page",
  summary: "Pen and eraser sizes by dragging, Select and its bar, and moving the tools.",
  device: "ipad",
  tryIt: { href: "/", label: "Open the Library" },
  poster: 3,
  async setup(page, kit) {
    PAGE = await madePage(kit, "Tools");
    await kit.go("/?page=" + PAGE);
    await page.locator("#toolpill").waitFor();
  },
  steps: [
    {
      say: "The tools sit on the page: Pen, Eraser, Select, Undo and Redo.",
      do: async (_page, kit) => {
        await kit.see("#toolpill");
      },
    },
    {
      say: "Tap the Pen again to open it. Each tip has its own picture. Here, Fineliner.",
      do: async (page, kit) => {
        await kit.tap('#toolpill [data-tool="pen"]');
        await page.locator("#pen-pop").waitFor();
        await kit.tap('#pen-pop [data-tip="fineliner"]');
        await kit.until("Fineliner chosen", async () => (await page.getAttribute('#pen-pop [data-tip="fineliner"]', "aria-pressed")) === "true");
      },
    },
    {
      say: "Drag the size up or down. The real width shows while you drag, in points. All pen settings, below, opens the rest.",
      hold: 300,
      do: async (page, kit) => {
        const w0 = await valueOf(kit, "#pen-size");
        await kit.drag("#pen-size", [0, -70]);
        await kit.until("the pen wider", async () => (await valueOf(kit, "#pen-size")) > w0);
        await kit.see('#pen-pop [data-act="pen-all"]');
        await kit.key("Escape");
        await page.locator("#pen-pop").waitFor({ state: "hidden" });
      },
    },
    {
      say: "Write a line. Tap Eraser, and rub across it. The line is cut only where you rub.",
      hold: 400,
      do: async (page, kit) => {
        await kit.write([line([220, 300], [620, 300], 24)]);
        await kit.until("the line kept", async () => (await stored(kit)) === 1);
        await kit.tap('#toolpill [data-tool="eraser"]');
        await kit.write([line([420, 250], [420, 350], 12)]);
        await kit.until("the line cut in two", async () => (await stored(kit)) === 2);
        kit.check((await page.getAttribute('#toolpill [data-tool="eraser"]', "aria-pressed")) === "true", "the Eraser is not in hand");
      },
    },
    {
      say: "Tap Eraser again to drag its size. Whole strokes takes a stroke at one touch.",
      do: async (page, kit) => {
        await kit.tap('#toolpill [data-tool="eraser"]');
        await page.locator("#eraser-pop").waitFor();
        const s0 = await valueOf(kit, "#eraser-size");
        await kit.drag("#eraser-size", [0, -60]);
        await kit.until("the eraser bigger", async () => (await valueOf(kit, "#eraser-size")) > s0);
        await kit.see('#eraser-pop [data-eraser-mode="stroke"]');
        await kit.key("Escape");
        await page.locator("#eraser-pop").waitFor({ state: "hidden" });
      },
    },
    {
      say: "Undo, on the tools, brings the line back whole.",
      do: async (_page, kit) => {
        await kit.tap('#toolpill [aria-label="Undo"]');
        await kit.until("the line whole again", async () => (await stored(kit)) === 1 && (await strokesShown(kit)) === 1);
      },
    },
    {
      say: "Select takes a part of the page. Draw a loop round it. The bar beside it offers what you can do with it.",
      hold: 600,
      do: async (page, kit) => {
        await kit.tap('#toolpill [data-tool="select"]');
        await kit.write([loop(190, 260, 470, 90)]);
        await kit.see("#select-bar");
        await kit.until("the line selected", async () => ((await page.textContent("#select-count")) ?? "").startsWith("1"));
        await kit.tap("#select-done");
        await page.locator("#select-bar").waitFor({ state: "hidden" });
      },
    },
    {
      say: "Drag the grip to put the tools where your hand likes them.",
      do: async (page, kit) => {
        const before = (await page.locator("#toolpill").boundingBox())!;
        await kit.drag("#toolpill .pill-grip", [420, 260]);
        await kit.until("the tools moved", async () => {
          const now = (await page.locator("#toolpill").boundingBox())!;
          return Math.abs(now.x - before.x) + Math.abs(now.y - before.y) > 100;
        });
      },
    },
    {
      say: "Want only the page? Open the menu, then More, and turn off Tools on the page.",
      do: async (page, kit) => {
        await moreOpen(kit);
        await kit.tap("#tools-switch");
        await kit.key("Escape");
        await page.locator("#toolpill").waitFor({ state: "hidden" });
      },
    },
  ],
});
