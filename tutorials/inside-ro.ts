import { tutorial } from "./format.ts";
import { handwritten } from "./handwriting.ts";
import { strokesShown } from "./seed.ts";

export default tutorial({
  id: "inside-ro",
  title: "Lära inside ro",
  summary: "Add Lära to ro, the browser on your iPad or iPhone, and keep working with the Mac off.",
  device: "ipad",
  world: { pairing: true, macOff: true },
  tryIt: { href: "/settings.html#zephium-sect", label: "Open Settings" },
  poster: 2,
  async setup(page, kit) {
    await kit.go("/settings.html");
    await page.locator("#zephium-sect").waitFor();
  },
  steps: [
    {
      say: "Lära can also run inside ro, a browser for your iPad or iPhone. You add it once, from Settings.",
      do: async (page, kit) => {
        await page.locator("#zephium-sect").scrollIntoViewIfNeeded();
        await kit.see("#zephium-add");
      },
    },
    {
      say: "Tap Add Lära to ro on this device. Its name is filled in. Tap Make the link.",
      do: async (page, kit) => {
        await kit.tap("#zephium-add");
        await page.locator("#zephium-name").waitFor({ state: "visible" });
        await kit.tap("#zephium-make");
        await page.locator("#zephium-made").waitFor({ state: "visible" });
      },
    },
    {
      say: "Open in ro gives the link to ro, which asks before it adds Lära. Never share the link: it opens your notebook.",
      hold: 600,
      do: async (_page, kit) => {
        await kit.see("#zephium-open");
        await kit.see("#zephium-made .small.muted");
      },
    },
    {
      say: "Tap Done, and the link is cleared from this page.",
      do: async (page, kit) => {
        await kit.tap("#zephium-done");
        await page.locator("#zephium-made").waitFor({ state: "hidden" });
      },
    },
    {
      say: "Inside ro, the notebook keeps working with the Mac off. What you write waits on the device, and goes when the Mac is back.",
      hold: 500,
      do: async (page, kit) => {
        await kit.go("/?page=inside-ro&in-ro");
        await page.locator("#ink").waitFor();
        await kit.write(handwritten("a^2 + b^2 = c^2", { x: 140, y: 170 }, 44).strokes);
        await kit.until("the ink kept on the device", async () => (await strokesShown(kit)) > 0);
      },
    },
    {
      say: "With the Mac off, reading and the tutor can go through an AI connection you added in ro. Settings shows which one, the models it uses, and both daily limits.",
      hold: 900,
      do: async (page, kit) => {
        await kit.go("/settings.html?in-ro");
        await page.locator("#away-sect").waitFor({ state: "visible" });
        await page.locator("#away-sect").scrollIntoViewIfNeeded();
        await kit.see("#away-conns");
        await kit.see("#away-used");
        // With the Mac off, Models has no rows to hold them: the models used on this device are here instead.
        await kit.see("#away-read-d");
        await kit.see("#away-tutor-d");
      },
    },
  ],
});
