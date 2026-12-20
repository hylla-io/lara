import { tutorial } from "./format.ts";
import { line, loop } from "./handwriting.ts";
import type { Kit } from "./kit.ts";
import { madePage, moreOpen, putAway, strokesShown } from "./seed.ts";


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
  poster: 2,
  async setup(page, kit) {
    PAGE = await madePage(kit, "Physics notes");
    await kit.go("/?page=" + PAGE);
    await page.locator("#toolpill").waitFor();
  },
  steps: [
    {
      beats: [
        {
          say: "The tools sit on the page: Pen, Eraser, Select, Undo and Redo.",
          do: async (_page, kit) => {
            await kit.see("#toolpill");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Tap the Pen again to open it.",
          do: async (page, kit) => {
            await kit.tap('#toolpill [data-tool="pen"]');
            await page.locator("#pen-pop").waitFor();
          },
        },
        {
          say: "Each tip has its own picture.",
          do: async (_page, kit) => {
            await kit.see("#pen-pop .tips");
          },
        },
        {
          say: "Here, Fineliner.",
          hold: 300,
          do: async (page, kit) => {
            await kit.tap('#pen-pop [data-tip="fineliner"]');
            await kit.until("Fineliner chosen", async () => (await page.getAttribute('#pen-pop [data-tip="fineliner"]', "aria-pressed")) === "true");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Drag the size up or down.",
          do: async (_page, kit) => {
            const w0 = await valueOf(kit, "#pen-size");
            await kit.drag("#pen-size", [0, -70]);
            await kit.until("the pen wider", async () => (await valueOf(kit, "#pen-size")) > w0);
          },
        },
        {
          say: "The real width shows while you drag, in points.",
          do: async (_page, kit) => {
            await kit.see("#pen-pop .size-value", "pt");
          },
        },
        {
          say: "All pen settings, below, opens the rest.",
          hold: 1200,
          do: async (page, kit) => {
            await kit.tap('#pen-pop [data-act="pen-all"]');
            await page.locator("#pen-more[open]").waitFor();
            await kit.see("#pen-more");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Write a line.",
          do: async (page, kit) => {
            await putAway(kit);
            await page.locator("#shell-menu").waitFor({ state: "hidden" });
            await kit.write([line([220, 300], [620, 300], 24)]);
            await kit.until("the line kept", async () => (await stored(kit)) === 1);
          },
        },
        {
          say: "Tap Eraser, and rub across it.",
          do: async (page, kit) => {
            await kit.tap('#toolpill [data-tool="eraser"]');
            await kit.write([line([420, 250], [420, 350], 12)]);
            await kit.until("the line cut in two", async () => (await stored(kit)) === 2);
            kit.check((await page.getAttribute('#toolpill [data-tool="eraser"]', "aria-pressed")) === "true", "the Eraser is not in hand");
          },
        },
        { say: "The line is cut only where you rub.", hold: 400 },
      ],
    },
    {
      beats: [
        {
          say: "Tap Eraser again to drag its size.",
          do: async (page, kit) => {
            await kit.tap('#toolpill [data-tool="eraser"]');
            await page.locator("#eraser-pop").waitFor();
            const s0 = await valueOf(kit, "#eraser-size");
            await kit.drag("#eraser-size", [0, -60]);
            await kit.until("the eraser bigger", async () => (await valueOf(kit, "#eraser-size")) > s0);
          },
        },
        {
          say: "Choose Whole strokes.",
          do: async (page, kit) => {
            await kit.tap('#eraser-pop [data-eraser-mode="stroke"]');
            await kit.until("Whole strokes chosen", async () => (await page.getAttribute('#eraser-pop [data-eraser-mode="stroke"]', "aria-pressed")) === "true");
          },
        },
        {
          say: "Now one touch takes a whole stroke.",
          hold: 300,
          do: async (page, kit) => {
            await putAway(kit);
            await page.locator("#eraser-pop").waitFor({ state: "hidden" });
            const n = await stored(kit);
            await kit.write([line([300, 290], [306, 312], 6)]);
            await kit.until("the left piece gone at one touch", async () => (await stored(kit)) === n - 1);
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Undo, on the tools, brings the piece back.",
          do: async (_page, kit) => {
            const n = await stored(kit);
            await kit.tap('#toolpill [aria-label="Undo"]');
            await kit.until("the piece back", async () => (await stored(kit)) === n + 1);
          },
        },
        {
          say: "Undo once more, and the line is whole again.",
          hold: 300,
          do: async (_page, kit) => {
            await kit.tap('#toolpill [aria-label="Undo"]');
            await kit.until("the line whole again", async () => (await stored(kit)) === 1 && (await strokesShown(kit)) === 1);
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Select takes a part of the page.",
          do: async (_page, kit) => {
            await kit.tap('#toolpill [data-tool="select"]');
          },
        },
        {
          say: "Draw a loop round it.",
          do: async (page, kit) => {
            await kit.write([loop(190, 260, 470, 90)]);
            await kit.until("the line selected", async () => ((await page.textContent("#select-count")) ?? "").startsWith("1"));
          },
        },
        {
          say: "The bar beside it offers what you can do with it.",
          hold: 400,
          do: async (_page, kit) => {
            await kit.see("#select-bar");
          },
        },
        {
          say: "Its cross puts it away.",
          do: async (page, kit) => {
            await kit.tap("#select-done");
            await page.locator("#select-bar").waitFor({ state: "hidden" });
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Drag the grip to put the tools where your hand likes them.",
          hold: 300,
          do: async (page, kit) => {
            const before = (await page.locator("#toolpill").boundingBox())!;
            await kit.drag("#toolpill .pill-grip", [420, 260]);
            await kit.until("the tools moved", async () => {
              const now = (await page.locator("#toolpill").boundingBox())!;
              return Math.abs(now.x - before.x) + Math.abs(now.y - before.y) > 100;
            });
          },
        },
      ],
    },
    {
      beats: [
        { say: "Want only the page?" },
        {
          say: "Open the menu, then More, and turn off Tools on the page.",
          hold: 300,
          do: async (page, kit) => {
            await moreOpen(kit);
            const yOf = async (): Promise<number> => (await page.locator("#tools-switch").boundingBox())?.y ?? 0;
            const y0 = await yOf();
            await kit.tap("#tools-switch");
            await page.locator("#toolpill").waitFor({ state: "hidden" });
            // The switch moves down as the tools come into the menu: the ring follows it, once it has stopped there.
            let was = y0;
            await kit.until("the switch in its new place", async () => {
              const now = await yOf();
              const still = now !== y0 && now === was;
              was = now;
              return still;
            });
            await kit.see("#tools-switch");
          },
        },
      ],
    },
  ],
});
