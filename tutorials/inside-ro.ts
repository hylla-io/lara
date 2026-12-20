import { tutorial } from "./format.ts";
import { handwritten } from "./handwriting.ts";
import { clearOfBar, strokesShown } from "./seed.ts";

export default tutorial({
  id: "inside-ro",
  title: "Lära inside ro",
  summary: "Add Lära to ro, the browser on your iPad or iPhone, and keep working with the Mac off.",
  device: "ipad",
  world: { pairing: true, macOff: true },
  tryIt: { href: "/settings.html#zephium-sect", label: "Open Settings" },
  poster: 3,
  async setup(page, kit) {
    await kit.go("/settings.html");
    await page.locator("#zephium-sect").waitFor();
    await page.locator("#zephium-sect").evaluate((e) => e.scrollIntoView({ block: "start" }));
    await clearOfBar(kit);
  },
  steps: [
    {
      beats: [
        {
          say: "Lära can also run inside ro, a browser for your iPad or iPhone.",
          do: async (_page, kit) => {
            await kit.see("#zephium-sect");
          },
        },
        {
          say: "You add it once, from Settings.",
          do: async (_page, kit) => {
            await kit.see("#zephium-add");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Tap Add Lära to ro on this device.",
          do: async (page, kit) => {
            await kit.tap("#zephium-add");
            await page.locator("#zephium-name").waitFor({ state: "visible" });
          },
        },
        {
          say: "Its name is filled in.",
          do: async (_page, kit) => {
            await kit.see("#zephium-name");
          },
        },
        {
          say: "Tap Make the link.",
          do: async (page, kit) => {
            await kit.tap("#zephium-make");
            await page.locator("#zephium-made").waitFor({ state: "visible" });
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Open in ro gives the link to ro, which asks before it adds Lära.",
          do: async (_page, kit) => {
            await kit.see("#zephium-open");
          },
        },
        {
          say: "Never share the link: it opens your notebook.",
          hold: 600,
          do: async (_page, kit) => {
            await kit.see("#zephium-made .small.muted");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Tap Done, and the link is cleared from this page.",
          do: async (page, kit) => {
            await kit.tap("#zephium-done");
            await page.locator("#zephium-made").waitFor({ state: "hidden" });
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Inside ro, the notebook keeps working with the Mac off.",
          do: async (page, kit) => {
            await kit.go("/?page=pythagoras&in-ro");
            await page.locator("#ink").waitFor();
            kit.check(!(await page.locator("#applet-note").isVisible()), "the notebook says it needs the Mac");
          },
        },
        {
          say: "What you write waits on the device, and goes when the Mac is back.",
          hold: 500,
          do: async (_page, kit) => {
            // Played faster: nothing is said while the line is written.
            await kit.write(handwritten("a^2 + b^2 = c^2", { x: 140, y: 170 }, 44).strokes, { pace: 1.8 });
            await kit.until("the ink kept on the device", async () => (await strokesShown(kit)) > 0);
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "With the Mac off, reading and the tutor can go through an AI connection you added in ro.",
          do: async (page, kit) => {
            await kit.go("/settings.html?in-ro");
            await page.locator("#away-sect").waitFor({ state: "visible" });
            await page.locator("#away-sect").evaluate((e) => e.scrollIntoView({ block: "start" }));
            await kit.see("#away-conns");
          },
        },
        {
          say: "Settings shows which one, the models it uses, and both daily limits.",
          hold: 900,
          do: async (_page, kit) => {
            await kit.see("#away-used");
            // With the Mac off, Models has no rows to hold them: the models used on this device are shown instead.
            await kit.see("#away-read-d");
            await kit.see("#away-tutor-d");
          },
        },
      ],
    },
  ],
});
