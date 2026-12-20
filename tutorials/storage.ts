import { tutorial } from "./format.ts";
import { line } from "./handwriting.ts";
import type { Kit } from "./kit.ts";
import { moreOpen, seedTextSection, strokesShown } from "./seed.ts";

const PAGE = "storage";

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
    await seedTextSection(kit, PAGE, "sec-kept", { x: 140, y: 140, w: 360, h: 90 }, "A line once written by hand.", [[160, 180], [260, 195], [380, 178], [480, 190]]);
    await kit.go("/settings.html");
    await page.locator("#storage-kept").waitFor({ state: "visible" });
  },
  steps: [
    {
      say: "Settings, under Storage, says what Lära keeps on your Mac, and the room each part takes.",
      do: async (page, kit) => {
        await page.locator("#storage-sect").scrollIntoViewIfNeeded();
        await kit.see("#storage-rows");
      },
    },
    {
      say: "When you convert, your original ink is kept out of sight. This line says how much is kept.",
      hold: 500,
      do: async (_page, kit) => {
        await kit.see("#storage-kept-line", "kept out of sight");
      },
    },
    {
      say: "Keep at most sets a size limit. Drag it. The oldest kept ink goes first.",
      hold: 400,
      do: async (_page, kit) => {
        const was = (await ink(kit)).cap;
        await kit.slide("#ink-cap", 0.15);
        await kit.until("the limit kept for every device", async () => (await ink(kit)).cap !== was);
        await kit.see("#ink-cap-words");
      },
    },
    {
      say: "You choose how long it is kept, too. Do not keep it removes it once converted. A shorter time asks first, and says what it would remove.",
      hold: 600,
      do: async (page, kit) => {
        // The Mac's preview of what a week would remove, given here: the fixture's one section is a minute old.
        const preview = (url: URL): boolean => url.pathname === "/api/storage" && url.search !== "";
        await page.route(preview, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ v: 1, keptInk: {}, preview: { sections: 12, bytes: 3_000_000 } }) }));
        try {
          await kit.see("#ink-original");
          kit.check((await page.locator('#ink-original option[value="0d"]').textContent()) === "Do not keep it", "no Do not keep it");
          await page.selectOption("#ink-original", "7d");
          await kit.see("#ink-confirm-words", "This removes the kept original ink of 12 sections");
          await kit.tap("#ink-confirm-no");
          await kit.see("#storage-said", "Nothing changed.");
          kit.check((await ink(kit)).original !== "7d", "Keep it changed the choice");
        } finally {
          await page.unroute(preview);
        }
      },
    },
    {
      say: "Ink you undo or rub out is kept for 30 days. Here, a line is written, then undone.",
      do: async (page, kit) => {
        await kit.go("/?page=" + PAGE);
        await page.locator("#ink").waitFor();
        const n = await stored(kit);
        const shown = await strokesShown(kit);
        await kit.write([line([200, 400], [620, 420], 24)]);
        await kit.until("the line kept", async () => (await stored(kit)) === n + 1);
        await kit.tap('#toolpill [aria-label="Undo"]');
        await kit.until("the line undone", async () => (await stored(kit)) === n);
        await kit.until("the line gone from the page", async () => (await strokesShown(kit)) === shown);
      },
    },
    {
      say: "Open the menu, then More, then Erased ink. Bring back puts it on the page again.",
      hold: 600,
      do: async (page, kit) => {
        const shown = await strokesShown(kit);
        await moreOpen(kit);
        await kit.tap("#erased-ink > summary");
        const back = page.locator('#erased-list [data-act="erased-back"]').first();
        await kit.tap(back);
        await kit.until("the line back", async () => (await strokesShown(kit)) === shown + 1);
      },
    },
  ],
});
