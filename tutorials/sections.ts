import { tutorial } from "./format.ts";
import { handwritten, line, loop } from "./handwriting.ts";
import type { Kit } from "./kit.ts";
import { madePage, regionsOn, seedTextSection, strokesShown, putAway } from "./seed.ts";

/** The page this tutorial shows (made in setup). */
let PAGE = "";
const SID = "sec-derivative";
const RECT = { x: 160, y: 160, w: 360, h: 100 };
const LATEX = "\\frac{d}{dx} x^2 = 2x";
const handle = '#overlay .handle[aria-controls="card-' + SID + '"]';

const regions = (kit: Kit) => regionsOn(kit, PAGE);
const xOf = async (kit: Kit): Promise<number> => (await regions(kit)).find((r) => r.id === SID)?.rect.x ?? NaN;

export default tutorial({
  id: "sections",
  title: "Sections",
  summary: "What you converted: open it, see your ink, move it, convert it again, copy or delete it.",
  device: "ipad",
  tryIt: { href: "/", label: "Open the Library" },
  poster: 5,
  async setup(page, kit) {
    PAGE = await madePage(kit, "Derivatives");
    await seedTextSection(kit, PAGE, SID, RECT, { latex: LATEX }, handwritten(LATEX, { x: RECT.x + 24, y: RECT.y + 6 }, 40).strokes);
    await kit.go("/?page=" + PAGE);
    await page.locator('#overlay [data-plate="' + SID + '"]').waitFor();
  },
  steps: [
    {
      beats: [
        {
          say: "A converted section is clean on the page: only its result shows.",
          do: async (_page, kit) => {
            await kit.see('#overlay [data-plate="' + SID + '"]');
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Tap it with a finger.",
          do: async (_page, kit) => {
            await kit.showHandle(handle);
          },
        },
        {
          say: "A light frame and one small handle appear.",
          do: async (_page, kit) => {
            await kit.see(handle);
          },
        },
        {
          say: "Tap the handle to open its card.",
          do: async (page, kit) => {
            await kit.tap(handle);
            await page.locator("#card-" + SID).waitFor({ state: "visible" });
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "My ink brings your writing back.",
          hold: 500,
          do: async (page, kit) => {
            await kit.tap('#frame-switch[data-region="' + SID + '"] [data-act="show-ink"]');
            await page.locator('#overlay [data-plate="' + SID + '"]').waitFor({ state: "detached" });
            await kit.until("the ink shown, kept on the Mac", async () => (await regions(kit))[0]?.show === "ink");
            await kit.until("the ink drawn on the page", async () => (await strokesShown(kit)) > 0);
            // The frame's switch drawn again from the kept state: its button says the ink is shown.
            await page.locator('#frame-switch[data-region="' + SID + '"] [data-act="show-ink"][aria-pressed="true"]').waitFor();
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Tap it once more, and the result is back.",
          do: async (_page, kit) => {
            await kit.tap('#frame-switch[data-region="' + SID + '"] [data-act="show-ink"]');
            await kit.see('#overlay [data-plate="' + SID + '"]');
          },
        },
        {
          say: "Nothing you write is lost.",
          do: async (page, kit) => {
            await putAway(kit);
            await page.locator("#card-" + SID).waitFor({ state: "hidden" });
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "To move it, tap Select, and draw a loop round it.",
          do: async (page, kit) => {
            await kit.tap('#toolpill [data-tool="select"]');
            await kit.write([loop(RECT.x - 30, RECT.y - 30, RECT.w + 60, RECT.h + 60)]);
            await kit.until("the section selected", async () => (await page.textContent("#select-count")) === "1 section selected");
          },
        },
        {
          say: "Then drag it where you want it.",
          hold: 300,
          do: async (_page, kit) => {
            const x0 = await xOf(kit);
            const cy = RECT.y + RECT.h / 2;
            await kit.write([line([RECT.x + RECT.w / 2, cy], [RECT.x + RECT.w / 2 + 240, cy + 120], 20)]);
            await kit.until("the section moved", async () => Math.abs((await xOf(kit)) - (x0 + 240)) < 0.5);
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "The bar offers Convert again, to read it another way.",
          do: async (_page, kit) => {
            await kit.see("#select-section", "Convert again");
          },
        },
        {
          say: "Duplicate makes a copy, just below it.",
          hold: 400,
          do: async (page, kit) => {
            await kit.tap("#select-duplicate");
            await kit.until("a copy on the page", async () => (await regions(kit)).length === 2);
            // Done, the pen is back in hand and the bar goes.
            await kit.until("the pen back in hand", async () => (await page.getAttribute('#toolpill [data-tool="pen"]', "aria-pressed")) === "true" && (await page.locator("#select-bar").isHidden()));
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Loop the copy with Select, and Delete takes it away at once.",
          hold: 300,
          do: async (page, kit) => {
            const n = (await regions(kit)).length;
            if (!(await page.locator("#select-delete").isVisible())) {
              // After Duplicate the pen is back in hand: Select again, then a loop round the copy.
              if ((await page.getAttribute('#toolpill [data-tool="select"]', "aria-pressed")) !== "true") await kit.tap('#toolpill [data-tool="select"]');
              const r = (await regions(kit)).find((x) => x.id !== SID)!;
              // Close over its top: the copy sits a few points under the original.
              await kit.write([loop(r.rect.x - 30, r.rect.y - 3, r.rect.w + 60, r.rect.h + 33)]);
              await kit.until("the copy selected", async () => (await page.textContent("#select-count")) === "1 section selected");
            }
            await kit.tap("#select-delete");
            await kit.until("one fewer section", async () => (await regions(kit)).length === n - 1);
          },
        },
        {
          say: "Undo, on the tools, brings it back.",
          hold: 500,
          do: async (_page, kit) => {
            const n = (await regions(kit)).length;
            await kit.tap('#toolpill [aria-label="Undo"]');
            await kit.until("back again", async () => (await regions(kit)).length === n + 1);
          },
        },
      ],
    },
  ],
});
