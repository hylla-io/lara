import { tutorial } from "./format.ts";
import { line, loop } from "./handwriting.ts";
import type { Kit } from "./kit.ts";
import { regionsOn, seedTextSection, strokesShown } from "./seed.ts";

const PAGE = "sections";
const SID = "sec-derivative";
const RECT = { x: 160, y: 160, w: 360, h: 90 };
const handle = '#overlay .handle[aria-controls="card-' + SID + '"]';

const regions = (kit: Kit) => regionsOn(kit, PAGE);
const xOf = async (kit: Kit): Promise<number> => (await regions(kit)).find((r) => r.id === SID)?.rect.x ?? NaN;

export default tutorial({
  id: "sections",
  title: "Sections",
  summary: "What you converted: open it, see your ink, move it, convert it again, copy or delete it.",
  device: "ipad",
  tryIt: { href: "/", label: "Open the Library" },
  poster: 3,
  async setup(page, kit) {
    await seedTextSection(kit, PAGE, SID, RECT, "The derivative of x squared is 2x.", [[180, 200], [260, 215], [340, 195], [480, 212]]);
    await kit.go("/?page=" + PAGE);
    await page.locator('#overlay [data-plate="' + SID + '"]').waitFor();
  },
  steps: [
    {
      say: "A converted section is clean on the page: only its result shows.",
      do: async (_page, kit) => {
        await kit.see('#overlay [data-plate="' + SID + '"]');
      },
    },
    {
      say: "Tap it with a finger. A light frame and one small handle appear. Tap the handle to open its card.",
      do: async (page, kit) => {
        await kit.openHandle(handle);
        await page.locator("#card-" + SID).waitFor({ state: "visible" });
      },
    },
    {
      say: "Show my ink brings your writing back.",
      hold: 500,
      do: async (page, kit) => {
        await kit.tap("#card-" + SID + ' [data-act="show-ink"]');
        await page.locator('#overlay [data-plate="' + SID + '"]').waitFor({ state: "detached" });
        await kit.until("the ink shown, kept on the Mac", async () => (await regions(kit))[0]?.show === "ink");
        await kit.until("the ink drawn on the page", async () => (await strokesShown(kit)) > 0);
      },
    },
    {
      say: "Tap it once more, and the result is back. Nothing you write is lost.",
      do: async (_page, kit) => {
        await kit.tap("#card-" + SID + ' [data-act="show-ink"]');
        await kit.see('#overlay [data-plate="' + SID + '"]');
        await kit.key("Escape");
      },
    },
    {
      say: "To move it, tap Select, and draw a loop round it. Then drag it where you want it.",
      do: async (page, kit) => {
        await kit.tap('#toolpill [data-tool="select"]');
        await kit.write([loop(RECT.x - 30, RECT.y - 30, RECT.w + 60, RECT.h + 60)]);
        await kit.until("the section selected", async () => (await page.textContent("#select-count")) === "1 section selected");
        const x0 = await xOf(kit);
        const cy = RECT.y + RECT.h / 2;
        await kit.write([line([RECT.x + RECT.w / 2, cy], [RECT.x + RECT.w / 2 + 240, cy + 120], 20)]);
        await kit.until("the section moved", async () => Math.abs((await xOf(kit)) - (x0 + 240)) < 0.5);
      },
    },
    {
      say: "The bar offers Convert again, to read it another way. Duplicate makes a copy.",
      hold: 400,
      do: async (_page, kit) => {
        await kit.see("#select-section", "Convert again");
        await kit.tap("#select-duplicate");
        await kit.until("a copy on the page", async () => (await regions(kit)).length === 2);
      },
    },
    {
      say: "Delete takes it away. Undo, on the tools, brings it back.",
      hold: 500,
      do: async (page, kit) => {
        const n = (await regions(kit)).length;
        if (!(await page.locator("#select-delete").isVisible())) {
          const r = (await regions(kit)).find((x) => x.id !== SID)!;
          await kit.write([loop(r.rect.x - 30, r.rect.y - 30, r.rect.w + 60, r.rect.h + 60)]);
        }
        await kit.tap("#select-delete");
        await kit.until("one fewer section", async () => (await regions(kit)).length === n - 1);
        await kit.tap('#toolpill [aria-label="Undo"]');
        await kit.until("back again", async () => (await regions(kit)).length === n);
      },
    },
  ],
});
