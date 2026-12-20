import { tutorial } from "./format.ts";

const read = '#models-list details[open]';

export default tutorial({
  id: "settings",
  title: "Settings: models and costs",
  summary: "Choose the model for each job, see each price, and what leaves this device.",
  tryIt: { href: "/settings.html#models-sect", label: "Open Models in Settings" },
  device: "ipad",
  poster: 3,
  async setup(page, kit) {
    await kit.go("/settings.html");
    await page.locator("h1").waitFor();
    await page.locator("#models-list summary").first().waitFor();
  },
  steps: [
    {
      beats: [
        {
          say: "Settings says what Lära uses, and what it spends.",
          do: async (_page, kit) => {
            await kit.see("h1");
          },
        },
        {
          say: "Writing costs nothing.",
          do: async (_page, kit) => {
            await kit.see(".head .lede", "Writing costs nothing.");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Under Models, you choose the model for each job.",
          do: async (page, kit) => {
            await page.locator("#models-sect").evaluate((e) => e.scrollIntoView({ block: "start" }));
            await kit.see("#models-list");
          },
        },
        {
          say: "Open the tutor, and it shows its price.",
          hold: 500,
          do: async (page, kit) => {
            await kit.tap(page.locator("#models-list summary").filter({ has: page.locator("b", { hasText: /^The tutor$/ }) }));
            await kit.see(page.locator('#models-list details[open] [id$="-price"]', { hasText: "per million tokens" }).first());
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Reading's Details say where it runs.",
          do: async (page, kit) => {
            await kit.tap(page.locator("#models-list summary").first());
            await page.locator(read).first().waitFor();
            await kit.tap("#m-read-more > summary");
          },
        },
        {
          say: "One plain line says what is sent, and where.",
          hold: 600,
          do: async (page, kit) => {
            await kit.see(page.locator(read + " .body p", { hasText: /goes/ }).first());
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Lära sends work only to the US and European companies listed here.",
          hold: 300,
          do: async (page, kit) => {
            await kit.see(page.locator(read + " ol.m-list").first(), "Wafer");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Change a choice, and it is saved for all your devices.",
          do: async (page, kit) => {
            await kit.tap(page.getByRole("button", { name: "Ask Together sooner" }));
            await kit.see("#m-read-said", "Saved for all your devices.");
          },
        },
        {
          say: "Only on this device keeps it here.",
          hold: 300,
          do: async (_page, kit) => {
            await kit.see("#m-read-only-here");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Let it think lets the model think before it answers.",
          do: async (_page, kit) => {
            await kit.see("#m-read-think");
          },
        },
        {
          say: "Turned on, its price line says it is slower, and can cost more.",
          do: async (_page, kit) => {
            await kit.tap("#m-read-think");
            await kit.see("#m-read-price", "Thinking is on");
          },
        },
        {
          say: "Reading works best with it off.",
          do: async (page, kit) => {
            await kit.tap("#m-read-think");
            await kit.until("thinking off again", async () => (await page.getAttribute("#m-read-think", "aria-checked")) === "false");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Test reads a small picture through your choice.",
          do: async (_page, kit) => {
            await kit.tap("#m-read-test");
            await kit.see("#m-read-test-said", "Works: read the test picture");
          },
        },
        {
          say: "Each call is listed, with its time and its cost.",
          hold: 900,
          do: async (_page, kit) => {
            await kit.tap("#m-read-test-attempts > summary");
            await kit.see("#m-read-test-steps");
          },
        },
      ],
    },
  ],
});
