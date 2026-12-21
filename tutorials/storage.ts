import { tutorial } from "./format.ts";
import { handwrittenText, line } from "./handwriting.ts";
import type { Kit } from "./kit.ts";
import { madePage, moreOpen, seedTextSection, strokesShown } from "./seed.ts";

/** The page this tutorial shows (made in setup). */
let PAGE = "";

const ink = async (kit: Kit): Promise<{ cap?: unknown; original?: unknown }> => ((await (await kit.page.request.get(kit.base + "/api/settings")).json()) as { ink?: { cap?: unknown; original?: unknown } }).ink ?? {};
const stored = async (kit: Kit): Promise<number> => ((await (await kit.page.request.get(kit.base + "/api/strokes?page=" + PAGE)).json()) as { strokes: unknown[] }).strokes.length;

export default tutorial({
  id: "storage",
  title: "Storage and kept ink",
  summary: "What Lära keeps on your Mac, how much, for how long, and how to bring ink back.",
  device: "ipad",
  tryIt: { href: "/settings.html#storage-sect", label: "Open Storage in Settings" },
  poster: 2,
  async setup(page, kit) {
    // One converted section: its original ink is kept out of sight, so there is kept ink to speak of.
    PAGE = await madePage(kit, "Geometry");
    await seedTextSection(kit, PAGE, "sec-kept", { x: 140, y: 140, w: 420, h: 90 }, "A line written by hand.", handwrittenText("A line written by hand.", { x: 160, baseline: 196 }, 20).strokes);
    await kit.go("/settings.html");
    await page.locator("#storage-kept").waitFor({ state: "visible" });
    await page.locator("#storage-sect").evaluate((e) => e.scrollIntoView({ block: "start" }));
  },
  steps: [
    {
      beats: [
        {
          say: "Settings, under Storage, says what Lära keeps on your Mac, and the room each part takes.",
          do: async (_page, kit) => {
            await kit.see("#storage-rows");
          },
        },
      ],
    },
    {
      beats: [
        { say: "When you convert, your original ink is kept out of sight." },
        {
          say: "This line says how much is kept.",
          hold: 500,
          do: async (_page, kit) => {
            await kit.see("#storage-kept-line", "kept out of sight");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Keep at most sets a size limit.",
          do: async (_page, kit) => {
            await kit.see("#ink-cap");
          },
        },
        {
          say: "Drag it.",
          do: async (_page, kit) => {
            const was = (await ink(kit)).cap;
            await kit.slide("#ink-cap", 0.15);
            await kit.until("the limit kept for every device", async () => (await ink(kit)).cap !== was);
          },
        },
        {
          say: "The oldest kept ink goes first.",
          hold: 300,
          do: async (page, kit) => {
            await kit.see(page.locator("#storage-sect").getByText(/oldest original ink goes first/).first());
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "You choose how long it is kept, too.",
          do: async (page, kit) => {
            await kit.see("#ink-original");
            kit.check((await page.locator('#ink-original option[value="0d"]').textContent()) === "Do not keep it", "no Do not keep it");
          },
        },
        {
          say: "Do not keep it removes it once converted.",
          do: async (page, kit) => {
            await kit.label("Do not keep it");
            await page.selectOption("#ink-original", "0d");
            await page.locator("#ink-confirm-words").waitFor({ state: "visible" });
          },
        },
        {
          say: "A shorter time asks first, and says what it would remove.",
          hold: 300,
          do: async (_page, kit) => {
            await kit.see("#ink-confirm-words", "This removes the kept original ink of 1 section");
          },
        },
        {
          say: "Here, Keep it leaves everything as it was.",
          hold: 300,
          do: async (_page, kit) => {
            await kit.tap("#ink-confirm-no");
            await kit.see("#storage-said", "Nothing changed.");
            kit.check((await ink(kit)).original !== "0d", "Keep it changed the choice");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Ink you undo or rub out stays on your Mac.",
          do: async (page, kit) => {
            await kit.go("/?page=" + PAGE);
            await page.locator("#ink").waitFor();
          },
        },
        {
          say: "Here, a line is written, then undone.",
          do: async (_page, kit) => {
            const n = await stored(kit);
            const shown = await strokesShown(kit);
            await kit.write([line([200, 400], [620, 420], 24)]);
            await kit.until("the line kept", async () => (await stored(kit)) === n + 1);
            await kit.tap('#toolpill [aria-label="Undo"]');
            await kit.until("the line undone", async () => (await stored(kit)) === n);
            await kit.until("the line gone from the page", async () => (await strokesShown(kit)) === shown);
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Open the menu, then More, then Erased ink.",
          do: async (page, kit) => {
            await moreOpen(kit);
            await kit.tap("#erased-ink > summary");
            await page.locator('#erased-list [data-act="erased-back"]').first().waitFor();
          },
        },
        {
          say: "It lists what went in the last 30 days.",
          hold: 300,
          do: async (page, kit) => {
            await kit.see(page.locator("#erased-ink").getByText(/in the last 30 days/).first());
          },
        },
        {
          say: "Bring back puts it on the page again.",
          hold: 600,
          do: async (page, kit) => {
            const shown = await strokesShown(kit);
            await kit.tap(page.locator('#erased-list [data-act="erased-back"]').first());
            await kit.until("the line back", async () => (await strokesShown(kit)) === shown + 1);
          },
        },
      ],
    },
  ],
});
